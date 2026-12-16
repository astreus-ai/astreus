// Child process for tests/agent-lifecycle.test.ts: open the shared database through an agent
// lookup that leaves no agent behind (FIXTURE_CASE picks which). The process must then exit on
// its own, because no agent is left holding the database open.
import { Agent } from '../../src';
import { Vision } from '../../src/vision';

async function main(): Promise<void> {
  switch (process.env.FIXTURE_CASE) {
    case 'failed-create':
      // Fail one module's setup: by then the database is open and the agent row is written.
      Vision.prototype.initialize = async () => {
        throw new Error('vision setup failed');
      };
      try {
        await Agent.create({ name: 'load-exit-fixture', model: 'gpt-4o', vision: true });
        console.log('create succeeded');
      } catch {
        console.log('create failed');
      }
      return;
    case 'missing-agent':
      console.log((await Agent.findByName('no-such-agent')) === null ? 'not found' : 'found');
      return;
    case 'list':
      console.log(`listed ${(await Agent.list()).length}`);
      return;
    default:
      throw new Error(`Unknown FIXTURE_CASE: ${process.env.FIXTURE_CASE}`);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
