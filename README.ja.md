[English](README.md) | [简体中文](README.zh-Hans.md) | 日本語

![Astreus AI](assets/intro.webp)

**委任し、記憶し、仕事をやり遂げるエージェント。**

TypeScript で AI エージェントを構築できます。サブエージェントへの委任、セッションをまたいだ記憶、グラフワークフローの実行、MCP ツールの呼び出しに対応。オープンソースで、npm install するだけで始められます。

[![Astreus AI デモ](assets/astreus-demo.gif)](https://youtu.be/sQF-JJFfNZo)

[YouTube で 4K の完全版デモを見る](https://youtu.be/sQF-JJFfNZo)

[![npm version](https://badge.fury.io/js/@astreus-ai%2Fastreus.svg)](https://badge.fury.io/js/@astreus-ai%2Fastreus)
[![npm downloads](https://img.shields.io/npm/dm/@astreus-ai/astreus.svg)](https://www.npmjs.com/package/@astreus-ai/astreus)
[![Node.js Version](https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen)](https://nodejs.org/)
[![code style: prettier](https://img.shields.io/badge/code_style-prettier-ff69b4.svg)](https://github.com/prettier/prettier)
[![TypeScript](https://img.shields.io/badge/TypeScript-007ACC?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

## クイックスタート

すぐに動かせるエージェントプロジェクトを生成します：

```bash
npx @astreus-ai/create-astreus-agent my-agent
```

`npm create @astreus-ai/astreus-agent@latest my-agent` でも同じスキャフォルダーが実行されます。

## Astreus AI を選ぶ理由

- **[サブエージェント](https://astreus.org/ja/docs/framework/sub-agents)**：コーディネーターが専門エージェントに仕事を渡します。委任方式は auto、manual、sequential の 3 種類です。
- **[グラフワークフロー](https://astreus.org/ja/docs/framework/graph)**：タスクは依存関係グラフとして実行され、互いに独立したノードは並列に実行できます。
- **[永続メモリ](https://astreus.org/ja/docs/framework/memory)**：エージェントはセッションをまたいで記憶を保持し、SQLite または PostgreSQL に保存します。
- **[MCP](https://astreus.org/ja/docs/framework/mcp)**：Model Context Protocol サーバーを接続すると、そのツールをエージェントが使えるようになります。
- **[マルチプロバイダー](https://astreus.org/ja/docs/framework/llm)**：OpenAI、Claude、Gemini、Ollama を 1 つの API で扱えるため、モデルを切り替えてもコードは変わりません。

## 動作要件

Node.js 22 以上。メモリは SQLite または PostgreSQL で動作します。ナレッジ（RAG）には pgvector を備えた PostgreSQL が必要です。

## インストール

```bash
npm install @astreus-ai/astreus
```

## 基本的な使い方

```javascript
import { Agent } from '@astreus-ai/astreus';

const agent = await Agent.create({
  name: 'Assistant',
  model: 'gpt-4o',
  memory: true
});

const response = await agent.ask('How can you help me?');
```

## 主な機能

- **サブエージェント**：専門エージェントの連携、階層型ワークフロー、LLM による割り当てを備えたインテリジェントなタスク委任
- **高度なメモリシステム**：エージェントごとの永続メモリ。コンテキストへの自動統合とベクトル検索に対応
- **タスクオーケストレーション**：ステータス追跡、依存関係管理、ストリーミングに対応した構造化タスク実行
- **グラフワークフロー**：条件付き実行、並列処理、サブエージェント統合による複雑なワークフローのオーケストレーション
- **MCP 統合**：Model Context Protocol に対応し、外部のツールやサービスとシームレスに接続
- **プラグインシステム**：JSON スキーマ検証と LLM の自動関数呼び出しを備えた拡張可能なツール統合
- **ビジョン処理**：マルチモーダルなやり取りのための画像分析とドキュメント処理を内蔵
- **ナレッジベース**：ドキュメントのチャンク分割、ベクトル埋め込み、類似度検索による RAG 統合
- **マルチ LLM 統合**：OpenAI、Claude、Gemini、Ollama を統一インターフェースで扱い、モデルを自動ルーティング

## サンプル

実行可能なプロジェクトは [examples リポジトリ](https://github.com/astreus-ai/examples) にあります。

### 初級

| サンプル | 説明 |
|---------|-------------|
| [your-first-agent](https://github.com/astreus-ai/examples/tree/main/your-first-agent) | 最初の AI エージェントを作成する |
| [agent-with-memory](https://github.com/astreus-ai/examples/tree/main/agent-with-memory) | エージェントに永続メモリを追加する |
| [agent-with-knowledge](https://github.com/astreus-ai/examples/tree/main/agent-with-knowledge) | ナレッジベースを統合する |
| [agent-with-vision](https://github.com/astreus-ai/examples/tree/main/agent-with-vision) | ビジョン機能を有効にする |

### 中級

| サンプル | 説明 |
|---------|-------------|
| [basic-graphs](https://github.com/astreus-ai/examples/tree/main/basic-graphs) | 基本的なワークフローグラフを構築する |
| [sub-agents-basic](https://github.com/astreus-ai/examples/tree/main/sub-agents-basic) | サブエージェントを使う |
| [task-attachments](https://github.com/astreus-ai/examples/tree/main/task-attachments) | タスクの添付ファイルを扱う |
| [custom-plugins](https://github.com/astreus-ai/examples/tree/main/custom-plugins) | カスタムプラグインを作成する |
| [agent-persistence](https://github.com/astreus-ai/examples/tree/main/agent-persistence) | エージェントの状態を永続化する |

### 上級

| サンプル | 説明 |
|---------|-------------|
| [complex-workflows](https://github.com/astreus-ai/examples/tree/main/complex-workflows) | 複雑なマルチステップワークフローを構築する |
| [graph-sub-agents](https://github.com/astreus-ai/examples/tree/main/graph-sub-agents) | グラフとサブエージェントを組み合わせる |
| [sub-agents-advanced](https://github.com/astreus-ai/examples/tree/main/sub-agents-advanced) | サブエージェントの高度なパターン |
| [scheduled-workflows](https://github.com/astreus-ai/examples/tree/main/scheduled-workflows) | ワークフローをスケジュールして自動化する |
| [context-compression](https://github.com/astreus-ai/examples/tree/main/context-compression) | コンテキストの使用量を最適化する |
| [mcp-integration](https://github.com/astreus-ai/examples/tree/main/mcp-integration) | Model Context Protocol の統合 |

## 📖 ドキュメント

詳しいドキュメントと高度な機能については、こちらをご覧ください：
- [公式ドキュメント](https://astreus.org/ja/docs)
- [サンプル](https://astreus.org/ja/docs/examples)

## 🤝 コントリビューション

コントリビューションを歓迎します！お気軽に Pull Request を送ってください。

1. リポジトリをフォークする
2. フィーチャーブランチを作成する（`git checkout -b feature/amazing-feature`）
3. 変更をコミットする（`git commit -m 'Add some amazing feature'`）
4. ブランチにプッシュする（`git push origin feature/amazing-feature`）
5. Pull Request を作成する

### Pull Request を作成する前に

Node.js 22 以上が必要です。リポジトリのルートで次のコマンドを実行してください。`npm install` 以外は、`npm publish` の前に `prepublishOnly` が実行するチェックです。

```bash
npm install            # 依存関係をインストール
npm run format:check   # src/ と tests/ の Prettier チェック（npm run format で修正）
npm run lint           # src/ と tests/ に ESLint を実行
npm run typecheck      # ライブラリとテストを tsc で型チェック
npm test               # node:test でテストスイート（tests/*.test.ts）を実行
npm run build          # tsup で dist/ をビルド
```

`tests/database.test.ts` の PostgreSQL のテストは、使い捨ての PostgreSQL サーバーを専用に起動します。PostgreSQL のバイナリが見つからない場合はスキップとして報告されます。バイナリは一般的な PostgreSQL 17 のインストール先、次に `pg_config --bindir` から探します。別のインストールを使うには、`ASTREUS_TEST_PG_BIN` に `initdb` と `pg_ctl` があるディレクトリを指定してください（例: `ASTREUS_TEST_PG_BIN=/usr/lib/postgresql/17/bin npm test`）。

## 📄 ライセンス

このプロジェクトは MIT ライセンスのもとで公開されています。詳しくは [LICENSE](LICENSE) ファイルをご覧ください。

## 📬 お問い合わせ

Astreus AI チーム - [https://astreus.org](https://astreus.org)

プロジェクトリンク：[https://github.com/astreus-ai/astreus](https://github.com/astreus-ai/astreus)
