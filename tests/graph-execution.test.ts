import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { Graph } from '../src/graph';
import type { GraphNode } from '../src/graph/types';
import { initializeLoggerSync } from '../src/logger';

initializeLoggerSync({ level: 'silent', enableConsole: false, enableFile: false });

type NodeBehavior = { wait?: Promise<void>; fail?: boolean };

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

/**
 * A graph whose scheduler is real but whose node execution and storage are replaced,
 * so no provider credentials or database are needed. Behaviors are keyed by node name.
 */
function scheduledGraph(context: TestContext, behaviors: Record<string, NodeBehavior>) {
  const graph = new Graph({ name: 'graph-execution-regression', maxConcurrency: 2 });
  graph.getGraph().id = randomUUID();
  context.mock.method(graph, 'initialize', async () => {});
  context.mock.method(graph, 'update', async () => {});
  const started: string[] = [];

  Object.defineProperty(graph, 'executeNode', {
    value: async (node: GraphNode) => {
      started.push(node.name);
      node.status = 'running';
      const behavior = behaviors[node.name] ?? {};
      await behavior.wait;
      if (behavior.fail) throw new Error(`${node.name} failed`);
      return { type: 'task', taskId: randomUUID(), response: `${node.name} done` };
    },
  });

  return { graph, started };
}

function addChain(graph: Graph, names: string[]): Record<string, string> {
  const ids: Record<string, string> = {};
  let previous: string | undefined;
  for (const name of names) {
    ids[name] = graph.addTaskNode({
      name,
      prompt: `Run ${name}.`,
      agentId: randomUUID(),
      dependencies: previous ? [previous] : [],
    });
    previous = ids[name];
  }
  return ids;
}

function statusOf(graph: Graph, id: string): string | undefined {
  return graph.getNode(id)?.status;
}

/** Let pending promise callbacks run without advancing mocked timers. */
function flushCallbacks(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function activeTimeouts(): number {
  return process.getActiveResourcesInfo().filter((resource) => resource === 'Timeout').length;
}

test('a node running longer than the old polling budget completes successfully', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const slow = signal();
  const { graph, started } = scheduledGraph(context, { Research: { wait: slow.promise } });
  const ids = addChain(graph, ['Research', 'Writing']);

  let settled = false;
  const running = graph.run({ timeout: 600_000, nodeTimeout: 300_000 });
  void running.then(() => {
    settled = true;
  });

  // Two minutes of simulated time while the first node is still working. The old loop
  // counted every 100ms poll as an iteration and aborted after about ten seconds.
  for (let elapsed = 0; elapsed < 120_000; elapsed += 100) {
    await flushCallbacks();
    context.mock.timers.tick(100);
  }
  await flushCallbacks();
  assert.equal(settled, false, 'run() must wait for the running node');

  slow.resolve();
  const result = await running;

  assert.equal(result.success, true);
  assert.equal(result.graph.status, 'completed');
  assert.equal(result.completedNodes, 2);
  assert.equal(result.failedNodes, 0);
  assert.deepEqual(started, ['Research', 'Writing']);
  assert.equal(statusOf(graph, ids.Writing), 'completed');
  assert.ok(
    !result.graph.executionLog.some((entry) => /max iterations/.test(entry.message)),
    'no infinite loop guard may fire'
  );
});

test('a failed node skips every transitive dependant before run() resolves', async (context) => {
  const { graph, started } = scheduledGraph(context, { Research: { fail: true } });
  const ids = addChain(graph, ['Research', 'Writing', 'SEO', 'Publishing']);

  const result = await graph.run({ timeout: 5000, nodeTimeout: 5000 });

  assert.equal(result.success, false);
  assert.equal(result.graph.status, 'failed');
  assert.equal(result.completedNodes, 0);
  assert.equal(result.failedNodes, 1);
  assert.deepEqual(started, ['Research']);
  assert.equal(statusOf(graph, ids.Research), 'failed');
  assert.equal(statusOf(graph, ids.Writing), 'skipped');
  assert.equal(statusOf(graph, ids.SEO), 'skipped');
  assert.equal(statusOf(graph, ids.Publishing), 'skipped');
  assert.match(result.errors[ids.Research], /Research failed/);
  assert.ok(
    !result.graph.executionLog.some((entry) => /max iterations/.test(entry.message)),
    'no infinite loop guard may fire'
  );
});

test('independent branches keep running when a sibling branch fails', async (context) => {
  const { graph, started } = scheduledGraph(context, { Broken: { fail: true } });
  const broken = graph.addTaskNode({ name: 'Broken', prompt: 'Fail.', agentId: randomUUID() });
  const healthy = graph.addTaskNode({ name: 'Healthy', prompt: 'Work.', agentId: randomUUID() });
  const afterBroken = graph.addTaskNode({
    name: 'AfterBroken',
    prompt: 'Never runs.',
    agentId: randomUUID(),
    dependencies: [broken],
  });
  const afterHealthy = graph.addTaskNode({
    name: 'AfterHealthy',
    prompt: 'Runs.',
    agentId: randomUUID(),
    dependencies: [healthy],
  });

  const result = await graph.run({ timeout: 5000, nodeTimeout: 5000 });

  assert.equal(result.success, false);
  assert.equal(result.completedNodes, 2);
  assert.equal(result.failedNodes, 1);
  assert.equal(statusOf(graph, afterBroken), 'skipped');
  assert.equal(statusOf(graph, afterHealthy), 'completed');
  assert.ok(!started.includes('AfterBroken'));
});

test('a timed out node fails, its late result is ignored and dependants are skipped', async (context) => {
  const late = signal();
  const { graph, started } = scheduledGraph(context, { Research: { wait: late.promise } });
  const ids = addChain(graph, ['Research', 'Writing']);

  const result = await graph.run({ timeout: 5000, nodeTimeout: 50 });

  assert.equal(result.success, false);
  assert.equal(result.failedNodes, 1);
  assert.equal(result.completedNodes, 0);
  assert.match(result.errors[ids.Research], /timed out after 50ms/);
  assert.equal(statusOf(graph, ids.Writing), 'skipped');

  late.resolve();
  await flushCallbacks();
  assert.equal(statusOf(graph, ids.Research), 'failed', 'a late result must not revive the node');
  assert.equal(result.completedNodes, 0);
  assert.deepEqual(started, ['Research']);
});

test('run() leaves no timers behind and stops scheduling after the graph timeout', async (context) => {
  const stuck = signal();
  const { graph, started } = scheduledGraph(context, { Research: { wait: stuck.promise } });
  const ids = addChain(graph, ['Research', 'Writing']);
  const baseline = activeTimeouts();

  const result = await graph.run({ timeout: 50, nodeTimeout: 60_000 });

  assert.equal(result.success, false);
  assert.equal(result.graph.status, 'failed');
  assert.equal(statusOf(graph, ids.Research), 'failed');
  assert.match(result.errors[ids.Research], /timed out after 50ms/);
  assert.equal(statusOf(graph, ids.Writing), 'skipped');
  assert.equal(activeTimeouts(), baseline, 'no graph timer may outlive run()');

  // The node finishing after run() returned must not restart the execution loop.
  stuck.resolve();
  await flushCallbacks();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(started, ['Research']);
  assert.equal(statusOf(graph, ids.Research), 'failed');
  assert.equal(activeTimeouts(), baseline);
});

test('run() clears its timers after a successful execution', async (context) => {
  const { graph } = scheduledGraph(context, {});
  addChain(graph, ['Research', 'Writing']);
  const baseline = activeTimeouts();

  const result = await graph.run({ timeout: 60_000, nodeTimeout: 60_000 });

  assert.equal(result.success, true);
  assert.equal(activeTimeouts(), baseline);
});
