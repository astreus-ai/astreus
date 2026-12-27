import assert from 'node:assert/strict';
import { after, before, test, type TestContext } from 'node:test';
import { ContextManager } from '../src/context';
import type { ContextCompressorOptions } from '../src/context/types';
import { LLM } from '../src/llm';

const originalLogLevel = process.env.LOG_LEVEL;

before(() => {
  process.env.LOG_LEVEL = 'silent';
});
after(() => {
  if (originalLogLevel === undefined) delete process.env.LOG_LEVEL;
  else process.env.LOG_LEVEL = originalLogLevel;
});

type Reply = (prompt: string) => Promise<string>;

const isSummary = (prompt: string): boolean => prompt.startsWith('Summarize');

/** Answer every compression request from the test; returns the prompts that were sent */
function useModel(context: TestContext, reply: Reply): string[] {
  const prompts: string[] = [];
  context.mock.method(
    LLM.prototype,
    'generateResponse',
    async (request: { messages: Array<{ content: string }> }) => {
      const prompt = request.messages[0].content;
      prompts.push(prompt);
      return { content: await reply(prompt), model: 'stub' };
    }
  );
  return prompts;
}

const message = (index: number): string => `message-${index} ${'word '.repeat(40)}`.trim();

async function createConversation(
  count: number,
  options: ContextCompressorOptions = {}
): Promise<ContextManager> {
  const manager = new ContextManager({ autoCompress: false, maxContextLength: 100, ...options });
  for (let index = 0; index < count; index++) {
    await manager.addMessage({
      role: index % 2 === 0 ? 'user' : 'assistant',
      content: message(index),
    });
  }
  return manager;
}

const contents = (manager: ContextManager): string[] =>
  manager.getMessages().map(({ content }) => content);

test('hybrid compression summarizes what it does not select, also below 20 messages', async (context) => {
  const prompts = useModel(context, async (prompt) => (isSummary(prompt) ? 'SUMMARY' : '0'));
  const manager = await createConversation(12);
  const result = await manager.compressContext();

  assert.equal(result.success, true);
  assert.deepEqual(prompts.map(isSummary), [false, true]);
  assert.deepEqual(contents(manager), [
    message(0),
    '[Context Compressed] Previous 4 messages summarized:\nSUMMARY',
    message(9),
    message(10),
    message(11),
  ]);
});

for (const compressionStrategy of ['summarize', 'selective'] as const) {
  test(`${compressionStrategy} compression with preserveLastN 0 compresses every message`, async (context) => {
    useModel(context, async (prompt) => (isSummary(prompt) ? 'SUMMARY' : '1'));
    const manager = await createConversation(6, { compressionStrategy, preserveLastN: 0 });
    assert.equal((await manager.compressContext()).success, true);
    assert.equal(manager.getMessages().length, 1);
  });
}

for (const compressionStrategy of ['summarize', 'selective', 'hybrid'] as const) {
  for (const [failure, reply] of [
    ['fails', async () => Promise.reject(new Error('rate limited'))],
    ['answers with nothing', async () => '  '],
  ] as Array<[string, Reply]>) {
    test(`${compressionStrategy} compression keeps every message when the model ${failure}`, async (context) => {
      useModel(context, reply);
      const manager = await createConversation(12, { compressionStrategy });
      const before = contents(manager);
      const result = await manager.compressContext();

      assert.equal(result.success, false);
      assert.match(result.error ?? '', /rate limited|empty/);
      assert.deepEqual(contents(manager), before);
    });
  }
}

test('a message added while the context is being compressed is kept', async (context) => {
  let finish: (summary: string) => void = () => {};
  const summary = new Promise<string>((resolve) => {
    finish = resolve;
  });
  let markStarted: () => void = () => {};
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  useModel(context, async () => {
    markStarted();
    return summary;
  });
  const manager = await createConversation(8, { compressionStrategy: 'summarize' });

  const compression = manager.compressContext();
  await started;
  const added = manager.addMessage({ role: 'user', content: 'sent during compression' });
  finish('SUMMARY');

  assert.equal((await compression).success, true);
  await added;
  assert.equal(contents(manager).at(-1), 'sent during compression');
  assert.equal(manager.getMessages().length, 5);
});

test(
  'automatic compression still runs inside the message queue',
  { timeout: 5000 },
  async (context) => {
    useModel(context, async () => 'SUMMARY');
    const manager = await createConversation(6, {
      compressionStrategy: 'summarize',
      preserveLastN: 1,
      ...{ autoCompress: true },
    });
    assert.equal(manager.getMessages().length, 2);
    assert.equal(contents(manager).at(-1), message(5));
  }
);
