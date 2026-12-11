[English](README.md) | 简体中文 | [日本語](README.ja.md)

![Astreus AI](assets/intro.webp)

**能委派、会记忆、把事情做完的智能体。**

用 TypeScript 构建 AI 智能体：委派给子智能体、跨会话记忆、运行图工作流并调用 MCP 工具。开源，npm install 即可上手。

[![Astreus AI 演示](assets/astreus-demo.gif)](https://youtu.be/sQF-JJFfNZo)

[在 YouTube 上观看完整的 4K 演示](https://youtu.be/sQF-JJFfNZo)

[![npm version](https://badge.fury.io/js/@astreus-ai%2Fastreus.svg)](https://badge.fury.io/js/@astreus-ai%2Fastreus)
[![npm downloads](https://img.shields.io/npm/dm/@astreus-ai/astreus.svg)](https://www.npmjs.com/package/@astreus-ai/astreus)
[![Node.js Version](https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen)](https://nodejs.org/)
[![code style: prettier](https://img.shields.io/badge/code_style-prettier-ff69b4.svg)](https://github.com/prettier/prettier)
[![TypeScript](https://img.shields.io/badge/TypeScript-007ACC?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

## 快速开始

生成一个可直接运行的智能体项目：

```bash
npx @astreus-ai/create-astreus-agent my-agent
```

`npm create @astreus-ai/astreus-agent@latest my-agent` 会运行同一个脚手架。

## 为什么选择 Astreus AI

- **[子智能体](https://astreus.org/zh-Hans/docs/framework/sub-agents)**：协调者把工作交给专职智能体，支持 auto、manual 和 sequential 三种委派方式。
- **[图工作流](https://astreus.org/zh-Hans/docs/framework/graph)**：任务以依赖图的形式运行，相互独立的节点可以并行执行。
- **[持久记忆](https://astreus.org/zh-Hans/docs/framework/memory)**：智能体跨会话保留记忆，存储在 SQLite 或 PostgreSQL 中。
- **[MCP](https://astreus.org/zh-Hans/docs/framework/mcp)**：连接 Model Context Protocol 服务器，其工具即可供智能体使用。
- **[多模型提供商](https://astreus.org/zh-Hans/docs/framework/llm)**：OpenAI、Claude、Gemini 和 Ollama 共用一套 API，切换模型无需改动代码。

## 环境要求

Node.js 22+。记忆可运行在 SQLite 或 PostgreSQL 上；知识库（RAG）需要带有 pgvector 的 PostgreSQL。

## 安装

```bash
npm install @astreus-ai/astreus
```

## 基本用法

```javascript
import { Agent } from '@astreus-ai/astreus';

const agent = await Agent.create({
  name: 'Assistant',
  model: 'gpt-4o',
  memory: true
});

const response = await agent.ask('How can you help me?');
```

## 核心功能

- **子智能体**：智能任务委派，支持专职智能体协作、分层工作流以及由 LLM 驱动的任务分配
- **高级记忆系统**：每个智能体独立的持久记忆，自动整合上下文，并支持向量搜索
- **任务编排**：结构化的任务执行，支持状态跟踪、依赖管理和流式输出
- **图工作流**：复杂的工作流编排，支持条件执行、并行处理和子智能体集成
- **MCP 集成**：支持 Model Context Protocol，无缝连接外部工具和服务
- **插件系统**：可扩展的工具集成，支持 JSON Schema 校验和自动 LLM 函数调用
- **视觉处理**：内置图像分析和文档处理能力，支持多模态交互
- **知识库**：RAG 集成，支持文档分块、向量嵌入和相似度搜索
- **多 LLM 集成**：为 OpenAI、Claude、Gemini 和 Ollama 提供统一接口，并自动路由模型

## 示例

可运行的项目位于 [examples 仓库](https://github.com/astreus-ai/examples)。

### 入门

| 示例 | 说明 |
|---------|-------------|
| [your-first-agent](https://github.com/astreus-ai/examples/tree/main/your-first-agent) | 创建你的第一个 AI 智能体 |
| [agent-with-memory](https://github.com/astreus-ai/examples/tree/main/agent-with-memory) | 为智能体添加持久记忆 |
| [agent-with-knowledge](https://github.com/astreus-ai/examples/tree/main/agent-with-knowledge) | 集成知识库 |
| [agent-with-vision](https://github.com/astreus-ai/examples/tree/main/agent-with-vision) | 启用视觉能力 |

### 进阶

| 示例 | 说明 |
|---------|-------------|
| [basic-graphs](https://github.com/astreus-ai/examples/tree/main/basic-graphs) | 构建基础工作流图 |
| [sub-agents-basic](https://github.com/astreus-ai/examples/tree/main/sub-agents-basic) | 使用子智能体 |
| [task-attachments](https://github.com/astreus-ai/examples/tree/main/task-attachments) | 处理任务附件 |
| [custom-plugins](https://github.com/astreus-ai/examples/tree/main/custom-plugins) | 创建自定义插件 |
| [agent-persistence](https://github.com/astreus-ai/examples/tree/main/agent-persistence) | 持久化智能体状态 |

### 高级

| 示例 | 说明 |
|---------|-------------|
| [complex-workflows](https://github.com/astreus-ai/examples/tree/main/complex-workflows) | 构建复杂的多步骤工作流 |
| [graph-sub-agents](https://github.com/astreus-ai/examples/tree/main/graph-sub-agents) | 将图与子智能体结合 |
| [sub-agents-advanced](https://github.com/astreus-ai/examples/tree/main/sub-agents-advanced) | 子智能体高级模式 |
| [scheduled-workflows](https://github.com/astreus-ai/examples/tree/main/scheduled-workflows) | 定时调度并自动化工作流 |
| [context-compression](https://github.com/astreus-ai/examples/tree/main/context-compression) | 优化上下文用量 |
| [mcp-integration](https://github.com/astreus-ai/examples/tree/main/mcp-integration) | Model Context Protocol 集成 |

## 📖 文档

详细文档和高级功能请访问：
- [官方文档](https://astreus.org/zh-Hans/docs)
- [示例](https://astreus.org/zh-Hans/docs/examples)

## 🤝 参与贡献

欢迎贡献！欢迎随时提交 Pull Request。

1. Fork 本仓库
2. 创建功能分支（`git checkout -b feature/amazing-feature`）
3. 提交更改（`git commit -m 'Add some amazing feature'`）
4. 推送到分支（`git push origin feature/amazing-feature`）
5. 发起 Pull Request

### 提交 Pull Request 之前

需要 Node.js 22 或更高版本。请在仓库根目录运行以下命令；除 `npm install` 外，它们就是每次 `npm publish` 前 `prepublishOnly` 运行的检查：

```bash
npm install            # 安装依赖
npm run format:check   # 对 src/ 和 tests/ 进行 Prettier 检查（npm run format 可自动修复）
npm run lint           # 对 src/ 和 tests/ 运行 ESLint
npm run typecheck      # 用 tsc 检查库和测试的类型
npm test               # 用 node:test 运行测试套件（tests/*.test.ts）
npm run build          # 用 tsup 构建 dist/
```

`tests/database.test.ts` 中的 PostgreSQL 用例会启动一个专用的临时 PostgreSQL 服务器；找不到 PostgreSQL 二进制文件时，这些用例会报告为已跳过。它们先在常见的 PostgreSQL 17 安装路径中查找，再查找 `pg_config --bindir`。要使用其他安装，请将 `ASTREUS_TEST_PG_BIN` 设为包含 `initdb` 和 `pg_ctl` 的目录，例如 `ASTREUS_TEST_PG_BIN=/usr/lib/postgresql/17/bin npm test`。

## 📄 许可证

本项目采用 MIT 许可证，详情见 [LICENSE](LICENSE) 文件。

## 📬 联系方式

Astreus AI 团队 - [https://astreus.org](https://astreus.org)

项目地址：[https://github.com/astreus-ai/astreus](https://github.com/astreus-ai/astreus)
