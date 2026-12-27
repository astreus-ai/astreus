English | [简体中文](README.zh-Hans.md) | [日本語](README.ja.md)

![Astreus AI](assets/intro.webp)

**Agents that delegate, remember, and finish the job.**

Astreus AI is an open-source TypeScript framework for building AI agents that delegate to sub-agents, remember across sessions, run graph workflows and call MCP tools. It ships as a single npm package, [`@astreus-ai/astreus`](https://www.npmjs.com/package/@astreus-ai/astreus).

[![npm version](https://img.shields.io/npm/v/@astreus-ai/astreus)](https://www.npmjs.com/package/@astreus-ai/astreus)
[![npm downloads](https://img.shields.io/npm/dm/@astreus-ai/astreus)](https://www.npmjs.com/package/@astreus-ai/astreus)
[![Node.js version](https://img.shields.io/node/v/@astreus-ai/astreus)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/github/license/astreus-ai/astreus)](LICENSE)
[![GitHub Discussions](https://img.shields.io/badge/discussions-GitHub-blue?logo=github)](https://github.com/astreus-ai/astreus/discussions)

[![Astreus AI demo](assets/astreus-demo.gif)](https://youtu.be/sQF-JJFfNZo)

[Watch the full 4K demo on YouTube](https://youtu.be/sQF-JJFfNZo)

## Contents

- [Features](#features)
- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Usage](#usage)
- [Configuration](#configuration)
- [Current limitations](#current-limitations)
- [Ecosystem](#ecosystem)
- [Documentation](#documentation)
- [Development](#development)
- [Community](#community)
- [Security](#security)
- [Contributing](#contributing)
- [License](#license)

## Features

- **[Agents](https://astreus.pzza.works/docs/framework/agent)**: `Agent.create()` stores the agent configuration in the database and returns the same agent by name on later runs. Agents answer with `ask()`, optionally streaming with `stream: true` and an `onChunk` callback.
- **[Sub-agents](https://astreus.pzza.works/docs/framework/sub-agents)**: a coordinator hands work to specialist agents with `auto`, `manual` or `sequential` delegation, running them in parallel or in sequence.
- **[Graph workflows](https://astreus.pzza.works/docs/framework/graph)**: task and agent nodes run as a dependency graph. Nodes of different agents run side by side up to `maxConcurrency`, with schedules, retries, per-node and overall timeouts and token and cost usage per run.
- **[Persistent memory](https://astreus.pzza.works/docs/framework/memory)**: per-agent memory that survives restarts, with text search and embedding-based similarity search.
- **[Context management](https://astreus.pzza.works/docs/framework/context)**: optional automatic compression of long conversations with `summarize`, `selective` or `hybrid` strategies.
- **[Tasks](https://astreus.pzza.works/docs/framework/task)**: create and execute tasks with file attachments (image, PDF, text, Markdown, code, JSON).
- **[Plugins](https://astreus.pzza.works/docs/framework/plugin)**: register your own tools with typed parameters; the model calls them through function calling.
- **[MCP](https://astreus.pzza.works/docs/framework/mcp)**: connect Model Context Protocol servers, as local processes or over HTTP, and expose their tools to the agent.
- **[Knowledge (RAG)](https://astreus.pzza.works/docs/framework/knowledge)**: ingest files or directories (including PDFs), chunk and embed them, and let the agent search them with a built-in tool. Uses PostgreSQL with pgvector.
- **[Vision](https://astreus.pzza.works/docs/framework/vision)**: analyze and describe images, extract text from them, or attach images to a prompt.
- **[Multiple providers](https://astreus.pzza.works/docs/framework/llm)**: OpenAI, Anthropic (Claude), Google Gemini and Ollama behind one API. The provider is picked from the model name, and OpenAI-compatible gateways work through `OPENAI_BASE_URL`.
- **Storage and security**: persistence through knex on SQLite (default) or PostgreSQL, optional field-level encryption of sensitive data (AES-256-GCM), and typed error classes with type guards.

## Requirements

- Node.js 22 or newer.
- An API key for at least one hosted provider, or a local [Ollama](https://ollama.com) server.
- Nothing else for the default setup: data is stored in a local SQLite file. PostgreSQL is optional for the main database.
- PostgreSQL with the [pgvector](https://github.com/pgvector/pgvector) extension only if you use the knowledge (RAG) feature.

## Quick start

Scaffold a ready-to-run agent project with [create-astreus-agent](https://github.com/astreus-ai/create-astreus-agent):

```bash
npx @astreus-ai/create-astreus-agent my-agent
```

`npm create @astreus-ai/astreus-agent@latest my-agent` runs the same scaffolder.

Or add the framework to an existing project:

```bash
npm install @astreus-ai/astreus
```

## Usage

Astreus reads its configuration from environment variables and does not load a `.env` file on its own. Export the variables in your shell, start Node.js with `--env-file=.env`, or load them with a package such as `dotenv`.

### Your first agent

```ts
import { Agent } from '@astreus-ai/astreus';

const agent = await Agent.create({
  name: 'Assistant',
  model: 'gpt-4o',
  systemPrompt: 'You are a concise, helpful assistant.',
});

const reply = await agent.ask('What can you help me with?');
console.log(reply);

// Release database connections and other resources so the process can exit.
// Stored memories and context stay in the database; agent.clearMemories() deletes memories.
await agent.destroy();
```

Save it as `index.mjs`, put `OPENAI_API_KEY=...` in `.env` and run `node --env-file=.env index.mjs`.

### Sub-agents

```ts
import { Agent } from '@astreus-ai/astreus';

const researcher = await Agent.create({
  name: 'Researcher',
  model: 'gpt-4o',
  systemPrompt: 'You research topics and report the key facts.',
});

const writer = await Agent.create({
  name: 'Writer',
  model: 'gpt-4o',
  systemPrompt: 'You turn research notes into clear prose.',
});

const lead = await Agent.create({
  name: 'Lead',
  model: 'gpt-4o',
  subAgents: [researcher, writer],
});

const report = await lead.ask('Research recent trends in renewable energy and write a short summary', {
  useSubAgents: true,
  delegation: 'auto',
  coordination: 'sequential',
});
console.log(report);
```

### Graph workflows

```ts
import { Agent, Graph } from '@astreus-ai/astreus';

const agent = await Agent.create({ name: 'Planner', model: 'gpt-4o' });
const graph = new Graph({ name: 'research-pipeline', maxConcurrency: 2 }, agent);

const research = graph.addTaskNode({ name: 'Research', prompt: 'List three facts about the Moon' });
const summary = graph.addTaskNode({
  name: 'Summary',
  prompt: 'Summarize the facts in one paragraph',
  dependencies: [research],
});

const result = await graph.run();
console.log(result.success, result.results[summary]);
```

`dependencies` takes node IDs returned by `addTaskNode()`; `dependsOn` takes node names instead.

A node runs on the graph's agent unless you give it its own. Nodes of different agents run side by side; nodes that share an agent take turns, because they share its conversation:

```ts
const reviewer = await Agent.create({ name: 'Reviewer', model: 'claude-sonnet-5-6' });
graph.addTaskNode({ name: 'Review', prompt: 'Check the facts', agent: reviewer, dependsOn: ['Research'] });
```

With `schedule` (for example `after:5s` or `daily@07:00`) a node waits for its time once its dependencies are done, and `retryAttempts` on the graph runs a failed node again before the nodes behind it are skipped.

### Custom tools and MCP servers

```ts
import { Agent } from '@astreus-ai/astreus';
import type { PluginDefinition, ToolDefinition } from '@astreus-ai/astreus';

const agent = await Agent.create({ name: 'Helper', model: 'gpt-4o' });

const weatherTool: ToolDefinition = {
  name: 'get_weather',
  description: 'Get the current weather for a city',
  parameters: {
    city: { name: 'city', type: 'string', description: 'City name', required: true },
  },
  handler: async ({ city }) => ({ success: true, data: { city, temperature: 22 } }),
};

const weatherPlugin: PluginDefinition = {
  name: 'weather',
  version: '1.0.0',
  description: 'Weather lookup tools',
  tools: [weatherTool],
};
await agent.registerPlugin(weatherPlugin);

// A command starts a server as a local process.
await agent.addMCPServers([
  {
    name: 'filesystem',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem', process.cwd()],
  },
  // A url connects to a remote server (Streamable HTTP).
  { name: 'docs', url: 'https://example.com/mcp', headers: { Authorization: `Bearer ${token}` } },
]);

console.log(await agent.ask("What's the weather in Tokyo?"));
```

More complete, runnable projects live in the [examples repository](https://github.com/astreus-ai/examples).

### Models

Pass any supported model ID as `model`. The framework routes it to the right provider. To list what the installed version supports:

```ts
import { getSupportedModelsList, getModelsByProvider } from '@astreus-ai/astreus';

console.log(getSupportedModelsList());
console.log(getModelsByProvider('claude')); // 'openai' | 'claude' | 'gemini' | 'ollama'
```

## Configuration

All settings are environment variables. [`.env.example`](.env.example) lists them with comments.

| Variable | Purpose |
|----------|---------|
| `DB_URL` | Main database. Defaults to `sqlite://./astreus.db`; use `postgresql://user:password@host:5432/db` for PostgreSQL. |
| `KNOWLEDGE_DB_URL` | PostgreSQL database with pgvector, required only for knowledge (RAG). |
| `OPENAI_API_KEY`, `OPENAI_BASE_URL` | OpenAI, or an OpenAI-compatible gateway through the base URL. |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_BASE_URL` | Anthropic (Claude). |
| `GEMINI_API_KEY` | Google Gemini. |
| `OLLAMA_BASE_URL` | Ollama server, for example `http://localhost:11434`. |
| `OPENAI_VISION_API_KEY`, `OPENAI_EMBEDDING_API_KEY`, `ANTHROPIC_VISION_API_KEY`, `GEMINI_VISION_API_KEY`, `GEMINI_EMBEDDING_API_KEY` | Optional dedicated keys for vision and embedding calls. The matching `*_BASE_URL` variables are in `.env.example`. |
| `ENCRYPTION_ENABLED`, `ENCRYPTION_MASTER_KEY`, `ENCRYPTION_ALGORITHM` | Field-level encryption of sensitive data. Off unless `ENCRYPTION_ENABLED=true`, which then requires a master key (for example from `openssl rand -hex 32`). The algorithm defaults to `aes-256-gcm`. |
| `LOG_LEVEL` | `debug`, `info` (default), `warn`, `error` or `silent`. |

## Current limitations

- **Schedules run inside `graph.run()`.** A scheduled node runs once per `run()`, at its next time, and the process has to stay alive until then. A `schedule` on `agent.createTask()` is stored, but `executeTask()` starts at once.
- **Edge conditions are not evaluated.** `graph.addEdge(from, to, condition)` stores the condition with the graph, but every edge is treated as a plain dependency.
- **Knowledge needs PostgreSQL.** The knowledge (RAG) store uses pgvector and its own `KNOWLEDGE_DB_URL`, separate from the main database.

## Ecosystem

| Project | Description |
|---------|-------------|
| [astreus](https://github.com/astreus-ai/astreus) | The framework, published as [`@astreus-ai/astreus`](https://www.npmjs.com/package/@astreus-ai/astreus). |
| [astreus-cli](https://github.com/astreus-ai/astreus-cli) | Interactive terminal chat built on the framework, published as [`@astreus-ai/astreus-cli`](https://www.npmjs.com/package/@astreus-ai/astreus-cli). |
| [create-astreus-agent](https://github.com/astreus-ai/create-astreus-agent) | Project scaffolder, published as [`@astreus-ai/create-astreus-agent`](https://www.npmjs.com/package/@astreus-ai/create-astreus-agent). |
| [examples](https://github.com/astreus-ai/examples) | Runnable example projects. |

## Documentation

- [Documentation](https://astreus.pzza.works/docs)
- [Quickstart](https://astreus.pzza.works/docs/framework/quickstart)
- [Examples guide](https://astreus.pzza.works/docs/examples)

## Development

The project needs Node.js 22 or newer. Run these from the repository root; after `npm install`, they are the checks `prepublishOnly` runs before every `npm publish`:

```bash
npm install            # install dependencies
npm run format:check   # Prettier check of src/ and tests/ (npm run format fixes it)
npm run lint           # ESLint on src/ and tests/
npm run typecheck      # tsc for the library and for the tests
npm test               # run the test suite (tests/*.test.ts) with node:test
npm run build          # build dist/ with tsup
```

The PostgreSQL cases in `tests/database.test.ts` start a private, throwaway PostgreSQL server and are reported as skipped when no PostgreSQL binaries are found. They look in the usual PostgreSQL 17 install paths, then in `pg_config --bindir`. To use another install, set `ASTREUS_TEST_PG_BIN` to the directory that holds `initdb` and `pg_ctl`, for example `ASTREUS_TEST_PG_BIN=/usr/lib/postgresql/17/bin npm test`.

## Community

- Questions, ideas and show-and-tell: [GitHub Discussions](https://github.com/astreus-ai/astreus/discussions)
- Bug reports and feature requests: [GitHub Issues](https://github.com/astreus-ai/astreus/issues)

## Security

Please do not report security vulnerabilities in public issues or discussions. Report them privately through [GitHub private vulnerability reporting](https://github.com/astreus-ai/astreus/security/advisories/new).

## Contributing

Contributions are welcome.

1. Fork the repository and create a branch from `main`.
2. Make your change, with tests where it makes sense.
3. Run the checks from [Development](#development).
4. Open a pull request that explains what changed and why.

For larger changes, start a thread in [Discussions](https://github.com/astreus-ai/astreus/discussions) first so the approach can be agreed before you write the code.

## License

[MIT](LICENSE)
