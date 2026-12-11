import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { Agent } from '../src/agent';
import type { AgentConfig } from '../src/agent/types';

const originalLogLevel = process.env.LOG_LEVEL;

after(() => {
  if (originalLogLevel === undefined) delete process.env.LOG_LEVEL;
  else process.env.LOG_LEVEL = originalLogLevel;
});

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
