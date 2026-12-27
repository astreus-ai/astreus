import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import { Agent } from '../src/agent';
import type { AgentConfigInput } from '../src/agent/types';
import { initializeDatabase } from '../src/database';
import { Graph } from '../src/graph';
import { LLM } from '../src/llm';
import type { LLMRequestOptions, LLMResponse } from '../src/llm/types';
import { Logger, initializeLoggerSync } from '../src/logger';

const quiet = new Logger({ level: 'silent', enableConsole: false, enableFile: false });
initializeLoggerSync({ level: 'silent', enableConsole: false, enableFile: false });

let directory: string;
let database: Awaited<ReturnType<typeof initializeDatabase>>;

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'astreus-graph-'));
  database = await initializeDatabase(
    { connectionString: `sqlite://${join(directory, 'graph.sqlite')}` },
    quiet
  );
});

after(async () => {
  await database.disconnect();
  await rm(directory, { recursive: true, force: true });
});

interface Call {
  system?: string;
  prompt: string;
  messages: string[];
  startedAt: number;
  overlap: number;
}

/** The scheduler, tasks, agents and storage are real; only the model call is replaced. */
function modelCalls(
  context: TestContext,
  behaviour: (prompt: string, index: number) => { wait?: number; fail?: boolean } = () => ({})
): Call[] {
  const calls: Call[] = [];
  let active = 0;
  context.mock.method(
    LLM.prototype,
    'generateResponse',
    async (options: LLMRequestOptions): Promise<LLMResponse> => {
      const prompt = String(options.messages.at(-1)?.content);
      const { wait = 0, fail } = behaviour(prompt, calls.length);
      active++;
      const call: Call = {
        system: options.messages
          .filter((message) => message.role === 'system')
          .map((message) => String(message.content))
          .join('\n'),
        prompt,
        messages: options.messages.map((message) => String(message.content)),
        startedAt: Date.now(),
        overlap: active,
      };
      calls.push(call);
      try {
        await new Promise((resolve) => setTimeout(resolve, wait));
        if (fail) throw new Error('provider unavailable');
        return {
          content: `answer to: ${prompt.split('\n').at(-1)}`,
          model: options.model,
          usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, cost: 0.01 },
        };
      } finally {
        active--;
      }
    }
  );
  return calls;
}

async function withAgents(
  configs: Partial<AgentConfigInput>[],
  run: (...agents: Agent[]) => Promise<void>
): Promise<void> {
  const agents: Agent[] = [];
  try {
    for (const config of configs) {
      agents.push(
        await Agent.create({ name: `graph-${randomUUID()}`, model: 'gpt-4o', ...config })
      );
    }
    await run(...agents);
  } finally {
    await Promise.all(agents.map((agent) => agent.destroy()));
  }
}

test('nodes run on their own agent, side by side, and pass results on', async (context) => {
  const calls = modelCalls(context, () => ({ wait: 100 }));
  await withAgents(
    [{ systemPrompt: 'planner' }, { systemPrompt: 'weather' }, { systemPrompt: 'tickets' }],
    async (planner, weather, tickets) => {
      const graph = new Graph({ name: 'trip', maxConcurrency: 3 }, planner);
      graph.addTaskNode({ name: 'Weather', prompt: 'Check the weather.', agentId: weather.id });
      graph.addTaskNode({ name: 'Tickets', prompt: 'Find tickets.', agent: tickets });
      const plan = graph.addTaskNode({
        name: 'Plan',
        prompt: 'Write the plan.',
        dependsOn: ['Weather', 'Tickets'],
      });

      const result = await graph.run();

      assert.equal(result.success, true);
      assert.deepEqual(calls.map((call) => call.system).sort(), ['planner', 'tickets', 'weather']);
      assert.equal(Math.max(...calls.map((call) => call.overlap)), 2);
      const final = calls.at(-1);
      assert.equal(final?.system, 'planner');
      assert.match(final?.prompt ?? '', /Weather[^]*answer to: Check the weather\./);
      assert.match(final?.prompt ?? '', /Tickets[^]*answer to: Find tickets\./);
      assert.match(final?.prompt ?? '', /Write the plan\.$/);
      assert.ok(await graph.getTaskByNode(plan));
      const weatherNode = graph.getNodes().find((node) => node.name === 'Weather');
      assert.ok(weatherNode && (await graph.getTaskByNode(weatherNode.id)));
      assert.equal((await graph.getTasks()).length, 3);
      await graph.destroy();
    }
  );
});

test('nodes that share an agent take turns without using up their timeout', async (context) => {
  const calls = modelCalls(context, () => ({ wait: 250 }));
  await withAgents([{}], async (agent) => {
    const graph = new Graph({ name: 'shared', maxConcurrency: 3 }, agent);
    for (const name of ['A', 'B', 'C']) graph.addTaskNode({ name, prompt: `Do ${name}.` });
    const result = await graph.run({ nodeTimeout: 450 });
    assert.deepEqual(result.errors, {});
    assert.equal(result.completedNodes, 3);
    assert.equal(Math.max(...calls.map((call) => call.overlap)), 1);
    await graph.destroy();
  });
});

test('a waiting node does not hold back a node whose agent is free', async (context) => {
  const calls = modelCalls(context, () => ({ wait: 100 }));
  await withAgents([{}, { systemPrompt: 'second' }], async (first, second) => {
    const graph = new Graph({ name: 'mixed', maxConcurrency: 2 }, first);
    graph.addTaskNode({ prompt: 'A.' });
    graph.addTaskNode({ prompt: 'B.' });
    graph.addTaskNode({ prompt: 'C.', agent: second });
    await graph.run();
    assert.deepEqual(
      calls.map((call) => call.prompt),
      ['A.', 'C.', 'B.']
    );
    await graph.destroy();
  });
});

test('a node that names an unknown agent fails instead of using another one', async (context) => {
  const calls = modelCalls(context);
  await withAgents([{}], async (agent) => {
    const graph = new Graph({ name: 'unknown-agent' }, agent);
    const missing = randomUUID();
    const node = graph.addTaskNode({ prompt: 'Work.', agentId: missing });
    const result = await graph.run();
    assert.equal(result.success, false);
    assert.match(result.errors[node], new RegExp(`Agent ${missing} not found`));
    assert.equal(calls.length, 0);
    await graph.destroy();
  });
});

test('retryAttempts runs a failed node again', async (context) => {
  const calls = modelCalls(context, (_prompt, index) => ({ fail: index === 0 }));
  await withAgents([{}], async (agent) => {
    const graph = new Graph({ name: 'retry', retryAttempts: 2 }, agent);
    const first = graph.addTaskNode({ prompt: 'Search hotels.' });
    graph.addTaskNode({ prompt: 'Plan.', dependencies: [first] });
    const result = await graph.run();
    assert.equal(result.success, true);
    assert.equal(calls.length, 3);
    // The failed attempt may have been billed, so the total is not known.
    assert.equal(result.usage.totalCost, undefined);
    await graph.destroy();
  });
});

test('a node fails once its retries are used up, and does not retry by default', async (context) => {
  const calls = modelCalls(context, () => ({ fail: true }));
  await withAgents([{}], async (agent) => {
    const once = new Graph({ name: 'no-retry' }, agent);
    once.addTaskNode({ prompt: 'Work.' });
    assert.equal((await once.run()).failedNodes, 1);
    assert.equal(calls.length, 1);
    const twice = new Graph({ name: 'one-retry', retryAttempts: 1 }, agent);
    twice.addTaskNode({ prompt: 'Work.' });
    assert.equal((await twice.run()).failedNodes, 1);
    assert.equal(calls.length, 3);
    await once.destroy();
    await twice.destroy();
  });
});

test('the graph timeout from the config applies, and undefined options keep the defaults', async (context) => {
  modelCalls(context, (prompt) => ({ wait: prompt === 'Slow.' ? 400 : 20 }));
  await withAgents([{}, {}], async (first, second) => {
    const limited = new Graph({ name: 'limited', timeout: 100 }, first);
    const slow = limited.addTaskNode({ prompt: 'Slow.' });
    const result = await limited.run();
    assert.match(result.errors[slow], /timed out after 100ms/);

    const relaxed = new Graph({ name: 'relaxed' }, second);
    relaxed.addTaskNode({ prompt: 'Quick.' });
    assert.equal((await relaxed.run({ timeout: undefined, nodeTimeout: undefined })).success, true);
    await new Promise((resolve) => setTimeout(resolve, 400));
    await limited.destroy();
    await relaxed.destroy();
  });
});

test('a scheduled node waits for its time and for its dependencies', async (context) => {
  const calls = modelCalls(context);
  await withAgents([{}], async (agent) => {
    const graph = new Graph({ name: 'scheduled', maxConcurrency: 2 }, agent);
    const later = graph.addTaskNode({ prompt: 'Later.', schedule: 'after:1s', priority: 10 });
    graph.addTaskNode({ prompt: 'After later.', dependencies: [later] });
    graph.addTaskNode({ prompt: 'Now.' });
    const startedAt = Date.now();
    const result = await graph.run();
    assert.equal(result.success, true);
    assert.deepEqual(
      calls.map((call) => call.prompt),
      ['Now.', 'Later.', 'After later.']
    );
    assert.ok(calls[1].startedAt - startedAt >= 990);
    await graph.destroy();
  });
});

test('waitForScheduled and respectSchedules control scheduled nodes', async (context) => {
  modelCalls(context);
  await withAgents([{}], async (agent) => {
    const graph = new Graph({ name: 'schedule-options' }, agent);
    const later = graph.addTaskNode({ prompt: 'Later.', schedule: 'after:2h' });
    const now = graph.addTaskNode({ prompt: 'Now.' });
    const skipped = await graph.run({ waitForScheduled: false });
    assert.equal(skipped.success, true);
    assert.equal(graph.getNode(later)?.status, 'skipped');
    assert.equal(graph.getNode(now)?.status, 'completed');
    const ignored = await graph.run({ respectSchedules: false });
    assert.equal(ignored.completedNodes, 1);
    assert.equal(graph.getNode(later)?.status, 'completed');
    await graph.destroy();
  });
});

test('mistakes in a node definition are reported when the node is added', async () => {
  await withAgents([{}], async (agent) => {
    const graph = new Graph({ name: 'mistakes' }, agent);
    assert.throws(
      () => graph.addTaskNode({ prompt: 'Plan.', dependsOn: ['Reserch'] }),
      /Dependency node not found: Reserch/
    );
    assert.throws(
      () => graph.addTaskNode({ prompt: 'Plan.', schedule: 'every:30m' }),
      /Invalid schedule "every:30m"/
    );
    assert.equal(graph.getNodes().length, 0);
    await graph.destroy();
  });
});

test('dependencies given by id create edges and never change the caller array', async () => {
  await withAgents([{}], async (agent) => {
    const graph = new Graph({ name: 'edges', autoLink: true }, agent);
    const first = graph.addTaskNode({ prompt: 'First.' });
    const second = graph.addTaskNode({ prompt: 'Second.' });
    const dependencies = [first];
    const third = graph.addTaskNode({ prompt: 'Third.', dependencies });
    assert.deepEqual(dependencies, [first]);
    assert.deepEqual(graph.getNode(third)?.dependencies, [first]);
    assert.deepEqual(
      graph.getEdges().map((edge) => [edge.fromNodeId, edge.toNodeId]),
      [
        [first, second],
        [first, third],
      ]
    );
    await graph.destroy();
  });
});

test('a saved graph keeps changes and options when it is loaded again', async (context) => {
  const calls = modelCalls(context, (_prompt, index) => ({ fail: index === 0 }));
  await withAgents([{}], async (agent) => {
    const graph = await Graph.create(
      { name: 'saved', subAgentAware: true, maxContextTokens: 5000, subAgentNodeTimeout: 9000 },
      agent
    );
    const first = graph.addTaskNode({ prompt: 'First.', stream: false });
    const second = graph.addTaskNode({
      prompt: 'Second.',
      schedule: 'after:1s',
      useSubAgents: false,
      subAgentDelegation: 'manual',
      subAgentCoordination: 'parallel',
    });
    await graph.update();
    graph.addEdge(first, second);
    assert.equal((await graph.run()).success, false);

    const graphId = graph.getGraph().id;
    assert.ok(graphId);
    const failed = await Graph.findById(graphId, agent);
    assert.ok(failed);
    const { config } = failed.getGraph();
    assert.equal(config.subAgentAware, true);
    assert.equal(config.maxContextTokens, 5000);
    assert.equal(config.subAgentNodeTimeout, 9000);
    const node = failed.getNode(second);
    assert.deepEqual(node?.dependencies, [first]);
    assert.equal(node?.schedule, 'after:1s');
    assert.equal(node?.useSubAgents, false);
    assert.equal(node?.subAgentDelegation, 'manual');
    assert.equal(node?.subAgentCoordination, 'parallel');
    assert.match(failed.getNode(first)?.error ?? '', /provider unavailable/);

    assert.equal((await failed.run()).success, true);
    assert.equal(calls.length, 3);
    const finished = await Graph.findById(graphId, agent);
    assert.equal(finished?.getNode(first)?.error, undefined);
    assert.equal(finished?.getNode(first)?.usage?.totalTokens, 15);
    await Promise.all([graph, failed, finished].map((item) => item?.destroy()));
  });
});

test('context tokens are part of the node usage', async (context) => {
  modelCalls(context);
  await withAgents([{ memory: true }], async (agent) => {
    const graph = new Graph({ name: 'context' }, agent);
    graph.addTaskNode({ prompt: 'Remember this sentence for later.' });
    const result = await graph.run();
    assert.ok(result.usage.totalContextTokens > 0);
    await graph.destroy();
  });
});
