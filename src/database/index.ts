import knex, { Knex } from 'knex';
import crypto from 'crypto';
import { DatabaseConfig } from './types';
import { AgentConfig, AgentConfigInput } from '../agent/types';
import { DEFAULT_DATABASE_CONFIG } from './defaults';
import { createKnexConfig, getPoolManager, ConnectionPoolManager } from './knex';
import { migrateContextJsonEnvelope } from './migrations';
import { Logger } from '../logger/types';
import { getLogger } from '../logger';
import { getEncryptionService } from './encryption';
import { encryptSensitiveFields, decryptSensitiveFields } from './utils';
import { parseTimestamp, toTimestamp } from './timestamps';
import { validateEncryptionConsistency } from './sensitive-fields';

export { SCHEMA_VERSION } from './migrations';

interface AgentDbRow {
  id: string; // UUID
  name: string;
  description?: string;
  model?: string;
  embeddingModel?: string;
  visionModel?: string;
  temperature?: number;
  maxTokens?: number;
  systemPrompt?: string;
  memory: boolean;
  knowledge: boolean;
  vision: boolean;
  useTools: boolean;
  autoContextCompression: boolean;
  // Context compression options
  maxContextLength?: number;
  preserveLastN?: number;
  compressionRatio?: number;
  compressionStrategy?: string;
  debug: boolean;
  created_at: string | Date; // PostgreSQL returns a Date
  updated_at: string | Date;
}

function isTimestamp(value: unknown): value is string | Date {
  return typeof value === 'string' || value instanceof Date;
}

/**
 * Type guard to validate if an object has the required AgentDbRow properties
 */
function isValidAgentDbRow(obj: unknown): obj is AgentDbRow {
  if (!obj || typeof obj !== 'object') return false;
  const row = obj as Record<string, unknown>;
  return (
    typeof row.id === 'string' &&
    typeof row.name === 'string' &&
    isTimestamp(row.created_at) &&
    isTimestamp(row.updated_at)
  );
}

/**
 * Safely convert a record to AgentDbRow with validation
 */
function toAgentDbRow(record: Record<string, unknown>): AgentDbRow {
  if (!isValidAgentDbRow(record)) {
    throw new Error(
      'Invalid agent data: missing required fields (id, name, created_at, updated_at)'
    );
  }
  return record;
}

export class Database {
  protected knex: Knex;
  protected config: DatabaseConfig;
  private logger: Logger;
  private poolManager: ConnectionPoolManager;
  private _encryption?: ReturnType<typeof getEncryptionService>;

  private get encryption() {
    if (!this._encryption) {
      this._encryption = getEncryptionService();
    }
    return this._encryption;
  }

  /**
   * Check if using SQLite database
   */
  isSQLite(): boolean {
    return this.knex.client.dialect === 'sqlite3';
  }

  /**
   * Check if an index exists on a table
   */
  private async checkIndexExists(tableName: string, indexName: string): Promise<boolean> {
    try {
      if (this.isSQLite()) {
        const result = await this.knex.raw(
          `SELECT name FROM sqlite_master WHERE type='index' AND tbl_name=? AND name=?`,
          [tableName, indexName]
        );
        return result && result.length > 0;
      } else if (this.isPostgres()) {
        const result = await this.knex.raw(
          `SELECT indexname FROM pg_indexes WHERE tablename = ? AND indexname = ?`,
          [tableName, indexName]
        );
        return result.rows && result.rows.length > 0;
      }
      return false;
    } catch (error) {
      // Log the error and assume index doesn't exist
      // Note: this.logger is always defined in constructor via getLogger() fallback
      this.logger.warn('Failed to check index existence', {
        error: error instanceof Error ? error.message : String(error),
        tableName,
        indexName,
      });
      return false;
    }
  }

  /**
   * Check if using PostgreSQL database
   */
  isPostgres(): boolean {
    return this.knex.client.dialect === 'postgresql';
  }

  /**
   * Generate a new UUID
   */
  generateUUID(): string {
    return crypto.randomUUID();
  }

  /**
   * Get the knex instance for direct database operations
   */
  getKnex(): Knex {
    return this.knex;
  }

  constructor(config: DatabaseConfig, logger?: Logger) {
    this.config = config;
    this.logger = logger || getLogger();

    // User-facing info log
    this.logger.info('Initializing database connection');

    this.logger.debug('Creating database instance', {
      hasConnectionString: !!config.connectionString,
      sqliteFilename: config.filename || 'none',
      type: config.connectionString ? 'postgresql' : 'sqlite',
    });

    const knexConfig = createKnexConfig(config);
    this.knex = knex(knexConfig);
    this.poolManager = getPoolManager(this.knex, 30000, this.logger);
  }

  private ensurePool(): void {
    if (!this.knex.client.pool) {
      this.knex.client.initializePool();
      this.poolManager = getPoolManager(this.knex, 30000, this.logger);
    }
  }

  async connect(): Promise<void> {
    this.ensurePool();
    // User-facing info log
    this.logger.info('Connecting to database');

    this.logger.debug('Testing database connection');

    try {
      // Test connection
      await this.knex.raw('SELECT 1');

      // User-facing success message
      this.logger.info('Database connected successfully');

      this.logger.debug('Database connection test passed');
    } catch (error) {
      // User-facing error message
      this.logger.error('Failed to connect to database');

      this.logger.debug('Database connection failed', {
        error: error instanceof Error ? error.message : String(error),
        hasStack: error instanceof Error && !!error.stack,
      });

      throw error;
    }
  }

  async disconnect(): Promise<void> {
    if (database === this) database = null;
    // User-facing info log
    this.logger.info('Disconnecting from database');

    this.logger.debug('Destroying database connection pool');

    try {
      await this.knex.destroy();

      // User-facing success message
      this.logger.info('Database disconnected');

      this.logger.debug('Database connection pool destroyed');
    } catch (error) {
      // User-facing error message
      this.logger.error('Error during database disconnect');

      this.logger.debug('Database disconnect failed', {
        error: error instanceof Error ? error.message : String(error),
      });

      throw error;
    } finally {
      this.poolManager.destroy();
    }
  }

  async initialize(): Promise<void> {
    this.ensurePool();
    // User-facing info log
    this.logger.info('Initializing database schema');

    this.logger.debug('Starting database schema initialization');

    // Validate encryption configuration
    const encryptionValidation = validateEncryptionConsistency();
    if (!encryptionValidation.isValid) {
      this.logger.error('Encryption configuration validation failed');
      this.logger.debug('Encryption validation errors', {
        errors: encryptionValidation.errors,
      });
      throw new Error(`Encryption validation failed: ${encryptionValidation.errors.join(', ')}`);
    }

    if (encryptionValidation.warnings.length > 0) {
      this.logger.warn('Encryption configuration warnings');
      this.logger.debug('Encryption validation warnings', {
        warnings: encryptionValidation.warnings,
      });
    }

    // Initialize agents table
    const hasAgentsTable = await this.knex.schema.hasTable('agents');

    this.logger.debug('Checking agents table', { exists: hasAgentsTable });

    if (!hasAgentsTable) {
      this.logger.info('Creating agents table');

      this.logger.debug('Creating agents table with full schema');

      // Enable UUID extension for PostgreSQL
      if (this.isPostgres()) {
        await this.knex.raw('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
      }

      await this.knex.schema.createTable('agents', (table) => {
        table.string('id', 36).primary(); // UUID generated in application layer
        table.string('name').notNullable().unique();
        table.text('description');
        table.string('model');
        table.string('embeddingModel');
        table.string('visionModel');
        table.float('temperature');
        table.integer('maxTokens');
        table.text('systemPrompt');
        // Use boolean type - Knex handles SQLite conversion automatically
        table.boolean('memory').defaultTo(false);
        table.boolean('knowledge').defaultTo(false);
        table.boolean('vision').defaultTo(false);
        table.boolean('useTools').defaultTo(true);
        table.boolean('autoContextCompression').defaultTo(false);
        // Context compression options
        table.integer('maxContextLength');
        table.integer('preserveLastN');
        table.float('compressionRatio');
        table.string('compressionStrategy');
        table.boolean('debug').defaultTo(false);
        table.timestamps(true, true);
      });

      this.logger.info('Agents table created');
      this.logger.debug('Agents table created successfully');
    } else {
      // Check and add missing columns
      const hasVision = await this.knex.schema.hasColumn('agents', 'vision');
      const hasAutoContextCompression = await this.knex.schema.hasColumn(
        'agents',
        'autoContextCompression'
      );
      const hasDebug = await this.knex.schema.hasColumn('agents', 'debug');
      const hasEmbeddingModel = await this.knex.schema.hasColumn('agents', 'embeddingModel');
      const hasVisionModel = await this.knex.schema.hasColumn('agents', 'visionModel');
      // Check for new context compression columns
      const hasMaxContextLength = await this.knex.schema.hasColumn('agents', 'maxContextLength');
      const hasPreserveLastN = await this.knex.schema.hasColumn('agents', 'preserveLastN');
      const hasCompressionRatio = await this.knex.schema.hasColumn('agents', 'compressionRatio');
      const hasCompressionStrategy = await this.knex.schema.hasColumn(
        'agents',
        'compressionStrategy'
      );

      this.logger.debug('Checking agents table columns', {
        hasVision,
        hasAutoContextCompression,
        hasDebug,
        hasEmbeddingModel,
        hasVisionModel,
        hasMaxContextLength,
        hasPreserveLastN,
        hasCompressionRatio,
        hasCompressionStrategy,
      });

      if (
        !hasVision ||
        !hasAutoContextCompression ||
        !hasDebug ||
        !hasEmbeddingModel ||
        !hasVisionModel ||
        !hasMaxContextLength ||
        !hasPreserveLastN ||
        !hasCompressionRatio ||
        !hasCompressionStrategy
      ) {
        this.logger.info('Updating agents table schema');

        this.logger.debug('Adding missing columns to agents table', {
          needsVision: !hasVision,
          needsAutoContextCompression: !hasAutoContextCompression,
          needsDebug: !hasDebug,
          needsEmbeddingModel: !hasEmbeddingModel,
          needsVisionModel: !hasVisionModel,
        });

        await this.knex.schema.alterTable('agents', (table) => {
          if (!hasVision) {
            table.boolean('vision').defaultTo(false);
          }
          if (!hasAutoContextCompression) {
            table.boolean('autoContextCompression').defaultTo(false);
          }
          if (!hasDebug) {
            table.boolean('debug').defaultTo(false);
          }
          if (!hasEmbeddingModel) {
            table.string('embeddingModel');
          }
          if (!hasVisionModel) {
            table.string('visionModel');
          }
          // Add new context compression columns
          if (!hasMaxContextLength) {
            table.integer('maxContextLength');
          }
          if (!hasPreserveLastN) {
            table.integer('preserveLastN');
          }
          if (!hasCompressionRatio) {
            table.float('compressionRatio');
          }
          if (!hasCompressionStrategy) {
            table.string('compressionStrategy');
          }
        });

        this.logger.info('Agents table updated');
        this.logger.debug('Agents table schema updated successfully');
      }
    }

    // Initialize shared tasks table
    const hasTasksTable = await this.knex.schema.hasTable('tasks');
    this.logger.debug('Checking tasks table', { exists: hasTasksTable });

    if (!hasTasksTable) {
      this.logger.info('Creating tasks table');

      this.logger.debug('Creating tasks table with schema');

      await this.knex.schema.createTable('tasks', (table) => {
        table.string('id', 36).primary(); // UUID generated in application layer
        table
          .string('agentId', 36)
          .notNullable()
          .references('id')
          .inTable('agents')
          .onDelete('CASCADE');
        table.string('graphId', 36).nullable();
        table.string('graphNodeId', 36).nullable();
        table.text('prompt').notNullable();
        table.text('response').nullable();
        table.enu('status', ['pending', 'in_progress', 'completed', 'failed']).defaultTo('pending');
        table.json('metadata');
        table.json('executionContext');
        table.timestamps(true, true);
        table.timestamp('completedAt').nullable();
        table.index(['agentId']);
        table.index(['graphId']);
        table.index(['graphNodeId']);
        table.index(['status']);
        table.index(['created_at']);
      });

      this.logger.info('Tasks table created');
      this.logger.debug('Tasks table created successfully');
    } else {
      // Check and add graph relationship columns
      const hasGraphId = await this.knex.schema.hasColumn('tasks', 'graphId');
      const hasGraphNodeId = await this.knex.schema.hasColumn('tasks', 'graphNodeId');
      const hasExecutionContext = await this.knex.schema.hasColumn('tasks', 'executionContext');

      this.logger.debug('Checking tasks table columns', {
        hasGraphId,
        hasGraphNodeId,
        hasExecutionContext,
      });

      if (!hasGraphId || !hasGraphNodeId || !hasExecutionContext) {
        this.logger.info('Updating tasks table schema with graph relationships');

        await this.knex.schema.alterTable('tasks', (table) => {
          if (!hasGraphId) {
            table.string('graphId', 36).nullable();
            this.logger.debug('Adding graphId column (UUID) to tasks table');
          }
          if (!hasGraphNodeId) {
            table.string('graphNodeId').nullable();
            this.logger.debug('Adding graphNodeId column to tasks table');
          }
          if (!hasExecutionContext) {
            table.json('executionContext').nullable();
            this.logger.debug('Adding executionContext column to tasks table');
          }
        });

        // Add indexes for new columns (only if column was just added)
        if (!hasGraphId) {
          await this.knex.schema.alterTable('tasks', (table) => {
            table.index('graphId');
          });
        }
        if (!hasGraphNodeId) {
          await this.knex.schema.alterTable('tasks', (table) => {
            table.index('graphNodeId');
          });
        }

        // Add composite indexes (check if exists first)
        const tasksIndexName = 'tasks_agentid_status_index';
        const hasTasksCompositeIndex = await this.checkIndexExists('tasks', tasksIndexName);
        if (!hasTasksCompositeIndex) {
          await this.knex.schema.alterTable('tasks', (table) => {
            table.index(['agentId', 'status'], tasksIndexName);
          });
        }

        this.logger.info('Tasks table updated with graph relationships');
        this.logger.debug('Tasks table schema updated successfully');
      }
    }

    // Initialize shared memories table
    const hasMemoriesTable = await this.knex.schema.hasTable('memories');
    this.logger.debug('Checking memories table', { exists: hasMemoriesTable });

    if (!hasMemoriesTable) {
      this.logger.info('Creating memories table');

      this.logger.debug('Creating memories table with schema');

      await this.knex.schema.createTable('memories', (table) => {
        table.string('id', 36).primary(); // UUID generated in application layer
        table
          .string('agentId', 36)
          .notNullable()
          .references('id')
          .inTable('agents')
          .onDelete('CASCADE');
        table.string('graphId', 36).nullable();
        table.string('taskId', 36).nullable();
        table.string('sessionId', 255).nullable();
        table.text('content').notNullable();
        table.text('embedding').nullable(); // For vector similarity search
        table.json('metadata');
        table.timestamps(true, true);
        table.index(['agentId']);
        table.index(['graphId']);
        table.index(['taskId']);
        table.index(['sessionId']);
        table.index(['created_at']);
      });

      this.logger.info('Memories table created');
      this.logger.debug('Memories table created successfully');
    } else {
      // Check and add missing columns for memories
      const hasEmbedding = await this.knex.schema.hasColumn('memories', 'embedding');
      const hasGraphId = await this.knex.schema.hasColumn('memories', 'graphId');
      const hasTaskId = await this.knex.schema.hasColumn('memories', 'taskId');
      const hasSessionId = await this.knex.schema.hasColumn('memories', 'sessionId');

      this.logger.debug('Checking memories table columns', {
        hasEmbedding,
        hasGraphId,
        hasTaskId,
        hasSessionId,
      });

      if (!hasEmbedding || !hasGraphId || !hasTaskId || !hasSessionId) {
        this.logger.info('Updating memories table schema');

        await this.knex.schema.alterTable('memories', (table) => {
          if (!hasEmbedding) {
            // Add embedding column for vector similarity search
            // Note: For SQLite, we'll store as TEXT (JSON array),
            // for PostgreSQL, this should be vector type
            table.text('embedding').nullable();
            this.logger.debug('Adding embedding column to memories table');
          }
          if (!hasGraphId) {
            table.string('graphId', 36).nullable();
            this.logger.debug('Adding graphId column (UUID) to memories table');
          }
          if (!hasTaskId) {
            table.string('taskId', 36).nullable();
            this.logger.debug('Adding taskId column (UUID) to memories table');
          }
          if (!hasSessionId) {
            table.string('sessionId', 255).nullable();
            this.logger.debug('Adding sessionId column to memories table');
          }
        });

        // Add indexes for new columns (only if column was just added)
        if (!hasGraphId) {
          await this.knex.schema.alterTable('memories', (table) => {
            table.index('graphId');
          });
        }
        if (!hasTaskId) {
          await this.knex.schema.alterTable('memories', (table) => {
            table.index('taskId');
          });
        }
        if (!hasSessionId) {
          await this.knex.schema.alterTable('memories', (table) => {
            table.index('sessionId');
          });
        }

        // Add composite index for agent + session queries (check if exists first)
        const memoriesIndexName = 'memories_agentid_sessionid_index';
        const hasMemoriesCompositeIndex = await this.checkIndexExists(
          'memories',
          memoriesIndexName
        );
        if (!hasMemoriesCompositeIndex) {
          await this.knex.schema.alterTable('memories', (table) => {
            table.index(['agentId', 'sessionId'], memoriesIndexName);
          });
        }

        this.logger.info('Memories table updated with embedding and relationship columns');
        this.logger.debug('Memories table schema updated successfully');
      }
    }

    // Initialize contexts table
    const hasContextsTable = await this.knex.schema.hasTable('contexts');

    this.logger.debug('Checking contexts table', { exists: hasContextsTable });

    if (!hasContextsTable) {
      this.logger.info('Creating contexts table');

      this.logger.debug('Creating contexts table with full schema');

      await this.knex.schema.createTable('contexts', (table) => {
        table.string('id', 36).primary(); // UUID generated in application layer
        table.string('agentId', 36).notNullable();
        table.string('graphId', 36).nullable();
        table.string('sessionId', 255).nullable();
        table.json('contextData').nullable(); // Compressed context messages
        table.text('summary').nullable(); // Context summary for very large contexts
        table.integer('tokensUsed').defaultTo(0);
        table.string('compressionVersion').nullable(); // Track compression strategy version
        table.timestamp('lastCompressed').nullable();
        table.timestamps(true, true); // created_at, updated_at

        // Add foreign key constraint to agents table
        table.foreign('agentId').references('id').inTable('agents').onDelete('CASCADE');

        // Add indexes
        table.index('agentId');
        table.index('graphId');
        table.index('sessionId');
      });

      this.logger.info('Contexts table created');
      this.logger.debug('Contexts table created successfully');
    } else {
      // Check and add graph relationship columns
      const hasGraphId = await this.knex.schema.hasColumn('contexts', 'graphId');
      const hasSessionId = await this.knex.schema.hasColumn('contexts', 'sessionId');

      this.logger.debug('Checking contexts table columns', {
        hasGraphId,
        hasSessionId,
      });

      if (!hasGraphId || !hasSessionId) {
        this.logger.info('Updating contexts table schema with graph relationships');

        await this.knex.schema.alterTable('contexts', (table) => {
          if (!hasGraphId) {
            table.string('graphId', 36).nullable();
            this.logger.debug('Adding graphId column (UUID) to contexts table');
          }
          if (!hasSessionId) {
            table.string('sessionId', 255).nullable();
            this.logger.debug('Adding sessionId column to contexts table');
          }
        });

        // Add indexes for new columns (only if column was just added)
        if (!hasGraphId) {
          await this.knex.schema.alterTable('contexts', (table) => {
            table.index('graphId');
          });
        }
        if (!hasSessionId) {
          await this.knex.schema.alterTable('contexts', (table) => {
            table.index('sessionId');
          });
        }

        this.logger.info('Contexts table updated with graph relationships');
        this.logger.debug('Contexts table schema updated successfully');
      }
    }

    await migrateContextJsonEnvelope(this.knex);

    // User-facing completion message
    this.logger.info('Database schema initialized');

    this.logger.debug('Database schema initialization completed', {
      tablesChecked: ['agents', 'tasks', 'memories', 'contexts'],
    });
  }

  async createAgent(data: AgentConfigInput): Promise<AgentConfig> {
    // User-facing info log
    this.logger.info(`Creating agent: ${data.name}`);

    this.logger.debug('Creating agent with data', {
      name: data.name,
      description: data.description || 'none',
      model: data.model || 'default',
      embeddingModel: data.embeddingModel || 'none',
      visionModel: data.visionModel || 'none',
      temperature: data.temperature || DEFAULT_DATABASE_CONFIG.defaultTemperature,
      maxTokens: data.maxTokens || DEFAULT_DATABASE_CONFIG.defaultMaxTokens,
      memory: !!data.memory,
      knowledge: !!data.knowledge,
      vision: !!data.vision,
      useTools: data.useTools !== false,
      autoContextCompression: !!data.autoContextCompression,
      debug: !!data.debug,
      hasSystemPrompt: !!data.systemPrompt,
    });

    // Prepare data for insertion with encryption
    const insertData = {
      id: this.generateUUID(),
      name: data.name,
      description: data.description,
      model: data.model,
      embeddingModel: data.embeddingModel,
      visionModel: data.visionModel,
      temperature: data.temperature,
      maxTokens: data.maxTokens,
      systemPrompt: data.systemPrompt,
      memory: data.memory || false,
      knowledge: data.knowledge || false,
      vision: data.vision || false,
      useTools: data.useTools !== undefined ? data.useTools : true,
      autoContextCompression: data.autoContextCompression || false,
      // Context compression options
      maxContextLength: data.maxContextLength,
      preserveLastN: data.preserveLastN,
      compressionRatio: data.compressionRatio,
      compressionStrategy: data.compressionStrategy,
      debug: data.debug || false,
    };

    // Remove undefined values before encryption
    const cleanedData = Object.fromEntries(
      Object.entries(insertData).filter(([, value]) => value !== undefined)
    ) as Record<string, string | number | boolean | null>;

    // Encrypt sensitive fields
    const encryptedData = await encryptSensitiveFields(cleanedData, 'agents');

    let agent: AgentDbRow | undefined;

    if (this.isSQLite()) {
      // SQLite doesn't support RETURNING clause reliably
      await this.knex('agents').insert(encryptedData);
      agent = await this.knex('agents').where({ id: insertData.id }).first();
    } else {
      const [insertedAgent] = await this.knex('agents').insert(encryptedData).returning('*');
      agent = insertedAgent as AgentDbRow;
    }

    if (!agent) {
      throw new Error(`Failed to create agent: ${data.name}`);
    }

    // Decrypt for response
    const decryptedAgent = await decryptSensitiveFields(
      agent as unknown as Record<string, string | number | boolean | null>,
      'agents'
    );
    const formattedAgent = this.formatAgent(
      toAgentDbRow(decryptedAgent as Record<string, unknown>)
    );

    // User-facing success message
    this.logger.info(`Agent created with ID: ${formattedAgent.id}`);

    this.logger.debug('Agent created successfully', {
      id: formattedAgent.id || 0,
      name: formattedAgent.name,
    });

    return formattedAgent;
  }

  async getAgent(id: string): Promise<AgentConfig | null> {
    this.logger.debug('Retrieving agent by ID', { id });

    const agent = await this.knex('agents').where({ id }).first();

    this.logger.debug('Agent retrieval by ID result', {
      id,
      found: !!agent,
      name: agent?.name,
    });

    if (!agent) return null;

    // Decrypt sensitive fields
    const decryptedAgent = await decryptSensitiveFields(
      agent as unknown as Record<string, string | number | boolean | null>,
      'agents'
    );
    return this.formatAgent(toAgentDbRow(decryptedAgent as Record<string, unknown>));
  }

  async getAgentByName(name: string): Promise<AgentConfig | null> {
    this.logger.debug('Retrieving agent by name', { name });

    const agent = await this.knex('agents').where({ name }).first();

    this.logger.debug('Agent retrieval by name result', {
      name,
      found: !!agent,
      id: agent?.id,
    });

    if (!agent) return null;

    // Decrypt sensitive fields
    const decryptedAgent = await decryptSensitiveFields(
      agent as unknown as Record<string, string | number | boolean | null>,
      'agents'
    );
    return this.formatAgent(toAgentDbRow(decryptedAgent as Record<string, unknown>));
  }

  async listAgents(): Promise<AgentConfig[]> {
    this.logger.debug('Listing all agents');

    const agents = await this.knex('agents').orderBy('id', 'desc');

    this.logger.debug('Agents list retrieved', {
      count: agents.length,
      names: agents.map((a) => a.name).slice(0, 10), // First 10 names
    });

    // Decrypt sensitive fields for each agent
    const decryptedAgents = await Promise.all(
      agents.map(async (agent) => {
        const decrypted = await decryptSensitiveFields(
          agent as unknown as Record<string, string | number | boolean | null>,
          'agents'
        );
        return this.formatAgent(toAgentDbRow(decrypted as Record<string, unknown>));
      })
    );

    return decryptedAgents;
  }

  async updateAgent(id: string, data: Partial<AgentConfig>): Promise<AgentConfig | null> {
    // User-facing info log
    this.logger.info(`Updating agent: ${id}`);

    this.logger.debug('Updating agent with data', {
      id,
      updateFields: Object.keys(data),
      fieldCount: Object.keys(data).length,
      hasSystemPrompt: !!data.systemPrompt,
    });

    const updateData: Partial<AgentDbRow> = {};
    const allowedFields = [
      'name',
      'description',
      'model',
      'embeddingModel',
      'visionModel',
      'temperature',
      'maxTokens',
      'systemPrompt',
      'memory',
      'knowledge',
      'vision',
      'useTools',
      'autoContextCompression',
      // Context compression options
      'maxContextLength',
      'preserveLastN',
      'compressionRatio',
      'compressionStrategy',
      'debug',
    ] as const;

    for (const field of allowedFields) {
      if (field in data) {
        // Type-safe field assignment
        switch (field) {
          case 'name':
            updateData.name = data.name;
            break;
          case 'description':
            updateData.description = data.description;
            break;
          case 'model':
            updateData.model = data.model;
            break;
          case 'embeddingModel':
            updateData.embeddingModel = data.embeddingModel;
            break;
          case 'visionModel':
            updateData.visionModel = data.visionModel;
            break;
          case 'temperature':
            updateData.temperature = data.temperature;
            break;
          case 'maxTokens':
            updateData.maxTokens = data.maxTokens;
            break;
          case 'systemPrompt':
            updateData.systemPrompt = data.systemPrompt;
            break;
          case 'memory':
            updateData.memory = data.memory ?? false;
            break;
          case 'knowledge':
            updateData.knowledge = data.knowledge ?? false;
            break;
          case 'vision':
            updateData.vision = data.vision ?? false;
            break;
          case 'useTools':
            updateData.useTools = data.useTools ?? false;
            break;
          case 'autoContextCompression':
            updateData.autoContextCompression = data.autoContextCompression ?? false;
            break;
          case 'maxContextLength':
            updateData.maxContextLength = data.maxContextLength;
            break;
          case 'preserveLastN':
            updateData.preserveLastN = data.preserveLastN;
            break;
          case 'compressionRatio':
            updateData.compressionRatio = data.compressionRatio;
            break;
          case 'compressionStrategy':
            updateData.compressionStrategy = data.compressionStrategy;
            break;
          case 'debug':
            updateData.debug = data.debug ?? false;
            break;
        }
      }
    }

    if (Object.keys(updateData).length === 0) {
      this.logger.debug('No update data provided, returning current agent', { id });
      return this.getAgent(id);
    }

    // Encrypt sensitive fields in update data
    // Convert Partial<AgentDbRow> to Record<string, string | number | boolean | null | undefined | Date>
    const updateDataForEncryption = Object.fromEntries(
      Object.entries(updateData).filter(([, value]) => value !== undefined)
    ) as Record<string, string | number | boolean | null | undefined | Date>;
    const encryptedUpdateData = {
      ...(await encryptSensitiveFields(updateDataForEncryption, 'agents')),
      updated_at: toTimestamp(this.knex),
    };

    let agent: AgentDbRow | undefined;

    if (this.isSQLite()) {
      // SQLite doesn't support RETURNING clause reliably
      const updatedCount = await this.knex('agents').where({ id }).update(encryptedUpdateData);

      if (updatedCount > 0) {
        agent = await this.knex('agents').where({ id }).first();
      }
    } else {
      const [updatedAgent] = await this.knex('agents')
        .where({ id })
        .update(encryptedUpdateData)
        .returning('*');
      agent = updatedAgent as AgentDbRow;
    }

    if (agent) {
      // Decrypt for response
      const decryptedAgent = await decryptSensitiveFields(
        agent as unknown as Record<string, string | number | boolean | null>,
        'agents'
      );
      const formattedAgent = this.formatAgent(
        toAgentDbRow(decryptedAgent as Record<string, unknown>)
      );

      // User-facing success message
      this.logger.info(`Agent ${id} updated successfully`);

      this.logger.debug('Agent updated successfully', {
        id: formattedAgent.id || 0,
        name: formattedAgent.name,
        updatedFieldCount: Object.keys(updateData).length,
      });

      return formattedAgent;
    }

    this.logger.debug('Agent update failed - agent not found', { id });
    return null;
  }

  async deleteAgent(id: string): Promise<boolean> {
    // User-facing info log
    this.logger.info(`Deleting agent: ${id}`);

    this.logger.debug('Deleting agent', { id });

    const deleted = await this.knex('agents').where({ id }).delete();

    const success = deleted > 0;

    if (success) {
      // User-facing success message
      this.logger.info(`Agent ${id} deleted successfully`);

      this.logger.debug('Agent deleted successfully', { id, deletedCount: deleted });
    } else {
      this.logger.debug('Agent deletion failed - agent not found', { id });
    }

    return success;
  }

  private formatAgent(agent: AgentDbRow): AgentConfig {
    return {
      id: agent.id,
      name: agent.name,
      description: agent.description,
      model: agent.model,
      embeddingModel: agent.embeddingModel,
      visionModel: agent.visionModel,
      temperature: agent.temperature,
      maxTokens: agent.maxTokens,
      systemPrompt: agent.systemPrompt,
      memory: Boolean(agent.memory), // Convert SQLite 0/1 to boolean
      knowledge: Boolean(agent.knowledge), // Convert SQLite 0/1 to boolean
      vision: Boolean(agent.vision), // Convert SQLite 0/1 to boolean
      useTools: Boolean(agent.useTools), // Convert SQLite 0/1 to boolean
      autoContextCompression: Boolean(agent.autoContextCompression), // Convert SQLite 0/1 to boolean
      // Context compression options
      maxContextLength: agent.maxContextLength,
      preserveLastN: agent.preserveLastN,
      compressionRatio: agent.compressionRatio,
      compressionStrategy: (() => {
        const validStrategies = ['summarize', 'selective', 'hybrid'] as const;
        const strategy = agent.compressionStrategy;
        return validStrategies.includes(strategy as (typeof validStrategies)[number])
          ? (strategy as (typeof validStrategies)[number])
          : undefined;
      })(),
      debug: Boolean(agent.debug), // Convert SQLite 0/1 to boolean
      createdAt: parseTimestamp(agent.created_at),
      updatedAt: parseTimestamp(agent.updated_at),
    };
  }
}

// Simple async mutex for protecting database initialization
class AsyncMutex {
  private locked = false;
  private queue: Array<() => void> = [];

  async acquire(): Promise<void> {
    if (!this.locked) {
      this.locked = true;
      return;
    }
    return new Promise<void>((resolve) => {
      this.queue.push(resolve);
    });
  }

  release(): void {
    const next = this.queue.shift();
    if (next) {
      next();
    } else {
      this.locked = false;
    }
  }
}

let database: Database | null = null;
// True when getDatabase() opened the database from DB_URL; false after an explicit initializeDatabase()
let databaseOpenedOnDemand = false;
let isInitializing: Promise<Database> | null = null;
const initMutex = new AsyncMutex();

export async function initializeDatabase(
  config: DatabaseConfig,
  logger?: Logger
): Promise<Database> {
  await initMutex.acquire();
  try {
    if (database) {
      const previous = database;
      database = null;
      await previous.disconnect();
    }

    const newDatabase = new Database(config, logger);
    try {
      await newDatabase.connect();
      await newDatabase.initialize();
      database = newDatabase;
      databaseOpenedOnDemand = false;
      return database;
    } catch (error) {
      // Cleanup: disconnect if connect succeeded but initialize failed
      await newDatabase.disconnect().catch((err) => {
        const initLogger = logger || getLogger();
        initLogger.warn('Failed to disconnect during cleanup', {
          error: err instanceof Error ? err.message : String(err),
        });
      });
      throw error;
    }
  } finally {
    initMutex.release();
  }
}

async function ensureDatabaseInitialized(): Promise<Database> {
  // Fast path: database already initialized
  if (database) {
    return database;
  }

  // Check if initialization is already in progress
  if (isInitializing) {
    return isInitializing;
  }

  await initMutex.acquire();
  // Track if we've already released the mutex to prevent double release
  let mutexReleased = false;

  try {
    // Double-check after acquiring lock
    if (database) {
      return database;
    }

    // Check again if initialization started while waiting for lock
    if (isInitializing) {
      // Release mutex before returning to avoid double release in finally
      initMutex.release();
      mutexReleased = true;
      return isInitializing;
    }

    // Try to initialize from environment variable or use default SQLite
    const dbUrl = process.env.DB_URL || 'sqlite://./astreus.db';

    // Start initialization with error handling
    const initPromise = (async () => {
      const newDatabase = new Database({ connectionString: dbUrl });
      try {
        await newDatabase.connect();
        await newDatabase.initialize();
        database = newDatabase;
        databaseOpenedOnDemand = true;
        return database;
      } catch (error) {
        await newDatabase.disconnect().catch((err) => {
          const ensureLogger = getLogger();
          ensureLogger.warn('Failed to disconnect during cleanup', {
            error: err instanceof Error ? err.message : String(err),
          });
        });
        throw error;
      }
    })();

    isInitializing = initPromise;

    try {
      const result = await initPromise;
      isInitializing = null;
      return result;
    } catch (error) {
      isInitializing = null;
      database = null;
      throw error;
    }
  } finally {
    // Only release mutex if not already released
    if (!mutexReleased) {
      initMutex.release();
    }
  }
}

export async function getDatabase(): Promise<Database> {
  return ensureDatabaseInitialized();
}

// Number of holders of the shared database: initialized agents plus agent loads in flight.
// The open pool keeps the process alive, so the last agent.destroy() closes it.
let databaseHolders = 0;

/** Mark the shared database as in use until the matching releaseDatabase(). */
export function retainDatabase(): void {
  databaseHolders++;
}

/** Drop one hold taken with retainDatabase(). Does not close the database by itself. */
export function releaseDatabase(): void {
  if (databaseHolders > 0) databaseHolders--;
}

/**
 * Close the shared database if nothing holds it any more and getDatabase() opened it from
 * DB_URL. The next getDatabase() call opens a fresh connection to the same DB_URL, so a later
 * Agent.create() keeps working. A database set up with initializeDatabase() belongs to its
 * caller, who closes it with disconnect(); it is never closed or swapped from here.
 */
export async function closeDatabaseIfUnused(): Promise<void> {
  if (databaseHolders > 0 || !database || !databaseOpenedOnDemand) return;
  // Wait for any initialization in progress and keep a new one from starting meanwhile.
  await initMutex.acquire();
  try {
    if (databaseHolders > 0 || !database || !databaseOpenedOnDemand) return;
    await database.disconnect();
  } finally {
    initMutex.release();
  }
}

export * from './types';
export * from './sensitive-fields';
export { ConnectionPoolManager, getPoolManager } from './knex';
export default getDatabase;
