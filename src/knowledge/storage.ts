import { Pool } from 'pg';
import { MetadataObject } from '../types';
import { getLogger } from '../logger';
import {
  countTokens,
  decryptSensitiveFields,
  encryptSensitiveFields,
  parseStoredJson,
} from '../database/utils';

interface KnowledgeSearchResult {
  id: number;
  content: string;
  token_count: number;
  chunk_index: number;
  chunk_metadata: MetadataObject;
  document_id: number;
  document_title: string;
  file_type: string | null;
  document_metadata: MetadataObject;
  similarity: number;
}

interface KnowledgeDocument {
  id: string; // UUID
  agent_id: string; // UUID
  title: string | null;
  content: string;
  file_type: string | null;
  file_size: number | null;
  metadata: MetadataObject;
  token_count: number;
  chunk_count: number;
  created_at: string;
  updated_at: string;
}

interface KnowledgeChunk {
  id: string; // UUID
  document_id: string; // UUID
  agent_id: string; // UUID
  content: string;
  token_count: number;
  chunk_index: number;
  embedding: number[];
  metadata: MetadataObject;
  created_at: string;
}

export interface KnowledgeChunkInput {
  content: string;
  embedding: number[];
  metadata?: MetadataObject;
}

export interface KnowledgeDatabaseConfig {
  url?: string;
  embeddingProvider?: {
    name: string;
    generateEmbedding?: (text: string, model?: string) => Promise<{ embedding: number[] }>;
  };
  embeddingModel?: string;
}

export class KnowledgeDatabase {
  private pool: Pool;
  private tableName: string = 'knowledge_vectors';
  private embeddingProvider: {
    name: string;
    generateEmbedding?: (text: string, model?: string) => Promise<{ embedding: number[] }>;
  } | null = null;
  private embeddingModel: string | null = null;
  private embeddingDimensions: number | null = null;
  private tableDimensions: number | null = null;
  private logger = getLogger();

  constructor(config?: KnowledgeDatabaseConfig) {
    const connectionString = config?.url || process.env.KNOWLEDGE_DB_URL;

    if (!connectionString) {
      throw new Error('KNOWLEDGE_DB_URL environment variable is required for knowledge features');
    }

    this.pool = new Pool({
      connectionString,
      ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
    });
    // An idle connection that drops (database restart, network loss) is reported here. Without a
    // listener Node ends the process; the pool itself replaces the connection on the next query.
    this.pool.on('error', (error) => {
      this.logger.error('Idle knowledge database connection failed', error);
    });

    this.embeddingProvider = config?.embeddingProvider || null;
    this.embeddingModel = config?.embeddingModel || null;
    if (!this.embeddingProvider) {
      throw new Error('Embedding provider is required for knowledge database');
    }
  }

  /**
   * Decrypt a row read from a knowledge table and return its metadata as an object
   */
  private async decryptRow<T extends Record<string, unknown>>(
    row: T,
    tableName: string
  ): Promise<T> {
    const decrypted = { ...row, ...(await decryptSensitiveFields(row, tableName)) };
    return 'metadata' in decrypted
      ? { ...decrypted, metadata: parseStoredJson(decrypted.metadata, `${tableName}.metadata`) }
      : decrypted;
  }

  async initialize(): Promise<void> {
    // Get embedding dimensions from a test embedding
    if (!this.embeddingDimensions) {
      // Generate a test embedding to determine dimensions
      if (!this.embeddingProvider?.generateEmbedding) {
        throw new Error('Embedding provider not properly initialized');
      }
      const testResult = await this.embeddingProvider.generateEmbedding(
        'test',
        this.embeddingModel || undefined
      );
      this.embeddingDimensions = testResult.embedding.length;
      this.logger.debug('Detected embedding dimensions', { dimensions: this.embeddingDimensions });
    }

    const client = await this.pool.connect();
    try {
      // Start transaction for atomic initialization
      await client.query('BEGIN');

      // Enable vector and UUID extensions
      await client.query('CREATE EXTENSION IF NOT EXISTS vector');
      await client.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');

      // Create documents table
      await client.query(`
        CREATE TABLE IF NOT EXISTS knowledge_documents (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          agent_id UUID NOT NULL,
          title TEXT,
          content TEXT NOT NULL,
          file_type VARCHAR(20),
          file_size INTEGER,
          metadata JSONB,
          token_count INTEGER,
          chunk_count INTEGER DEFAULT 0,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
      `);

      // Tables created as VARCHAR(255) are too narrow for longer titles once encrypted
      const titleColumn = await client.query(`
        SELECT data_type FROM information_schema.columns
        WHERE table_schema = current_schema()
        AND table_name = 'knowledge_documents' AND column_name = 'title'
      `);
      if (titleColumn.rows[0]?.data_type === 'character varying') {
        await client.query('ALTER TABLE knowledge_documents ALTER COLUMN title TYPE TEXT');
      }

      // Handle chunks table with dynamic dimensions
      const chunksTableExists = await client.query(`
        SELECT EXISTS (
          SELECT FROM information_schema.tables 
          WHERE table_name = 'knowledge_chunks'
        )
      `);

      if (chunksTableExists.rows[0].exists) {
        // Check if existing table has correct dimensions
        const columnInfo = await client.query(`
          SELECT atttypmod 
          FROM pg_attribute 
          WHERE attrelid = 'knowledge_chunks'::regclass 
          AND attname = 'embedding'
        `);

        const existingDimensions = columnInfo.rows[0]?.atttypmod;
        this.tableDimensions = existingDimensions;

        if (existingDimensions && existingDimensions !== this.embeddingDimensions) {
          this.logger.warn(
            `Dimension mismatch: knowledge_chunks table has ${existingDimensions} dimensions but embedding provider uses ${this.embeddingDimensions} dimensions`
          );
          this.logger.warn('This will cause embedding insertion errors. Consider:');
          this.logger.warn('1. Switch to an embedding provider with matching dimensions');
          this.logger.warn('2. Or backup data and recreate table with new dimensions');
          this.logger.warn('3. Or regenerate embeddings with new provider');

          // Check if table has any data
          const dataCount = await client.query('SELECT COUNT(*) FROM knowledge_chunks');
          const hasData = parseInt(dataCount.rows[0].count) > 0;

          if (hasData) {
            this.logger.info(
              `Table contains ${dataCount.rows[0].count} records. Data will be preserved.`
            );
            this.logger.info(
              'To force recreation with data loss, you can manually drop the table.'
            );
            // Don't auto-drop if there's data - let user decide. End the transaction first:
            // the connection goes back to the pool and later writes on it must be committed.
            await client.query('COMMIT');
            return;
          } else {
            this.logger.info('Table is empty, safely recreating with new dimensions...');
            await client.query('DROP TABLE knowledge_chunks CASCADE');
            await client.query(`
              CREATE TABLE knowledge_chunks (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                document_id UUID NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
                agent_id UUID NOT NULL,
                content TEXT NOT NULL,
                token_count INTEGER,
                chunk_index INTEGER,
                embedding vector(${this.embeddingDimensions}),
                metadata JSONB,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
              )
            `);
            this.tableDimensions = this.embeddingDimensions;
          }
        } else {
          this.tableDimensions = this.embeddingDimensions;
        }
      } else {
        // Create new table with correct dimensions
        await client.query(`
          CREATE TABLE knowledge_chunks (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            document_id UUID NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
            agent_id UUID NOT NULL,
            content TEXT NOT NULL,
            token_count INTEGER,
            chunk_index INTEGER,
            embedding vector(${this.embeddingDimensions}),
            metadata JSONB,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
          )
        `);
      }

      // Create indexes for documents
      await client.query(`
        CREATE INDEX IF NOT EXISTS knowledge_documents_agent_id_idx 
        ON knowledge_documents (agent_id)
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS knowledge_documents_file_type_idx 
        ON knowledge_documents (file_type)
      `);

      // Create indexes for chunks
      await client.query(`
        CREATE INDEX IF NOT EXISTS knowledge_chunks_agent_id_idx 
        ON knowledge_chunks (agent_id)
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS knowledge_chunks_document_id_idx 
        ON knowledge_chunks (document_id)
      `);

      // Try HNSW index first (better for high dimensions), fallback to IVFFlat
      try {
        await client.query(`
          CREATE INDEX IF NOT EXISTS knowledge_chunks_embedding_idx 
          ON knowledge_chunks 
          USING hnsw (embedding vector_cosine_ops)
          WITH (m = 16, ef_construction = 64)
        `);
      } catch (hnswError) {
        this.logger.warn('HNSW index creation failed, falling back to IVFFlat');
        this.logger.debug('HNSW error details', {
          error: hnswError instanceof Error ? hnswError.message : String(hnswError),
        });

        // Fallback to IVFFlat with dimension check
        if (this.embeddingDimensions && this.embeddingDimensions > 2000) {
          this.logger.error(
            `Cannot create IVFFlat index: embedding dimensions (${this.embeddingDimensions}) exceed 2000 limit`
          );
          throw new Error(
            `Embedding dimensions (${this.embeddingDimensions}) exceed IVFFlat limit of 2000. ` +
              'Please use a smaller embedding model or upgrade to PostgreSQL with HNSW support (pgvector 0.5.0+)'
          );
        }

        await client.query(`
          CREATE INDEX IF NOT EXISTS knowledge_chunks_embedding_idx 
          ON knowledge_chunks 
          USING ivfflat (embedding vector_cosine_ops)
          WITH (lists = 100)
        `);
      }

      // Commit transaction on success
      await client.query('COMMIT');
      // Knowledge database initialized successfully
    } catch (error) {
      // Rollback transaction on failure
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        // Logger.error signature: (message, error?, data?, agentName?)
        const rollbackErr =
          rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError));
        this.logger.error('Failed to rollback knowledge database initialization', rollbackErr, {
          originalError: error instanceof Error ? error.message : String(error),
        });
      }
      // Failed to initialize knowledge database
      throw new Error(`Knowledge database initialization failed: ${error}`);
    } finally {
      client.release();
    }
  }

  /**
   * Store a document together with its embedded chunks. Both are written in one transaction,
   * so a failure never leaves a document behind that looks stored but cannot be searched.
   */
  async addDocument(
    agentId: string, // UUID
    title: string,
    content: string,
    chunks: KnowledgeChunkInput[],
    fileType?: string,
    fileSize?: number,
    metadata?: MetadataObject
  ): Promise<string> {
    // Returns UUID
    // Check dimension compatibility
    for (const { embedding } of chunks) {
      if (this.tableDimensions && embedding.length !== this.tableDimensions) {
        throw new Error(
          `Embedding dimension mismatch: got ${embedding.length} dimensions but table expects ${this.tableDimensions}. ` +
            `Current embedding provider: ${this.embeddingProvider?.name || 'unknown'} (${this.embeddingDimensions} dimensions). ` +
            `Please ensure embedding provider matches table schema or recreate table.`
        );
      }
    }

    // Encrypt sensitive fields; encrypted metadata stays valid JSON for the JSONB columns
    const document = await encryptSensitiveFields(
      { title, content, metadata: JSON.stringify(metadata || {}) },
      'knowledge_documents'
    );
    const chunkRows = await Promise.all(
      chunks.map((chunk) =>
        encryptSensitiveFields(
          {
            content: chunk.content,
            metadata: JSON.stringify(chunk.metadata || {}),
            tokenCount: countTokens(chunk.content),
            embedding: `[${chunk.embedding.join(',')}]`, // Kept unencrypted for vector search
          },
          'knowledge_chunks'
        )
      )
    );

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const result = await client.query(
        `INSERT INTO knowledge_documents (agent_id, title, content, file_type, file_size, metadata, token_count, chunk_count) 
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) 
         RETURNING id`,
        [
          agentId,
          document.title,
          document.content,
          fileType,
          fileSize,
          document.metadata,
          countTokens(content),
          chunks.length,
        ]
      );
      const documentId: string = result.rows[0].id;

      for (const [chunkIndex, chunk] of chunkRows.entries()) {
        await client.query(
          `INSERT INTO knowledge_chunks (document_id, agent_id, content, token_count, chunk_index, embedding, metadata) 
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            documentId,
            agentId,
            chunk.content,
            chunk.tokenCount,
            chunkIndex,
            chunk.embedding,
            chunk.metadata,
          ]
        );
      }

      await client.query('COMMIT');
      return documentId;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        this.logger.error(
          'Failed to rollback knowledge document insert',
          rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError))
        );
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async searchKnowledge(
    agentId: string, // UUID
    embedding: number[],
    limit: number = 10,
    threshold: number = 0.7
  ): Promise<KnowledgeSearchResult[]> {
    const client = await this.pool.connect();
    try {
      const result = await client.query(
        `SELECT 
           c.id,
           c.content,
           c.token_count,
           c.chunk_index,
           c.metadata as chunk_metadata,
           d.id as document_id,
           d.title as document_title,
           d.file_type,
           d.metadata as document_metadata,
           1 - (c.embedding <=> $1::vector) as similarity
         FROM knowledge_chunks c
         JOIN knowledge_documents d ON c.document_id = d.id
         WHERE c.agent_id = $2
         AND 1 - (c.embedding <=> $1::vector) > $3
         ORDER BY c.embedding <=> $1::vector
         LIMIT $4`,
        [`[${embedding.join(',')}]`, agentId, threshold, limit]
      );

      return await Promise.all(
        result.rows.map(async (row) => {
          const chunk = await this.decryptRow(
            { content: row.content, metadata: row.chunk_metadata },
            'knowledge_chunks'
          );
          const document = await this.decryptRow(
            { title: row.document_title, metadata: row.document_metadata },
            'knowledge_documents'
          );

          return {
            ...row,
            content: chunk.content,
            chunk_metadata: chunk.metadata,
            document_title: document.title,
            document_metadata: document.metadata,
          };
        })
      );
    } finally {
      client.release();
    }
  }

  async getDocuments(agentId: string): Promise<KnowledgeDocument[]> {
    // UUID
    const client = await this.pool.connect();
    try {
      const result = await client.query(
        `SELECT * FROM knowledge_documents 
         WHERE agent_id = $1 
         ORDER BY created_at DESC`,
        [agentId]
      );

      return await Promise.all(
        result.rows.map((row) => this.decryptRow(row, 'knowledge_documents'))
      );
    } finally {
      client.release();
    }
  }

  async getDocumentChunks(documentId: string): Promise<KnowledgeChunk[]> {
    // UUID
    const client = await this.pool.connect();
    try {
      const result = await client.query(
        `SELECT * FROM knowledge_chunks 
         WHERE document_id = $1 
         ORDER BY chunk_index`,
        [documentId]
      );

      return await Promise.all(result.rows.map((row) => this.decryptRow(row, 'knowledge_chunks')));
    } finally {
      client.release();
    }
  }

  async deleteDocument(agentId: string, documentId: string): Promise<boolean> {
    // UUIDs; only the owning agent can delete
    const client = await this.pool.connect();
    try {
      const result = await client.query(
        `DELETE FROM knowledge_documents WHERE id = $1 AND agent_id = $2`,
        [documentId, agentId]
      );
      return (result.rowCount || 0) > 0;
    } finally {
      client.release();
    }
  }

  async deleteChunk(agentId: string, chunkId: string): Promise<boolean> {
    // UUIDs; only the owning agent can delete
    const client = await this.pool.connect();
    try {
      const result = await client.query(
        `DELETE FROM knowledge_chunks WHERE id = $1 AND agent_id = $2`,
        [chunkId, agentId]
      );
      return (result.rowCount || 0) > 0;
    } finally {
      client.release();
    }
  }

  async clearAgentKnowledge(agentId: string): Promise<void> {
    // UUID
    const client = await this.pool.connect();
    try {
      await client.query(`DELETE FROM knowledge_documents WHERE agent_id = $1`, [agentId]);
    } finally {
      client.release();
    }
  }

  async expandKnowledgeContext(
    documentId: string, // UUID
    chunkIndex: number,
    expandBefore: number = 1,
    expandAfter: number = 1
  ): Promise<string[]> {
    const client = await this.pool.connect();
    try {
      const result = await client.query(
        `SELECT content, chunk_index 
         FROM knowledge_chunks 
         WHERE document_id = $1 
         AND chunk_index BETWEEN $2 AND $3
         ORDER BY chunk_index`,
        [documentId, Math.max(0, chunkIndex - expandBefore), chunkIndex + expandAfter]
      );

      const rows = await Promise.all(
        result.rows.map((row) => this.decryptRow(row, 'knowledge_chunks'))
      );
      return rows.map((row) => row.content);
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

// Singleton instance with mutex for race condition prevention
let knowledgeDb: KnowledgeDatabase | null = null;
let initializationPromise: Promise<KnowledgeDatabase> | null = null;
let currentConfig: KnowledgeDatabaseConfig | undefined = undefined;

/**
 * Get the singleton knowledge database instance.
 * Uses a mutex pattern to prevent race conditions when multiple
 * callers request the database simultaneously.
 *
 * @param config - Optional configuration for the database.
 *                 Note: If the database is already initialized, a new config
 *                 will be ignored. A warning will be logged if configs differ.
 * @returns Promise resolving to the KnowledgeDatabase instance
 */
export async function getKnowledgeDatabase(
  config?: KnowledgeDatabaseConfig
): Promise<KnowledgeDatabase> {
  // If already initialized, return existing instance
  if (knowledgeDb) {
    // Warn if different config is provided after initialization
    if (config && currentConfig) {
      const configChanged =
        config.url !== currentConfig.url ||
        config.embeddingModel !== currentConfig.embeddingModel ||
        config.embeddingProvider?.name !== currentConfig.embeddingProvider?.name;

      if (configChanged) {
        const logger = getLogger();
        logger.warn(
          'getKnowledgeDatabase called with different config after initialization. ' +
            'The new config will be ignored. To use a different config, restart the application.',
          {
            existingProvider: currentConfig.embeddingProvider?.name,
            newProvider: config.embeddingProvider?.name,
            existingModel: currentConfig.embeddingModel,
            newModel: config.embeddingModel,
          }
        );
      }
    }
    return knowledgeDb;
  }

  // If initialization is in progress, wait for it (mutex pattern)
  if (initializationPromise) {
    return initializationPromise;
  }

  // Start initialization with mutex
  initializationPromise = (async () => {
    try {
      const db = new KnowledgeDatabase(config);
      await db.initialize();
      knowledgeDb = db;
      currentConfig = config;
      return db;
    } catch (error) {
      // Reset on failure so next call can retry
      initializationPromise = null;
      throw error;
    }
  })();

  return initializationPromise;
}
