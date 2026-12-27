import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, test, type TestContext } from 'node:test';
import { Pool } from 'pg';
import type { IAgent } from '../src/agent/types';
import { Knowledge, knowledgeSearchTool } from '../src/knowledge';
import { KnowledgeDatabase } from '../src/knowledge/storage';
import { getLogger } from '../src/logger';

const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const POLICY = 'Refunds are accepted within thirty days of the purchase date.';

const originalEnvironment = {
  LOG_LEVEL: process.env.LOG_LEVEL,
  KNOWLEDGE_DB_URL: process.env.KNOWLEDGE_DB_URL,
  ENCRYPTION_ENABLED: process.env.ENCRYPTION_ENABLED,
  ENCRYPTION_MASTER_KEY: process.env.ENCRYPTION_MASTER_KEY,
};
let directory: string;

function restoreEnvironment(): void {
  for (const [key, value] of Object.entries(originalEnvironment)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function useTestEnvironment(): void {
  process.env.LOG_LEVEL = 'silent';
  // Never connected to: every test replaces Pool.connect
  process.env.KNOWLEDGE_DB_URL = 'postgresql://user@localhost:1/unused';
  delete process.env.ENCRYPTION_ENABLED;
  delete process.env.ENCRYPTION_MASTER_KEY;
}

before(async () => {
  useTestEnvironment();
  directory = await mkdtemp(join(tmpdir(), 'astreus-knowledge-test-'));
});
afterEach(useTestEnvironment);
after(async () => {
  restoreEnvironment();
  await rm(directory, { recursive: true, force: true });
});

type Row = Record<string, unknown>;

/** The two knowledge tables behind one connection, with the queries this module sends */
class FakePostgres {
  queries: string[] = [];
  documents: Row[] = [];
  chunks: Row[] = [];
  pool?: Pool;
  inTransaction = false;
  releasedInTransaction = false;
  failChunkInsert = false;
  /** Dimensions of an existing, filled chunks table; undefined when the table does not exist */
  existingDimensions?: number;
  private snapshot: { documents: Row[]; chunks: Row[] } = { documents: [], chunks: [] };

  query(text: string, values: unknown[] = []): { rows: Row[]; rowCount: number } {
    const sql = text.replace(/\s+/g, ' ').trim();
    this.queries.push(sql);
    if (sql === 'BEGIN') {
      this.inTransaction = true;
      this.snapshot = { documents: [...this.documents], chunks: [...this.chunks] };
    } else if (sql === 'COMMIT') {
      this.inTransaction = false;
    } else if (sql === 'ROLLBACK') {
      this.inTransaction = false;
      ({ documents: this.documents, chunks: this.chunks } = this.snapshot);
    } else if (sql.startsWith('INSERT INTO')) {
      return this.insert(sql, values);
    } else if (sql.startsWith('DELETE FROM')) {
      return this.delete(sql, values);
    } else if (sql.startsWith('SELECT * FROM knowledge_documents')) {
      return this.result(this.documents.filter((row) => row.agent_id === values[0]));
    } else if (sql.startsWith('SELECT content, chunk_index')) {
      return this.result(this.chunks.filter((row) => row.document_id === values[0]));
    } else if (sql.includes('FROM knowledge_chunks c JOIN')) {
      return this.result(
        this.chunks.map((chunk) => {
          const document = this.documents.find((row) => row.id === chunk.document_id);
          return {
            content: chunk.content,
            chunk_metadata: chunk.metadata,
            document_title: document?.title,
            document_metadata: document?.metadata,
          };
        })
      );
    } else if (sql.startsWith('SELECT data_type')) {
      return this.result([{ data_type: 'character varying' }]);
    } else if (sql.startsWith('SELECT EXISTS')) {
      return this.result([{ exists: this.existingDimensions !== undefined }]);
    } else if (sql.startsWith('SELECT atttypmod')) {
      return this.result([{ atttypmod: this.existingDimensions }]);
    } else if (sql.startsWith('SELECT COUNT(*)')) {
      return this.result([{ count: '1' }]);
    }
    return this.result([]);
  }

  private result(rows: Row[]): { rows: Row[]; rowCount: number } {
    return { rows, rowCount: rows.length };
  }

  private insert(sql: string, values: unknown[]): { rows: Row[]; rowCount: number } {
    const [, table, columns] = /INSERT INTO (\w+) \(([^)]+)\)/.exec(sql) ?? [];
    assert.ok(table && columns, sql);
    if (table === 'knowledge_chunks' && this.failChunkInsert) throw new Error('disk full');
    const row: Row = { id: `${table}-${this.queries.length}` };
    for (const [index, column] of columns.split(', ').entries()) row[column] = values[index];
    // A JSONB column rejects anything that is not JSON and hands back the parsed value
    // (the driver serializes objects itself)
    row.metadata = JSON.parse(
      typeof row.metadata === 'string' ? row.metadata : JSON.stringify(row.metadata)
    ) as unknown;
    (table === 'knowledge_documents' ? this.documents : this.chunks).push(row);
    return this.result([row]);
  }

  private delete(sql: string, values: unknown[]): { rows: Row[]; rowCount: number } {
    const table = sql.includes('knowledge_chunks') ? 'chunks' : 'documents';
    const columns = [...sql.matchAll(/(\w+) = \$(\d)/g)];
    const matches = (row: Row): boolean =>
      columns.every(([, column, position]) => row[column] === values[Number(position) - 1]);
    const deleted = this[table].filter(matches);
    this[table] = this[table].filter((row) => !matches(row));
    return this.result(deleted);
  }
}

function usePostgres(context: TestContext): FakePostgres {
  const postgres = new FakePostgres();
  context.mock.method(Pool.prototype, 'connect', async function (this: Pool) {
    postgres.pool = this;
    return {
      query: async (text: string, values?: unknown[]) => postgres.query(text, values),
      release: () => {
        postgres.releasedInTransaction ||= postgres.inTransaction;
      },
    };
  });
  return postgres;
}

function createDatabase(dimensions = 3): KnowledgeDatabase {
  return new KnowledgeDatabase({
    embeddingProvider: {
      name: 'stub',
      generateEmbedding: async () => ({ embedding: new Array<number>(dimensions).fill(0.5) }),
    },
    embeddingModel: 'stub',
  });
}

function createKnowledge(
  agentId: string = OWNER,
  generateEmbedding = async (): Promise<{ embedding: number[] }> => ({ embedding: [1, 0, 0] })
): Knowledge {
  const agent = { id: agentId, name: 'fixture', logger: getLogger(), config: {} };
  const knowledge = new Knowledge(agent as unknown as IAgent);
  Object.assign(knowledge, {
    database: createDatabase(),
    embeddingProvider: { name: 'stub', generateEmbedding },
    embeddingModel: 'stub',
  });
  return knowledge;
}

function enableEncryption(): void {
  process.env.ENCRYPTION_ENABLED = 'true';
  process.env.ENCRYPTION_MASTER_KEY = 'test-only-master-key-not-a-secret-0123456789';
}

test('a dropped idle connection is logged instead of ending the process', async (context) => {
  const postgres = usePostgres(context);
  await createDatabase().getDocuments(OWNER);
  // emit() throws when an "error" event has no listener, as an uncaught exception would
  assert.doesNotThrow(() => postgres.pool?.emit('error', new Error('connection terminated')));
  assert.ok(postgres.pool);
});

test('encrypted knowledge is stored as valid JSON and reads back decrypted', async (context) => {
  const postgres = usePostgres(context);
  enableEncryption();
  const knowledge = createKnowledge();

  const documentId = await knowledge.addKnowledge(POLICY, 'Refund policy', { team: 'support' });

  const stored = JSON.stringify([postgres.documents, postgres.chunks]);
  for (const secret of ['Refund', 'support']) assert.ok(!stored.includes(secret), secret);
  for (const row of [postgres.documents[0], postgres.chunks[0]]) {
    assert.deepEqual(Object.keys(row.metadata as object), ['_encrypted']);
  }

  const [result] = await knowledge.searchKnowledge('refunds');
  assert.equal(result.content, POLICY);
  assert.equal(result.metadata.team, 'support');
  assert.equal(result.metadata.documentTitle, 'Refund policy');
  assert.deepEqual(result.metadata.documentMetadata, { team: 'support' });
  assert.deepEqual(await knowledge.expandKnowledgeContext(documentId, 0), [POLICY]);
  assert.equal((await knowledge.getKnowledgeDocuments())[0].title, 'Refund policy');
});

test('initialize widens the title column, which encrypted titles outgrow', async (context) => {
  const postgres = usePostgres(context);
  await createDatabase().initialize();
  assert.ok(
    postgres.queries.includes('ALTER TABLE knowledge_documents ALTER COLUMN title TYPE TEXT')
  );
});

test('initialize ends its transaction when the existing table has other dimensions', async (context) => {
  const postgres = usePostgres(context);
  postgres.existingDimensions = 1536;
  await createDatabase(3).initialize();
  assert.equal(postgres.releasedInTransaction, false);
  assert.equal(postgres.queries.at(-1), 'COMMIT');
});

test('short content is stored as a searchable chunk', async (context) => {
  const postgres = usePostgres(context);
  await createKnowledge().addKnowledge('Your important content here', 'Document Title');
  assert.deepEqual(
    postgres.chunks.map((chunk) => chunk.content),
    ['Your important content here']
  );
});

test('a failed embedding or chunk insert leaves no document behind and can be retried', async (context) => {
  const postgres = usePostgres(context);
  const file = join(directory, 'policy.md');
  await writeFile(file, POLICY);

  let available = false;
  const knowledge = createKnowledge(OWNER, async () => {
    if (!available) throw new Error('rate limited');
    return { embedding: [1, 0, 0] };
  });
  await assert.rejects(knowledge.addKnowledgeFromFile(file), /rate limited/);
  assert.equal(postgres.documents.length, 0);

  available = true;
  postgres.failChunkInsert = true;
  await assert.rejects(knowledge.addKnowledgeFromFile(file), /disk full/);
  assert.equal(postgres.documents.length, 0);
  assert.equal(postgres.releasedInTransaction, false);

  postgres.failChunkInsert = false;
  await knowledge.addKnowledgeFromFile(file);
  assert.equal(postgres.documents.length, 1);
  assert.equal(postgres.documents[0].chunk_count, 1);
  assert.equal(postgres.chunks.length, 1);
});

test('files are skipped by content, not by name', async (context) => {
  const postgres = usePostgres(context);
  const files = ['a', 'b'].map((name) => join(directory, name, 'README.md'));
  for (const [index, file] of files.entries()) {
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, `${POLICY} Edition ${index}.`);
  }
  const knowledge = createKnowledge();
  for (const file of [...files, ...files]) await knowledge.addKnowledgeFromFile(file);

  assert.deepEqual(
    postgres.documents.map((document) => document.content),
    [`${POLICY} Edition 0.`, `${POLICY} Edition 1.`]
  );
});

test('an agent cannot delete the knowledge of another agent', async (context) => {
  const postgres = usePostgres(context);
  const owner = createKnowledge(OWNER);
  const other = createKnowledge(OTHER);
  const documentId = await owner.addKnowledge(POLICY);
  const chunkId = String(postgres.chunks[0].id);

  assert.equal(await other.deleteKnowledgeDocument(documentId), false);
  assert.equal(await other.deleteKnowledgeChunk(chunkId), false);
  assert.equal(postgres.documents.length, 1);
  assert.equal(postgres.chunks.length, 1);

  assert.equal(await owner.deleteKnowledgeChunk(chunkId), true);
  assert.equal(await owner.deleteKnowledgeDocument(documentId), true);
});

test('the search tool honours zero for threshold and context expansion', async () => {
  const calls: unknown[][] = [];
  const result = await knowledgeSearchTool.handler(
    { query: 'refunds', threshold: 0, expand_context: true, expand_before: 0, expand_after: 0 },
    {
      agentId: OWNER,
      agent: {
        hasKnowledge: () => true,
        searchKnowledge: async (...args) => {
          calls.push(args);
          return [
            { content: POLICY, similarity: 0.1, metadata: { documentId: 'doc', chunkIndex: 3 } },
          ];
        },
        expandKnowledgeContext: async (...args) => {
          calls.push(args);
          return [POLICY];
        },
      },
    }
  );
  assert.equal(result.success, true);
  assert.deepEqual(calls, [
    ['refunds', 5, 0],
    ['doc', 3, 0, 0],
  ]);
});
