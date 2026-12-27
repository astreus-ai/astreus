import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { AskOptions, IAgent } from '../src/agent/types';
import { isSubAgentError } from '../src/errors';
import { LLM } from '../src/llm';
import { SubAgent } from '../src/sub-agent';

const originalLogLevel = process.env.LOG_LEVEL;

before(() => {
  process.env.LOG_LEVEL = 'silent';
});
after(() => {
  if (originalLogLevel === undefined) delete process.env.LOG_LEVEL;
  else process.env.LOG_LEVEL = originalLogLevel;
});

interface Team {
  agents: IAgent[];
  events: string[];
  prompts: Record<string, string>;
}

/** Agents that answer with "<name>-result", or fail when their name is in `failing` */
function createTeam(names: string[], failing: string[] = []): Team {
  const events: string[] = [];
  const prompts: Record<string, string> = {};
  const agents = names.map((name) => ({
    id: `${name}-id`,
    name,
    config: {},
    getContext: () => [],
    ask: async (prompt: string) => {
      events.push(`${name}:start`);
      prompts[name] = prompt;
      await new Promise((resolve) => setImmediate(resolve));
      events.push(`${name}:end`);
      if (failing.includes(name)) throw new Error(`${name} has no access`);
      return `${name}-result`;
    },
  }));
  return { agents: agents as unknown as IAgent[], events, prompts };
}

const run = (team: Team, options: AskOptions): Promise<string> =>
  new SubAgent().executeWithSubAgents('Write the plan', team.agents, options);

test('sequential delegation runs in order and hands over the previous result', async () => {
  const team = createTeam(['first', 'second']);
  await run(team, { delegation: 'sequential' });
  assert.deepEqual(team.events, ['first:start', 'first:end', 'second:start', 'second:end']);
  assert.match(team.prompts.second, /Result from first: first-result/);
});

test('delegation without a coordination option stays parallel, and an explicit one wins', async () => {
  const taskAssignment = { 'first-id': 'research', 'second-id': 'write' };
  const manual = createTeam(['first', 'second']);
  await run(manual, { delegation: 'manual', taskAssignment });
  assert.deepEqual(manual.events.slice(0, 2), ['first:start', 'second:start']);

  const explicit = createTeam(['first', 'second']);
  await run(explicit, { delegation: 'sequential', coordination: 'parallel' });
  assert.deepEqual(explicit.events.slice(0, 2), ['first:start', 'second:start']);
});

test('sequential coordination passes earlier results to automatically delegated tasks', async (context) => {
  context.mock.method(LLM.prototype, 'generateResponse', async () => ({
    model: 'stub',
    content: JSON.stringify({
      tasks: [
        { agentId: 'first-id', task: 'research', priority: 8 },
        { agentId: 'second-id', task: 'write the report', priority: 5 },
      ],
    }),
  }));
  const team = createTeam(['first', 'second']);
  await run(team, { delegation: 'auto', coordination: 'sequential' });
  assert.equal(team.prompts.first, 'research');
  assert.match(team.prompts.second, /Result from first: first-result/);
  assert.match(team.prompts.second, /write the report/);
});

for (const names of [['first'], ['first', 'second']]) {
  test(`throws SubAgentError when all ${names.length} sub-agent(s) fail`, async () => {
    const team = createTeam(names, names);
    const assignment = Object.fromEntries(names.map((name) => [`${name}-id`, 'work']));
    await assert.rejects(
      run(team, { delegation: 'manual', taskAssignment: assignment }),
      (error: unknown) =>
        isSubAgentError(error) && names.every((name) => error.message.includes(name))
    );
  });
}

test('a partial failure keeps the successful result and names the failed agent', async () => {
  const team = createTeam(['first', 'second'], ['second']);
  const result = await run(team, {
    delegation: 'manual',
    taskAssignment: { 'first-id': 'research', 'second-id': 'write' },
  });
  assert.match(result, /## first Results\n\nfirst-result/);
  assert.match(result, /## second Failed\n\n.*second has no access/);
});
