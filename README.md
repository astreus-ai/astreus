English | [简体中文](README.zh-Hans.md) | [日本語](README.ja.md)

![Astreus AI](assets/intro.webp)

**Agents that delegate, remember, and finish the job.**

Build AI agents in TypeScript that delegate to sub-agents, remember across sessions, run graph workflows and call MCP tools. Open source, npm install and go.

[![Astreus AI demo](assets/astreus-demo.gif)](https://youtu.be/sQF-JJFfNZo)

[Watch the full 4K demo on YouTube](https://youtu.be/sQF-JJFfNZo)

[![npm version](https://badge.fury.io/js/@astreus-ai%2Fastreus.svg)](https://badge.fury.io/js/@astreus-ai%2Fastreus)
[![npm downloads](https://img.shields.io/npm/dm/@astreus-ai/astreus.svg)](https://www.npmjs.com/package/@astreus-ai/astreus)
[![Node.js Version](https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen)](https://nodejs.org/)
[![code style: prettier](https://img.shields.io/badge/code_style-prettier-ff69b4.svg)](https://github.com/prettier/prettier)
[![TypeScript](https://img.shields.io/badge/TypeScript-007ACC?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

## Quick Start

Scaffold a ready-to-run agent project:

```bash
npx @astreus-ai/create-astreus-agent my-agent
```

`npm create @astreus-ai/astreus-agent@latest my-agent` runs the same scaffolder.

## Why Astreus AI

- **[Sub-agents](https://astreus.org/docs/framework/sub-agents)**: a coordinator hands work to specialist agents with auto, manual or sequential delegation.
- **[Graph workflows](https://astreus.org/docs/framework/graph)**: tasks run as a dependency graph, and independent nodes can run in parallel.
- **[Persistent memory](https://astreus.org/docs/framework/memory)**: agents remember across sessions, stored in SQLite or PostgreSQL.
- **[MCP](https://astreus.org/docs/framework/mcp)**: connect Model Context Protocol servers and their tools become available to the agent.
- **[Multi-provider](https://astreus.org/docs/framework/llm)**: OpenAI, Claude, Gemini and Ollama behind one API, so switching models does not change your code.

## Requirements

Node.js 22+. Memory runs on SQLite or PostgreSQL; knowledge (RAG) needs PostgreSQL with pgvector.

## Installation

```bash
npm install @astreus-ai/astreus
```

## Basic Usage

```javascript
import { Agent } from '@astreus-ai/astreus';

const agent = await Agent.create({
  name: 'Assistant',
  model: 'gpt-4o',
  memory: true
});

const response = await agent.ask('How can you help me?');
```

## Core Features

- **Sub-Agents**: Intelligent task delegation with specialized agent coordination, hierarchical workflows, and LLM-powered assignment
- **Advanced Memory System**: Per-agent persistent memory with automatic context integration and vector search capabilities
- **Task Orchestration**: Structured task execution with status tracking, dependency management, and streaming support
- **Graph Workflows**: Complex workflow orchestration with conditional execution, parallel processing, and sub-agent integration
- **MCP Integration**: Model Context Protocol support for seamless external tool and service connections
- **Plugin System**: Extensible tool integration with JSON schema validation and automatic LLM function calling
- **Vision Processing**: Built-in image analysis and document processing capabilities for multimodal interactions
- **Knowledge Base**: RAG integration with document chunking, vector embeddings, and similarity search
- **Multi-LLM Integration**: Unified interface for OpenAI, Claude, Gemini, and Ollama with automatic model routing

## Examples

Runnable projects live in the [examples repository](https://github.com/astreus-ai/examples).

### Beginner

| Example | Description |
|---------|-------------|
| [your-first-agent](https://github.com/astreus-ai/examples/tree/main/your-first-agent) | Create your first AI agent |
| [agent-with-memory](https://github.com/astreus-ai/examples/tree/main/agent-with-memory) | Add persistent memory to agents |
| [agent-with-knowledge](https://github.com/astreus-ai/examples/tree/main/agent-with-knowledge) | Integrate knowledge bases |
| [agent-with-vision](https://github.com/astreus-ai/examples/tree/main/agent-with-vision) | Enable vision capabilities |

### Intermediate

| Example | Description |
|---------|-------------|
| [basic-graphs](https://github.com/astreus-ai/examples/tree/main/basic-graphs) | Build basic workflow graphs |
| [sub-agents-basic](https://github.com/astreus-ai/examples/tree/main/sub-agents-basic) | Work with sub-agents |
| [task-attachments](https://github.com/astreus-ai/examples/tree/main/task-attachments) | Handle task attachments |
| [custom-plugins](https://github.com/astreus-ai/examples/tree/main/custom-plugins) | Create custom plugins |
| [agent-persistence](https://github.com/astreus-ai/examples/tree/main/agent-persistence) | Persist agent state |

### Advanced

| Example | Description |
|---------|-------------|
| [complex-workflows](https://github.com/astreus-ai/examples/tree/main/complex-workflows) | Build complex multi-step workflows |
| [graph-sub-agents](https://github.com/astreus-ai/examples/tree/main/graph-sub-agents) | Combine graphs with sub-agents |
| [sub-agents-advanced](https://github.com/astreus-ai/examples/tree/main/sub-agents-advanced) | Advanced sub-agent patterns |
| [scheduled-workflows](https://github.com/astreus-ai/examples/tree/main/scheduled-workflows) | Schedule and automate workflows |
| [context-compression](https://github.com/astreus-ai/examples/tree/main/context-compression) | Optimize context usage |
| [mcp-integration](https://github.com/astreus-ai/examples/tree/main/mcp-integration) | Model Context Protocol integration |

## 📖 Documentation

For detailed documentation and advanced features, visit:
- [Official Documentation](https://astreus.org/docs)
- [Examples](https://astreus.org/docs/examples)

## 🤝 Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add some amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

### Before you open a PR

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

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 📬 Contact

Astreus AI Team - [https://astreus.org](https://astreus.org)

Project Link: [https://github.com/astreus-ai/astreus](https://github.com/astreus-ai/astreus)
