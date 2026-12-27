[English](README.md) | 简体中文 | [日本語](README.ja.md)

![Astreus AI](assets/intro.webp)

**能委派、会记忆、把事情做完的智能体。**

Astreus AI 是一个开源的 TypeScript 框架，用于构建能委派给子智能体、跨会话记忆、运行图工作流并调用 MCP 工具的 AI 智能体。它以单个 npm 包 [`@astreus-ai/astreus`](https://www.npmjs.com/package/@astreus-ai/astreus) 的形式发布。

[![npm version](https://img.shields.io/npm/v/@astreus-ai/astreus)](https://www.npmjs.com/package/@astreus-ai/astreus)
[![npm downloads](https://img.shields.io/npm/dm/@astreus-ai/astreus)](https://www.npmjs.com/package/@astreus-ai/astreus)
[![Node.js version](https://img.shields.io/node/v/@astreus-ai/astreus)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/github/license/astreus-ai/astreus)](LICENSE)
[![GitHub Discussions](https://img.shields.io/badge/discussions-GitHub-blue?logo=github)](https://github.com/astreus-ai/astreus/discussions)

[![Astreus AI 演示](assets/astreus-demo.gif)](https://youtu.be/sQF-JJFfNZo)

[在 YouTube 上观看完整的 4K 演示](https://youtu.be/sQF-JJFfNZo)

## 目录

- [功能](#功能)
- [环境要求](#环境要求)
- [快速开始](#快速开始)
- [用法](#用法)
- [配置](#配置)
- [当前限制](#当前限制)
- [生态](#生态)
- [文档](#文档)
- [开发](#开发)
- [社区](#社区)
- [安全](#安全)
- [参与贡献](#参与贡献)
- [许可证](#许可证)

## 功能

- **[智能体](https://astreus.pzza.works/zh-Hans/docs/framework/agent)**：`Agent.create()` 会把智能体配置存入数据库，之后再次运行时按名称返回同一个智能体。智能体通过 `ask()` 作答，也可以用 `stream: true` 和 `onChunk` 回调进行流式输出。
- **[子智能体](https://astreus.pzza.works/zh-Hans/docs/framework/sub-agents)**：协调者以 `auto`、`manual` 或 `sequential` 委派方式把工作交给专职智能体，并行或依次运行它们。
- **[图工作流](https://astreus.pzza.works/zh-Hans/docs/framework/graph)**：任务节点和智能体节点以依赖图的形式运行。不同智能体的节点最多可按 `maxConcurrency` 并行执行，支持调度、重试、单节点超时和整体超时，并统计每次运行的 token 用量和成本。
- **[持久记忆](https://astreus.pzza.works/zh-Hans/docs/framework/memory)**：每个智能体都有重启后依然保留的记忆，支持文本搜索和基于嵌入的相似度搜索。
- **[上下文管理](https://astreus.pzza.works/zh-Hans/docs/framework/context)**：可选的长对话自动压缩，支持 `summarize`、`selective` 和 `hybrid` 策略。
- **[任务](https://astreus.pzza.works/zh-Hans/docs/framework/task)**：创建并执行带附件（图片、PDF、文本、Markdown、代码、JSON）的任务。
- **[插件](https://astreus.pzza.works/zh-Hans/docs/framework/plugin)**：注册带类型参数的自定义工具，模型通过函数调用来使用它们。
- **[MCP](https://astreus.pzza.works/zh-Hans/docs/framework/mcp)**：以本地进程或通过 HTTP 连接 Model Context Protocol 服务器，并把其工具提供给智能体。
- **[知识库（RAG）](https://astreus.pzza.works/zh-Hans/docs/framework/knowledge)**：导入文件或目录（包括 PDF），进行分块和嵌入，让智能体通过内置工具检索。使用带 pgvector 的 PostgreSQL。
- **[视觉](https://astreus.pzza.works/zh-Hans/docs/framework/vision)**：分析和描述图片、从图片中提取文字，或在提示词中附加图片。
- **[多模型提供商](https://astreus.pzza.works/zh-Hans/docs/framework/llm)**：OpenAI、Anthropic（Claude）、Google Gemini 和 Ollama 共用一套 API。提供商根据模型名称自动选择，OpenAI 兼容网关可通过 `OPENAI_BASE_URL` 使用。
- **存储与安全**：通过 knex 持久化到 SQLite（默认）或 PostgreSQL，可选的敏感数据字段级加密（AES-256-GCM），以及带类型守卫的类型化错误类。

## 环境要求

- Node.js 22 或更高版本。
- 至少一个托管提供商的 API 密钥，或本地的 [Ollama](https://ollama.com) 服务器。
- 默认配置无需其他任何东西：数据存储在本地 SQLite 文件中。主数据库也可以选用 PostgreSQL。
- 只有使用知识库（RAG）功能时，才需要带 [pgvector](https://github.com/pgvector/pgvector) 扩展的 PostgreSQL。

## 快速开始

用 [create-astreus-agent](https://github.com/astreus-ai/create-astreus-agent) 生成一个可直接运行的智能体项目：

```bash
npx @astreus-ai/create-astreus-agent my-agent
```

`npm create @astreus-ai/astreus-agent@latest my-agent` 会运行同一个脚手架。

也可以把框架添加到现有项目中：

```bash
npm install @astreus-ai/astreus
```

## 用法

Astreus 从环境变量读取配置，不会自行加载 `.env` 文件。请在 shell 中导出变量、用 `--env-file=.env` 启动 Node.js，或使用 `dotenv` 等包加载它们。

### 第一个智能体

```ts
import { Agent } from '@astreus-ai/astreus';

const agent = await Agent.create({
  name: 'Assistant',
  model: 'gpt-4o',
  systemPrompt: 'You are a concise, helpful assistant.',
});

const reply = await agent.ask('What can you help me with?');
console.log(reply);

// 释放数据库连接等资源，让进程可以退出。
// 已保存的记忆和上下文会保留在数据库中；agent.clearMemories() 用于删除记忆。
await agent.destroy();
```

将其保存为 `index.mjs`，在 `.env` 中写入 `OPENAI_API_KEY=...`，然后运行 `node --env-file=.env index.mjs`。

### 子智能体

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

### 图工作流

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

`dependencies` 接收 `addTaskNode()` 返回的节点 ID；`dependsOn` 则接收节点名称。

除非为节点指定单独的智能体，否则节点使用图的智能体运行。不同智能体的节点并行执行；使用同一智能体的节点共享其对话，因此依次执行：

```ts
const reviewer = await Agent.create({ name: 'Reviewer', model: 'claude-sonnet-5-6' });
graph.addTaskNode({ name: 'Review', prompt: 'Check the facts', agent: reviewer, dependsOn: ['Research'] });
```

设置了 `schedule`（例如 `after:5s` 或 `daily@07:00`）的节点会在依赖完成后等到该时间点；图的 `retryAttempts` 会先重新运行失败的节点，然后才跳过其后的节点。

### 自定义工具与 MCP 服务器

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

// 指定 command 时，服务器以本地进程启动。
await agent.addMCPServers([
  {
    name: 'filesystem',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem', process.cwd()],
  },
  // 指定 url 时，连接远程服务器（Streamable HTTP）。
  { name: 'docs', url: 'https://example.com/mcp', headers: { Authorization: `Bearer ${token}` } },
]);

console.log(await agent.ask("What's the weather in Tokyo?"));
```

更完整、可运行的项目见 [examples 仓库](https://github.com/astreus-ai/examples)。

### 模型

把任意受支持的模型 ID 传给 `model`，框架会将其路由到对应的提供商。列出当前安装版本支持的模型：

```ts
import { getSupportedModelsList, getModelsByProvider } from '@astreus-ai/astreus';

console.log(getSupportedModelsList());
console.log(getModelsByProvider('claude')); // 'openai' | 'claude' | 'gemini' | 'ollama'
```

## 配置

所有设置都通过环境变量完成。[`.env.example`](.env.example) 列出了这些变量并附有注释。

| 变量 | 用途 |
|------|------|
| `DB_URL` | 主数据库。默认为 `sqlite://./astreus.db`；使用 PostgreSQL 时设为 `postgresql://user:password@host:5432/db`。 |
| `KNOWLEDGE_DB_URL` | 带 pgvector 的 PostgreSQL 数据库，仅知识库（RAG）需要。 |
| `OPENAI_API_KEY`、`OPENAI_BASE_URL` | OpenAI，或通过基础 URL 使用 OpenAI 兼容网关。 |
| `ANTHROPIC_API_KEY`、`ANTHROPIC_BASE_URL` | Anthropic（Claude）。 |
| `GEMINI_API_KEY` | Google Gemini。 |
| `OLLAMA_BASE_URL` | Ollama 服务器，例如 `http://localhost:11434`。 |
| `OPENAI_VISION_API_KEY`、`OPENAI_EMBEDDING_API_KEY`、`ANTHROPIC_VISION_API_KEY`、`GEMINI_VISION_API_KEY`、`GEMINI_EMBEDDING_API_KEY` | 视觉和嵌入调用的可选专用密钥。对应的 `*_BASE_URL` 变量见 `.env.example`。 |
| `ENCRYPTION_ENABLED`、`ENCRYPTION_MASTER_KEY`、`ENCRYPTION_ALGORITHM` | 敏感数据的字段级加密。除非设置 `ENCRYPTION_ENABLED=true`，否则不启用；启用后需要主密钥（例如用 `openssl rand -hex 32` 生成）。算法默认为 `aes-256-gcm`。 |
| `LOG_LEVEL` | `debug`、`info`（默认）、`warn`、`error` 或 `silent`。 |

## 当前限制

- **调度在 `graph.run()` 内执行。** 带调度的节点在每次 `run()` 中于下一个时间点运行一次，在此之前进程必须保持运行。`agent.createTask()` 上的 `schedule` 会被保存，但 `executeTask()` 会立即开始。
- **不会评估边条件。** `graph.addEdge(from, to, condition)` 会把条件随图一起保存，但每条边都被当作普通依赖处理。
- **知识库需要 PostgreSQL。** 知识库（RAG）存储使用 pgvector 和独立的 `KNOWLEDGE_DB_URL`，与主数据库分开。

## 生态

| 项目 | 说明 |
|------|------|
| [astreus](https://github.com/astreus-ai/astreus) | 框架本身，以 [`@astreus-ai/astreus`](https://www.npmjs.com/package/@astreus-ai/astreus) 发布。 |
| [astreus-cli](https://github.com/astreus-ai/astreus-cli) | 基于框架构建的交互式终端聊天，以 [`@astreus-ai/astreus-cli`](https://www.npmjs.com/package/@astreus-ai/astreus-cli) 发布。 |
| [create-astreus-agent](https://github.com/astreus-ai/create-astreus-agent) | 项目脚手架，以 [`@astreus-ai/create-astreus-agent`](https://www.npmjs.com/package/@astreus-ai/create-astreus-agent) 发布。 |
| [examples](https://github.com/astreus-ai/examples) | 可运行的示例项目。 |

## 文档

- [文档](https://astreus.pzza.works/zh-Hans/docs)
- [快速入门](https://astreus.pzza.works/zh-Hans/docs/framework/quickstart)
- [示例指南](https://astreus.pzza.works/zh-Hans/docs/examples)

## 开发

项目需要 Node.js 22 或更高版本。请在仓库根目录运行以下命令；除 `npm install` 外，它们就是每次 `npm publish` 前 `prepublishOnly` 运行的检查：

```bash
npm install            # 安装依赖
npm run format:check   # 对 src/ 和 tests/ 进行 Prettier 检查（npm run format 可修复）
npm run lint           # 对 src/ 和 tests/ 运行 ESLint
npm run typecheck      # 用 tsc 对库和测试进行类型检查
npm test               # 用 node:test 运行测试套件（tests/*.test.ts）
npm run build          # 用 tsup 构建 dist/
```

`tests/database.test.ts` 中的 PostgreSQL 用例会启动一个专用的临时 PostgreSQL 服务器；找不到 PostgreSQL 可执行文件时，这些用例会报告为跳过。它们会先在常见的 PostgreSQL 17 安装路径中查找，再查找 `pg_config --bindir`。如需使用其他安装，请将 `ASTREUS_TEST_PG_BIN` 设为包含 `initdb` 和 `pg_ctl` 的目录，例如 `ASTREUS_TEST_PG_BIN=/usr/lib/postgresql/17/bin npm test`。

## 社区

- 提问、想法和作品分享：[GitHub Discussions](https://github.com/astreus-ai/astreus/discussions)
- 缺陷报告和功能请求：[GitHub Issues](https://github.com/astreus-ai/astreus/issues)

## 安全

请不要在公开的 Issue 或 Discussions 中报告安全漏洞。请通过 [GitHub 私密漏洞报告](https://github.com/astreus-ai/astreus/security/advisories/new) 私下报告。

## 参与贡献

欢迎贡献。

1. Fork 本仓库，并从 `main` 创建分支。
2. 进行修改，并在合适的地方补充测试。
3. 运行 [开发](#开发) 中的检查。
4. 提交 Pull Request，说明改了什么以及为什么。

对于较大的改动，请先在 [Discussions](https://github.com/astreus-ai/astreus/discussions) 中发起讨论，在写代码之前就方案达成一致。

## 许可证

[MIT](LICENSE)
