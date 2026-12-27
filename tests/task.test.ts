import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import { Agent } from '../src/agent';
import type { AgentConfigInput } from '../src/agent/types';
import { initializeDatabase } from '../src/database';
import { LLM } from '../src/llm';
import { supportsImageInput } from '../src/llm/models';
import { GeminiProvider } from '../src/llm/providers/gemini';
import { OllamaProvider } from '../src/llm/providers/ollama';
import type { LLMMessage, LLMRequestOptions, LLMResponse } from '../src/llm/types';
import { Logger, initializeLoggerSync } from '../src/logger';
import { MCP } from '../src/mcp';
import type { MCPServerDefinition } from '../src/mcp/types';

const quiet = new Logger({ level: 'silent', enableConsole: false, enableFile: false });
initializeLoggerSync({ level: 'silent', enableConsole: false, enableFile: false });

// 1x1 transparent PNG
const PIXEL =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

let directory: string;
let database: Awaited<ReturnType<typeof initializeDatabase>>;

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'astreus-task-'));
  database = await initializeDatabase(
    { connectionString: `sqlite://${join(directory, 'task.sqlite')}` },
    quiet
  );
});

after(async () => {
  await database.disconnect();
  await rm(directory, { recursive: true, force: true });
});

/** Replace the network boundary only; tasks, agents and storage are real. */
function captureRequests(
  context: TestContext,
  reply: (options: LLMRequestOptions, index: number) => Partial<LLMResponse> = () => ({})
): LLMRequestOptions[] {
  const requests: LLMRequestOptions[] = [];
  context.mock.method(LLM.prototype, 'generateResponse', async (options: LLMRequestOptions) => {
    requests.push({ ...options, messages: [...options.messages] });
    return { content: 'Done.', model: options.model, ...reply(options, requests.length - 1) };
  });
  return requests;
}

async function withAgent(
  config: Partial<AgentConfigInput>,
  run: (agent: Agent) => Promise<void>
): Promise<void> {
  const agent = await Agent.create({ name: `task-${randomUUID()}`, model: 'gpt-4o', ...config });
  try {
    await run(agent);
  } finally {
    await agent.destroy();
  }
}

function lastUserMessage(options: LLMRequestOptions): LLMMessage {
  const message = options.messages.filter((item) => item.role === 'user').at(-1);
  assert.ok(message);
  return message;
}

test('a task keeps an explicit temperature of 0', async (context) => {
  const requests = captureRequests(context);
  await withAgent({ temperature: 0 }, async (agent) => {
    const task = await agent.createTask({ prompt: 'Classify this ticket.' });
    await agent.executeTask(task.id);
  });
  assert.equal(requests[0].temperature, 0);
});

test('a task with memory recalls the latest conversation, oldest message first', async (context) => {
  const requests = captureRequests(context);
  await withAgent({ memory: true }, async (agent) => {
    for (let turn = 1; turn <= 15; turn++) {
      await agent.addMemory(`question ${turn}`, { type: 'user_message', role: 'user' });
      await agent.addMemory(`answer ${turn}`, { type: 'assistant_response', role: 'assistant' });
    }
    const task = await agent.createTask({ prompt: 'What did we just decide?' });
    await agent.executeTask(task.id);
  });

  const { content } = lastUserMessage(requests[0]);
  assert.equal(typeof content, 'string');
  const recalled = [...String(content).matchAll(/(question|answer) (\d+)/g)].map(
    (match) => `${match[1]} ${match[2]}`
  );
  const expected: string[] = [];
  for (let turn = 6; turn <= 15; turn++) expected.push(`question ${turn}`, `answer ${turn}`);
  assert.deepEqual(recalled, expected);
});

test('an image attachment reaches current vision models together with the prompt', async (context) => {
  const image = join(directory, 'pixel.png');
  await writeFile(image, Buffer.from(PIXEL, 'base64'));
  for (const model of ['gpt-6-astra', 'claude-opus-5', 'gemini-2.5-flash', 'llava:13b']) {
    const requests = captureRequests(context);
    await withAgent({ model }, async (agent) => {
      const task = await agent.createTask({
        prompt: 'Describe the picture.',
        attachments: [{ type: 'image', path: image }],
      });
      await agent.executeTask(task.id);
    });
    const { content } = lastUserMessage(requests[0]);
    assert.ok(Array.isArray(content), `${model} must receive the image`);
    assert.match(content[0].text ?? '', /Describe the picture\./);
    assert.match(content[1].image_url?.url ?? '', /^data:image\/png;base64,/);
    context.mock.restoreAll();
  }
});

test('image support comes from the model catalogue', () => {
  assert.equal(supportsImageInput('gpt-5.4-mini'), true);
  assert.equal(supportsImageInput('gemini-2.5-pro'), true);
  assert.equal(supportsImageInput('llava'), true);
  assert.equal(supportsImageInput('gpt-3.5-turbo'), false);
  assert.equal(supportsImageInput('mistral'), false);
  assert.equal(supportsImageInput('unknown-model'), false);
});

test('Gemini and Ollama send the text and the image of a multi-part message', () => {
  const messages: LLMMessage[] = [
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Describe the picture.' },
        { type: 'image_url', image_url: { url: `data:image/png;base64,${PIXEL}` } },
      ],
    },
  ];
  const convert = (provider: object): unknown => {
    const prepare: unknown = Reflect.get(provider, 'prepareMessages');
    assert.ok(typeof prepare === 'function');
    return prepare.call(provider, { model: 'any', messages });
  };

  assert.deepEqual(convert(new GeminiProvider({ apiKey: 'test' })), {
    systemInstruction: undefined,
    contents: [
      {
        role: 'user',
        parts: [
          { text: 'Describe the picture.' },
          { inlineData: { mimeType: 'image/png', data: PIXEL } },
        ],
      },
    ],
  });
  assert.deepEqual(convert(new OllamaProvider({ baseUrl: 'http://127.0.0.1:1' })), [
    { role: 'user', content: 'Describe the picture.', images: [PIXEL] },
  ]);
});

test('task-level plugins run their handler', async (context) => {
  let calls = 0;
  const requests = captureRequests(context, (_options, index) =>
    index === 0
      ? {
          content: '',
          toolCalls: [
            { id: 'call-1', type: 'function', function: { name: 'plugin_stock', arguments: {} } },
          ],
        }
      : {}
  );
  await withAgent({ useTools: true }, async (agent) => {
    const task = await agent.createTask({
      prompt: 'How many are left?',
      plugins: [
        {
          plugin: {
            name: 'warehouse',
            version: '1.0.0',
            description: 'Stock levels',
            tools: [
              {
                name: 'stock',
                description: 'Items in stock',
                parameters: {},
                handler: async () => {
                  calls++;
                  return { success: true, data: '7 left' };
                },
              },
            ],
          },
        },
      ],
    });
    await agent.executeTask(task.id);
  });
  assert.equal(calls, 1);
  assert.equal(requests[1].messages.at(-1)?.content, '7 left');
});

test('task-level MCP servers are connected with their own definitions', async (context) => {
  captureRequests(context);
  const connected: MCPServerDefinition[] = [];
  context.mock.method(MCP.prototype, 'addMCPServer', async (server: MCPServerDefinition) => {
    connected.push(server);
  });
  await withAgent({}, async (agent) => {
    const task = await agent.createTask({
      prompt: 'List the files.',
      mcpServers: [{ name: 'files', command: 'files-server', args: ['--root', '.'] }],
    });
    await agent.executeTask(task.id);
  });
  assert.deepEqual(connected, [{ name: 'files', command: 'files-server', args: ['--root', '.'] }]);
});

test('createTask leaves the caller metadata untouched', async () => {
  await withAgent({}, async (agent) => {
    const metadata = { team: 'support' };
    await agent.createTask({ prompt: 'First.', metadata, useTools: false, schedule: 'after:5s' });
    assert.deepEqual(metadata, { team: 'support' });
  });
});

test('tasks can be listed by completion time', async (context) => {
  captureRequests(context);
  await withAgent({}, async (agent) => {
    const first = await agent.createTask({ prompt: 'First.' });
    const second = await agent.createTask({ prompt: 'Second.' });
    await agent.executeTask(second.id);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await agent.executeTask(first.id);
    const tasks = await agent.listTasks({ orderBy: 'completedAt', order: 'asc' });
    assert.deepEqual(
      tasks.map((task) => task.prompt),
      ['Second.', 'First.']
    );
  });
});
