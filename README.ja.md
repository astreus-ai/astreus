[English](README.md) | [简体中文](README.zh-Hans.md) | 日本語

![Astreus AI](assets/intro.webp)

**委任し、記憶し、仕事をやり遂げるエージェント。**

Astreus AI は、サブエージェントへの委任、セッションをまたいだ記憶、グラフワークフローの実行、MCP ツールの呼び出しができる AI エージェントを構築するための、オープンソースの TypeScript フレームワークです。単一の npm パッケージ [`@astreus-ai/astreus`](https://www.npmjs.com/package/@astreus-ai/astreus) として提供されています。

[![npm version](https://img.shields.io/npm/v/@astreus-ai/astreus)](https://www.npmjs.com/package/@astreus-ai/astreus)
[![npm downloads](https://img.shields.io/npm/dm/@astreus-ai/astreus)](https://www.npmjs.com/package/@astreus-ai/astreus)
[![Node.js version](https://img.shields.io/node/v/@astreus-ai/astreus)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/github/license/astreus-ai/astreus)](LICENSE)
[![GitHub Discussions](https://img.shields.io/badge/discussions-GitHub-blue?logo=github)](https://github.com/astreus-ai/astreus/discussions)

[![Astreus AI デモ](assets/astreus-demo.gif)](https://youtu.be/sQF-JJFfNZo)

[YouTube で 4K の完全版デモを見る](https://youtu.be/sQF-JJFfNZo)

## 目次

- [機能](#機能)
- [動作要件](#動作要件)
- [クイックスタート](#クイックスタート)
- [使い方](#使い方)
- [設定](#設定)
- [現在の制限事項](#現在の制限事項)
- [エコシステム](#エコシステム)
- [ドキュメント](#ドキュメント)
- [開発](#開発)
- [コミュニティ](#コミュニティ)
- [セキュリティ](#セキュリティ)
- [コントリビューション](#コントリビューション)
- [ライセンス](#ライセンス)

## 機能

- **[エージェント](https://astreus.pzza.works/ja/docs/framework/agent)**：`Agent.create()` はエージェントの設定をデータベースに保存し、以降の実行では同じ名前のエージェントを返します。エージェントは `ask()` で応答し、`stream: true` と `onChunk` コールバックでストリーミングすることもできます。
- **[サブエージェント](https://astreus.pzza.works/ja/docs/framework/sub-agents)**：コーディネーターが `auto`、`manual`、`sequential` のいずれかの委任方式で専門エージェントに仕事を渡し、並列または順番に実行します。
- **[グラフワークフロー](https://astreus.pzza.works/ja/docs/framework/graph)**：タスクノードとエージェントノードを依存関係グラフとして実行します。異なるエージェントのノードは `maxConcurrency` まで並列に実行され、スケジュール、再試行、ノードごとと全体のタイムアウト、実行ごとのトークン使用量とコストを扱えます。
- **[永続メモリ](https://astreus.pzza.works/ja/docs/framework/memory)**：再起動後も残るエージェントごとのメモリ。テキスト検索と埋め込みによる類似度検索に対応しています。
- **[コンテキスト管理](https://astreus.pzza.works/ja/docs/framework/context)**：長い会話を `summarize`、`selective`、`hybrid` のいずれかの戦略で自動圧縮できます（任意）。
- **[タスク](https://astreus.pzza.works/ja/docs/framework/task)**：添付ファイル（画像、PDF、テキスト、Markdown、コード、JSON）付きのタスクを作成して実行します。
- **[プラグイン](https://astreus.pzza.works/ja/docs/framework/plugin)**：型付きパラメーターを持つ独自のツールを登録すると、モデルが関数呼び出しで利用します。
- **[MCP](https://astreus.pzza.works/ja/docs/framework/mcp)**：Model Context Protocol サーバーにローカルプロセスまたは HTTP で接続し、そのツールをエージェントに公開します。
- **[ナレッジ（RAG）](https://astreus.pzza.works/ja/docs/framework/knowledge)**：ファイルやディレクトリ（PDF を含む）を取り込んでチャンク分割と埋め込みを行い、組み込みツールでエージェントに検索させます。pgvector を備えた PostgreSQL を使用します。
- **[ビジョン](https://astreus.pzza.works/ja/docs/framework/vision)**：画像の分析と説明、画像からのテキスト抽出、プロンプトへの画像添付ができます。
- **[マルチプロバイダー](https://astreus.pzza.works/ja/docs/framework/llm)**：OpenAI、Anthropic（Claude）、Google Gemini、Ollama を 1 つの API で扱えます。プロバイダーはモデル名から選ばれ、OpenAI 互換のゲートウェイは `OPENAI_BASE_URL` で利用できます。
- **ストレージとセキュリティ**：knex による SQLite（デフォルト）または PostgreSQL への永続化、機密データのフィールド単位の暗号化（AES-256-GCM、任意）、型ガード付きの型付きエラークラスを備えています。

## 動作要件

- Node.js 22 以上。
- 少なくとも 1 つのホスト型プロバイダーの API キー、またはローカルの [Ollama](https://ollama.com) サーバー。
- デフォルト構成ではそれ以外は不要です。データはローカルの SQLite ファイルに保存されます。メインデータベースに PostgreSQL を使うこともできます。
- [pgvector](https://github.com/pgvector/pgvector) 拡張を備えた PostgreSQL は、ナレッジ（RAG）機能を使う場合にのみ必要です。

## クイックスタート

[create-astreus-agent](https://github.com/astreus-ai/create-astreus-agent) で、すぐに動かせるエージェントプロジェクトを生成します：

```bash
npx @astreus-ai/create-astreus-agent my-agent
```

`npm create @astreus-ai/astreus-agent@latest my-agent` でも同じスキャフォルダーが実行されます。

既存のプロジェクトにフレームワークを追加することもできます：

```bash
npm install @astreus-ai/astreus
```

## 使い方

Astreus は設定を環境変数から読み込み、`.env` ファイルを自動では読み込みません。シェルで変数をエクスポートするか、Node.js を `--env-file=.env` 付きで起動するか、`dotenv` などのパッケージで読み込んでください。

### 最初のエージェント

```ts
import { Agent } from '@astreus-ai/astreus';

const agent = await Agent.create({
  name: 'Assistant',
  model: 'gpt-4o',
  systemPrompt: 'You are a concise, helpful assistant.',
});

const reply = await agent.ask('What can you help me with?');
console.log(reply);

// データベース接続などのリソースを解放し、プロセスが終了できるようにします。
// 保存されたメモリとコンテキストはデータベースに残ります。メモリを削除するには agent.clearMemories() を使います。
await agent.destroy();
```

`index.mjs` として保存し、`.env` に `OPENAI_API_KEY=...` を書いて `node --env-file=.env index.mjs` で実行します。

### サブエージェント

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

### グラフワークフロー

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

`dependencies` には `addTaskNode()` が返すノード ID を、`dependsOn` にはノード名を指定します。

ノードは、専用のエージェントを指定しない限り、グラフのエージェントで実行されます。異なるエージェントのノードは並列に実行され、同じエージェントを使うノードは会話を共有するため順番に実行されます：

```ts
const reviewer = await Agent.create({ name: 'Reviewer', model: 'claude-sonnet-5-6' });
graph.addTaskNode({ name: 'Review', prompt: 'Check the facts', agent: reviewer, dependsOn: ['Research'] });
```

`schedule`（例：`after:5s` や `daily@07:00`）を指定したノードは、依存先の完了後にその時刻まで待ちます。グラフの `retryAttempts` は、後続のノードをスキップする前に、失敗したノードを再実行します。

### カスタムツールと MCP サーバー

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

// command を指定すると、サーバーがローカルプロセスとして起動します。
await agent.addMCPServers([
  {
    name: 'filesystem',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem', process.cwd()],
  },
  // url を指定すると、リモートサーバーに接続します（Streamable HTTP）。
  { name: 'docs', url: 'https://example.com/mcp', headers: { Authorization: `Bearer ${token}` } },
]);

console.log(await agent.ask("What's the weather in Tokyo?"));
```

より完全で実行可能なプロジェクトは [examples リポジトリ](https://github.com/astreus-ai/examples) にあります。

### モデル

サポートされている任意のモデル ID を `model` に渡すと、フレームワークが適切なプロバイダーに振り分けます。インストールしたバージョンがサポートするモデルを一覧するには：

```ts
import { getSupportedModelsList, getModelsByProvider } from '@astreus-ai/astreus';

console.log(getSupportedModelsList());
console.log(getModelsByProvider('claude')); // 'openai' | 'claude' | 'gemini' | 'ollama'
```

## 設定

すべての設定は環境変数で行います。[`.env.example`](.env.example) にコメント付きで一覧があります。

| 変数 | 用途 |
|------|------|
| `DB_URL` | メインデータベース。デフォルトは `sqlite://./astreus.db` です。PostgreSQL には `postgresql://user:password@host:5432/db` を使います。 |
| `KNOWLEDGE_DB_URL` | pgvector を備えた PostgreSQL データベース。ナレッジ（RAG）を使う場合にのみ必要です。 |
| `OPENAI_API_KEY`、`OPENAI_BASE_URL` | OpenAI。ベース URL を指定すると OpenAI 互換のゲートウェイも使えます。 |
| `ANTHROPIC_API_KEY`、`ANTHROPIC_BASE_URL` | Anthropic（Claude）。 |
| `GEMINI_API_KEY` | Google Gemini。 |
| `OLLAMA_BASE_URL` | Ollama サーバー。例：`http://localhost:11434`。 |
| `OPENAI_VISION_API_KEY`、`OPENAI_EMBEDDING_API_KEY`、`ANTHROPIC_VISION_API_KEY`、`GEMINI_VISION_API_KEY`、`GEMINI_EMBEDDING_API_KEY` | ビジョンと埋め込みの呼び出し用の専用キー（任意）。対応する `*_BASE_URL` 変数は `.env.example` にあります。 |
| `ENCRYPTION_ENABLED`、`ENCRYPTION_MASTER_KEY`、`ENCRYPTION_ALGORITHM` | 機密データのフィールド単位の暗号化。`ENCRYPTION_ENABLED=true` でない限り無効で、有効にする場合はマスターキーが必要です（例：`openssl rand -hex 32` で生成）。アルゴリズムのデフォルトは `aes-256-gcm` です。 |
| `LOG_LEVEL` | `debug`、`info`（デフォルト）、`warn`、`error`、`silent`。 |

## 現在の制限事項

- **スケジュールは `graph.run()` の中で実行されます。** スケジュール付きのノードは、`run()` ごとに 1 回、次の時刻に実行されます。それまでプロセスを動かしておく必要があります。`agent.createTask()` の `schedule` は保存されますが、`executeTask()` はすぐに開始します。
- **エッジの条件は評価されません。** `graph.addEdge(from, to, condition)` は条件をグラフに保存しますが、すべてのエッジは単純な依存関係として扱われます。
- **ナレッジには PostgreSQL が必要です。** ナレッジ（RAG）ストアは pgvector と専用の `KNOWLEDGE_DB_URL` を使い、メインデータベースとは別になっています。

## エコシステム

| プロジェクト | 説明 |
|-------------|------|
| [astreus](https://github.com/astreus-ai/astreus) | フレームワーク本体。[`@astreus-ai/astreus`](https://www.npmjs.com/package/@astreus-ai/astreus) として公開されています。 |
| [astreus-cli](https://github.com/astreus-ai/astreus-cli) | フレームワーク上に構築された対話型のターミナルチャット。[`@astreus-ai/astreus-cli`](https://www.npmjs.com/package/@astreus-ai/astreus-cli) として公開されています。 |
| [create-astreus-agent](https://github.com/astreus-ai/create-astreus-agent) | プロジェクトのスキャフォルダー。[`@astreus-ai/create-astreus-agent`](https://www.npmjs.com/package/@astreus-ai/create-astreus-agent) として公開されています。 |
| [examples](https://github.com/astreus-ai/examples) | 実行可能なサンプルプロジェクト。 |

## ドキュメント

- [ドキュメント](https://astreus.pzza.works/ja/docs)
- [クイックスタート](https://astreus.pzza.works/ja/docs/framework/quickstart)
- [サンプルガイド](https://astreus.pzza.works/ja/docs/examples)

## 開発

Node.js 22 以上が必要です。リポジトリのルートで次のコマンドを実行してください。`npm install` 以外は、`npm publish` の前に毎回 `prepublishOnly` が実行するチェックです：

```bash
npm install            # 依存関係をインストール
npm run format:check   # src/ と tests/ の Prettier チェック（npm run format で修正）
npm run lint           # src/ と tests/ に ESLint を実行
npm run typecheck      # ライブラリとテストを tsc で型チェック
npm test               # node:test でテストスイート（tests/*.test.ts）を実行
npm run build          # tsup で dist/ をビルド
```

`tests/database.test.ts` の PostgreSQL のテストは、使い捨ての PostgreSQL サーバーを専用に起動します。PostgreSQL のバイナリが見つからない場合はスキップとして報告されます。バイナリは一般的な PostgreSQL 17 のインストール先、次に `pg_config --bindir` から探します。別のインストールを使うには、`ASTREUS_TEST_PG_BIN` に `initdb` と `pg_ctl` があるディレクトリを指定してください（例：`ASTREUS_TEST_PG_BIN=/usr/lib/postgresql/17/bin npm test`）。

## コミュニティ

- 質問、アイデア、作ったものの紹介：[GitHub Discussions](https://github.com/astreus-ai/astreus/discussions)
- バグ報告と機能リクエスト：[GitHub Issues](https://github.com/astreus-ai/astreus/issues)

## セキュリティ

セキュリティ上の脆弱性は、公開の Issue や Discussions では報告しないでください。[GitHub の非公開の脆弱性報告](https://github.com/astreus-ai/astreus/security/advisories/new) から非公開で報告してください。

## コントリビューション

コントリビューションを歓迎します。

1. リポジトリをフォークし、`main` からブランチを作成します。
2. 変更を加え、必要に応じてテストを追加します。
3. [開発](#開発) のチェックを実行します。
4. 何をなぜ変更したのかを説明した Pull Request を作成します。

大きな変更の場合は、コードを書く前に方針を合意できるよう、まず [Discussions](https://github.com/astreus-ai/astreus/discussions) でスレッドを立ててください。

## ライセンス

[MIT](LICENSE)
