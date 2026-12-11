// Child process for tests/agent-lifecycle.test.ts: create an agent, log a warning and destroy
// it. The process must then exit on its own, without an explicit database disconnect.
import { Agent } from '../../src';

async function main(): Promise<void> {
  const agent = await Agent.create({ name: 'shutdown-fixture', model: 'gpt-4o' });
  agent.logger.info('fixture info');
  agent.logger.warn('fixture warning');
  await agent.destroy();
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
