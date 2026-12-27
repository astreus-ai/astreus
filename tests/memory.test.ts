import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { Agent } from '../src/agent';
import type { AgentConfigInput } from '../src/agent/types';
import { initializeDatabase } from '../src/database';
import { parseTimestamp } from '../src/database/timestamps';
import { Graph } from '../src/graph';
import { LLM } from '../src/llm';
import { Logger, initializeLoggerSync } from '../src/logger';
import { Memory } from '../src/memory';

const quiet = new Logger({ level: 'silent', enableConsole: false, enableFile: false });
initializeLoggerSync({ level: 'silent', enableConsole: false, enableFile: false });

const zone = process.env.TZ;
let directory: string;
let database: Awaited<ReturnType<typeof initializeDatabase>>;

before(async () => {
  // Any zone away from UTC shows a timestamp that is read as local time
  process.env.TZ = 'Asia/Tokyo';
  directory = await mkdtemp(join(tmpdir(), 'astreus-memory-'));
  database = await initializeDatabase(
    { connectionString: `sqlite://${join(directory, 'memory.sqlite')}` },
    quiet
  );
});

after(async () => {
  await database.disconnect();
  await rm(directory, { recursive: true, force: true });
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

async function createAgent(config: Partial<AgentConfigInput> = {}): Promise<Agent> {
  return Agent.create({ name: `memory-${randomUUID()}`, memory: true, ...config });
}

test('timestamps are correct in every timezone and updates move updatedAt', async () => {
  const agent = await createAgent();
  const start = Date.now();
  const memory = await agent.addMemory('First note');
  assert.ok(Math.abs(memory.createdAt.getTime() - start) < 5000);
  assert.ok(Math.abs((agent.config.createdAt?.getTime() ?? 0) - start) < 5000);

  await new Promise((done) => setTimeout(done, 15));
  const updated = await agent.updateMemory(memory.id, { content: 'Changed note' });
  assert.ok(updated);
  assert.ok(updated.updatedAt.getTime() > memory.updatedAt.getTime());
  assert.equal(updated.createdAt.getTime(), memory.createdAt.getTime());
  await agent.destroy();
});

test('rows written by CURRENT_TIMESTAMP and by PostgreSQL are read as UTC', () => {
  const expected = Date.UTC(2026, 0, 2, 3, 4, 5);
  assert.equal(parseTimestamp('2026-01-02 03:04:05').getTime(), expected);
  assert.equal(parseTimestamp('2026-01-02 03:04:05.250').getTime(), expected + 250);
  assert.equal(parseTimestamp('2026-01-02T03:04:05.000Z').getTime(), expected);
  assert.equal(parseTimestamp(new Date(expected)).getTime(), expected);
});

test('date filters select the right memories', async () => {
  const agent = await createAgent();
  await agent.addMemory('early note');
  await new Promise((done) => setTimeout(done, 15));
  const middle = new Date();
  await new Promise((done) => setTimeout(done, 15));
  await agent.addMemory('late note');

  const late = await agent.listMemories({ startDate: middle });
  assert.deepEqual(
    late.map((memory) => memory.content),
    ['late note']
  );
  const early = await agent.searchMemories('note', { endDate: middle });
  assert.deepEqual(
    early.map((memory) => memory.content),
    ['early note']
  );
  await agent.destroy();
});

test('text search finds percent signs and underscores literally', async () => {
  const agent = await createAgent();
  await agent.addMemory('Discount is 50% today');
  await agent.addMemory('Discount is 500 today');
  await agent.addMemory('Use snake_case here');
  const contents = async (query: string) =>
    (await agent.searchMemories(query)).map((memory) => memory.content);
  assert.deepEqual(await contents('50%'), ['Discount is 50% today']);
  assert.deepEqual(await contents('snake_case'), ['Use snake_case here']);
  assert.deepEqual(await contents('snakeXcase'), []);
  await agent.destroy();
});

test('similarity search stays in its session and finds the closest match, however old', async (t) => {
  // The text itself carries its closeness to the query
  t.mock.method(LLM.prototype, 'generateEmbedding', async (text: string) => {
    const closeness = Number(/\d\.\d+/.exec(text)?.[0] ?? 1);
    return { embedding: [closeness, Math.sqrt(1 - closeness ** 2)] };
  });
  const agent = await createAgent({ embeddingModel: 'text-embedding-3-small' });
  const memory = new Memory(agent);
  await memory.addMemory('best 0.99', undefined, { sessionId: 'mine' });
  await memory.addMemory('secret 1.0', undefined, { sessionId: 'other' });
  for (let i = 0; i < 6; i++) {
    await memory.addMemory(`fair 0.8${i}`, undefined, { sessionId: 'mine' });
  }

  const search = async (offset: number) =>
    (
      await memory.searchMemoriesBySimilarity('query', {
        sessionId: 'mine',
        limit: 2,
        pageSize: 2,
        offset,
      })
    ).map((item) => item.content);
  assert.deepEqual(await search(0), ['best 0.99', 'fair 0.85']);
  assert.deepEqual(await search(2), ['fair 0.84', 'fair 0.83']);
  await agent.destroy();
});

test('deleting an agent also deletes its memories', async () => {
  const agent = await createAgent();
  await agent.addMemory('Note');
  const knex = database.getKnex();
  assert.equal((await knex('memories').where({ agentId: agent.id })).length, 1);
  assert.equal(await database.deleteAgent(agent.id), true);
  assert.equal((await knex('memories').where({ agentId: agent.id })).length, 0);
  await agent.destroy();
});

test('Agent.create() keeps its sub-agents, also after an update', async () => {
  const helper = await createAgent();
  const lead = await createAgent({ subAgents: [helper] });
  assert.deepEqual(lead.config.subAgents, [helper]);
  await lead.update({ description: 'Leads the team' });
  assert.deepEqual(lead.config.subAgents, [helper]);
  await lead.destroy();
  await helper.destroy();
});

test('tasks and memories of a graph are stored with foreign keys enforced', async (t) => {
  t.mock.method(LLM.prototype, 'generateResponse', async (options: { model: string }) => ({
    content: 'Done.',
    model: options.model,
  }));
  const agent = await createAgent();
  const graph = new Graph({ name: 'keys' }, agent);
  graph.addTaskNode({ prompt: 'One step' });
  const result = await graph.run();
  assert.equal(result.success, true);
  await graph.destroy();
  await agent.destroy();
});

test('sub-agent work reaches the parent with contextIsolation "merge"', async (t) => {
  t.mock.method(LLM.prototype, 'generateResponse', async (options: { model: string }) => ({
    content: 'The hotel is booked.',
    model: options.model,
  }));
  const helper = await createAgent();
  const lead = await createAgent({ subAgents: [helper] });
  await lead.executeWithSubAgents('Book a hotel', [helper], {
    delegation: 'manual',
    taskAssignment: { [helper.id]: 'Book a hotel' },
    contextIsolation: 'merge',
  });
  const merged = await lead.searchMemories('The hotel is booked.');
  assert.equal(merged[0]?.metadata?.mergedFromAgentId, helper.id);
  await lead.destroy();
  await helper.destroy();
});

test('coordinateAgents() keeps earlier results when a later task fails, in both modes', async (t) => {
  t.mock.method(
    LLM.prototype,
    'generateResponse',
    async (options: { model: string; messages: { content: unknown }[] }) => {
      if (JSON.stringify(options.messages).includes('Break')) throw new Error('no access');
      return { content: 'Done.', model: options.model };
    }
  );
  const lead = await createAgent();
  const first = await createAgent();
  const second = await createAgent();
  for (const mode of ['sequential', 'parallel'] as const) {
    const results = await lead.coordinateAgents(
      [
        { agent: first, prompt: 'Work' },
        { agent: second, prompt: 'Break' },
      ],
      mode
    );
    assert.deepEqual(
      results.map(({ result }) => result),
      ['Done.'],
      mode
    );
  }
  for (const agent of [lead, first, second]) await agent.destroy();
});
