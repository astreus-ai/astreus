import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { Agent } from '../src/agent';
import type { AgentConfig } from '../src/agent/types';
import { getDatabase, initializeDatabase } from '../src/database';
import { getPoolManager } from '../src/database/knex';

const execute = promisify(execFile);
const fixture = join(import.meta.dirname, 'fixtures', 'agent-shutdown.ts');
const loadExitFixture = join(import.meta.dirname, 'fixtures', 'agent-load-exit.ts');
const originalEnvironment = {
  DB_URL: process.env.DB_URL,
  LOG_LEVEL: process.env.LOG_LEVEL,
  OPENAI_API_KEY: process.env.OPENAI_API_KEY,
};
let directory: string;

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'astreus-agent-lifecycle-test-'));
  process.env.DB_URL = `sqlite://${join(directory, 'agents.sqlite')}`;
  process.env.LOG_LEVEL = 'silent';
  // Agent setup only builds the provider client; no request is sent.
  process.env.OPENAI_API_KEY = 'placeholder-not-a-real-key';
});

after(async () => {
  for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  if (directory) await rm(directory, { recursive: true, force: true });
});

interface FixtureRun {
  code: number;
  stdout: string;
}

/** Run a fixture (the shutdown one by default); a process that does not exit by itself is killed and fails. */
async function runFixture(
  environment: Record<string, string>,
  script: string = fixture
): Promise<FixtureRun> {
  // The child picks its own NODE_ENV and LOG_LEVEL; never inherit the test runner's.
  const inherited = { ...process.env };
  delete inherited.NODE_ENV;
  delete inherited.LOG_LEVEL;
  try {
    const { stdout } = await execute(process.execPath, ['--import', 'tsx', script], {
      env: {
        ...inherited,
        DB_URL: `sqlite://${join(directory, `fixture-${Date.now()}.sqlite`)}`,
        OPENAI_API_KEY: 'placeholder-not-a-real-key',
        ...environment,
      },
      timeout: 20000,
    });
    return { code: 0, stdout };
  } catch (error) {
    const failure = error as { code?: number | null; killed?: boolean; stdout?: string };
    assert.notEqual(failure.killed, true, 'process did not exit after agent.destroy()');
    return { code: failure.code ?? -1, stdout: failure.stdout ?? '' };
  }
}

interface LogRecord {
  level: string;
  msg: string;
  framework: string;
}

function parseRecords(stdout: string): LogRecord[] {
  return stdout
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as LogRecord);
}

function agentConfig(name: string, debug: boolean): AgentConfig {
  const now = new Date();
  return {
    id: randomUUID(),
    name,
    memory: false,
    knowledge: false,
    vision: false,
    useTools: true,
    autoContextCompression: false,
    debug,
    createdAt: now,
    updatedAt: now,
  };
}

test('agent loggers follow LOG_LEVEL unless the agent is in debug mode', () => {
  const levelOf = (logLevel: string | undefined, debug: boolean): string => {
    if (logLevel === undefined) delete process.env.LOG_LEVEL;
    else process.env.LOG_LEVEL = logLevel;
    const agent = new Agent(agentConfig('logger-level', debug));
    agent.logger.dispose();
    return agent.logger.config.level;
  };
  try {
    assert.equal(levelOf('warn', false), 'warn');
    assert.equal(levelOf('error', false), 'error');
    assert.equal(levelOf(undefined, false), 'info');
    assert.equal(levelOf('warn', true), 'debug');
  } finally {
    process.env.LOG_LEVEL = 'silent';
  }
});

test('destroying one agent keeps the shared database open for the others', async () => {
  const first = await Agent.create({ name: 'shared-first' });
  const second = await Agent.create({ name: 'shared-second' });
  const database = await getDatabase();
  const monitor = getPoolManager(database.getKnex());

  await first.destroy();
  assert.equal(await getDatabase(), database);
  await second.update({ temperature: 0.2 });
  assert.equal(second.config.temperature, 0.2);

  // destroy() is idempotent: a second call must not release another agent's hold.
  await first.destroy();
  assert.equal(monitor.canAcquire(), true);

  await second.destroy();
  assert.equal(monitor.canAcquire(), false, 'the last destroy() closes the database');

  // The next use opens a fresh connection.
  const third = await Agent.create({ name: 'shared-first' });
  try {
    assert.notEqual(await getDatabase(), database);
    assert.equal(third.name, 'shared-first');
  } finally {
    await third.destroy();
  }
});

test('destroy() leaves a database opened with initializeDatabase() to its caller', async () => {
  const database = await initializeDatabase({
    connectionString: `sqlite://${join(directory, 'explicit.sqlite')}`,
  });
  try {
    const agent = await Agent.create({ name: 'explicit-owner' });
    await agent.destroy();
    assert.equal(await getDatabase(), database);
    assert.equal(getPoolManager(database.getKnex()).canAcquire(), true);
  } finally {
    await database.disconnect();
  }
});

test('destroy() keeps the persisted memories and context of a memory agent', async () => {
  const first = await Agent.create({ name: 'persistent-memory', memory: true });
  await first.addMemory('The user prefers metric units.');
  await first.addMemory('The user lives in Lisbon.');
  assert.equal((await first.listMemories()).length, 2);
  assert.equal(first.getContext().length, 2);
  await first.destroy();

  const second = await Agent.create({ name: 'persistent-memory', memory: true });
  try {
    assert.deepEqual(
      (await second.listMemories({ orderBy: 'createdAt', order: 'asc' })).map(
        (memory) => memory.content
      ),
      ['The user prefers metric units.', 'The user lives in Lisbon.']
    );
    assert.equal(second.getContext().length, 2, 'the saved context is restored');
  } finally {
    await second.clearMemories();
    await second.destroy();
  }
});

test('clearing the context deletes memories only when asked to', async () => {
  const agent = await Agent.create({ name: 'context-clearing', memory: true });
  try {
    await agent.addMemory('Remember the project codename.');
    await agent.clearContext();
    assert.equal(agent.getContext().length, 0);
    assert.equal((await agent.listMemories()).length, 1, 'clearContext() keeps memories');

    await agent.addMemory('Remember the release date.');
    await agent.clearContext({ syncWithMemory: true });
    assert.equal(agent.getContext().length, 0);
    assert.equal((await agent.listMemories()).length, 0, 'syncWithMemory deletes memories');

    await agent.addMemory('Remember the team name.');
    assert.equal(await agent.clearMemories(), 1);
    assert.equal(agent.getContext().length, 0, 'clearMemories() also clears the context');
  } finally {
    await agent.destroy();
  }
});

test('a process exits by itself after agent.destroy()', async () => {
  const run = await runFixture({ NODE_ENV: 'production', LOG_LEVEL: 'info' });
  assert.equal(run.code, 0);
  const messages = parseRecords(run.stdout).map((record) => record.msg);
  assert.ok(messages.includes('Database disconnected'));
});

for (const [fixtureCase, expected] of [
  ['failed-create', 'create failed'],
  ['missing-agent', 'not found'],
  ['list', 'listed 0'],
] as const) {
  test(`a process exits by itself after an agent lookup that leaves no agent (${fixtureCase})`, async () => {
    const run = await runFixture(
      { NODE_ENV: 'production', LOG_LEVEL: 'silent', FIXTURE_CASE: fixtureCase },
      loadExitFixture
    );
    assert.equal(run.code, 0);
    assert.equal(run.stdout.trim().split('\n').at(-1), expected);
  });
}

test('LOG_LEVEL=warn hides info records, and SQLite queries log no pool warning', async () => {
  const run = await runFixture({ NODE_ENV: 'production', LOG_LEVEL: 'warn' });
  assert.equal(run.code, 0);
  const records = parseRecords(run.stdout);
  assert.deepEqual(
    records.map(({ level, msg }) => ({ level, msg })),
    [{ level: 'warn', msg: 'fixture warning' }]
  );
});

test('log records and the pretty prefix name the product Astreus AI', async () => {
  const json = await runFixture({ NODE_ENV: 'production', LOG_LEVEL: 'warn' });
  const [record] = parseRecords(json.stdout);
  assert.equal(record?.framework, 'Astreus AI');

  const pretty = await runFixture({ LOG_LEVEL: 'warn', NO_COLOR: '1' });
  assert.equal(pretty.code, 0);
  assert.match(pretty.stdout, /Astreus AI \[.*shutdown-fixture.*fixture warning/);
});
