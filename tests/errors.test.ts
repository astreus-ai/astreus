import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AstreusError,
  ConfigurationError,
  ContextError,
  DatabaseError,
  GraphNodeError,
  KnowledgeError,
  LLMApiError,
  MCPConnectionError,
  SubAgentError,
  ToolError,
  VisionError,
  isAstreusError,
  isConfigurationError,
  isContextError,
  isDatabaseError,
  isGraphNodeError,
  isKnowledgeError,
  isLLMApiError,
  isMCPConnectionError,
  isSubAgentError,
  isToolError,
  isVisionError,
} from '../src';

test('package entry exports AstreusError and its guard', () => {
  const cause = new Error('original failure');
  const error = new AstreusError('wrapped failure', cause);

  assert.ok(error instanceof Error);
  assert.equal(error.name, 'AstreusError');
  assert.equal(error.cause, cause);
  assert.ok(isAstreusError(error));
  assert.ok(!isAstreusError(cause));
});

test('public error subclasses preserve their prototypes, names, and causes', () => {
  const cause = new Error('original failure');
  const message = 'wrapped failure';
  const cases = [
    [ConfigurationError, new ConfigurationError(message, cause), isConfigurationError],
    [ContextError, new ContextError(message, cause), isContextError],
    [DatabaseError, new DatabaseError(message, cause), isDatabaseError],
    [
      GraphNodeError,
      new GraphNodeError(message, 'fixture', 'Fixture', 'execution', undefined, undefined, cause),
      isGraphNodeError,
    ],
    [KnowledgeError, new KnowledgeError(message, cause), isKnowledgeError],
    [LLMApiError, new LLMApiError(message, 'fixture', cause), isLLMApiError],
    [MCPConnectionError, new MCPConnectionError(message, 'fixture', cause), isMCPConnectionError],
    [SubAgentError, new SubAgentError(message, 'fixture', cause), isSubAgentError],
    [ToolError, new ToolError(message, 'fixture', 'plugin', 'execution', true, cause), isToolError],
    [VisionError, new VisionError(message, 'fixture', cause), isVisionError],
  ] as const;

  for (const [ErrorClass, error, guard] of cases) {
    assert.ok(error instanceof ErrorClass);
    assert.ok(error instanceof AstreusError);
    assert.ok(error instanceof Error);
    assert.equal(error.name, ErrorClass.name);
    assert.equal(error.message, message);
    assert.equal(error.cause, cause);
    assert.ok(isAstreusError(error));
    assert.ok(guard(error));

    for (const [, candidate] of cases) {
      assert.equal(guard(candidate), candidate === error);
    }

    assert.ok(!guard(new AstreusError(message)));
    assert.ok(!guard({ name: error.name, message }));
    assert.ok(!guard(null));
  }
});
