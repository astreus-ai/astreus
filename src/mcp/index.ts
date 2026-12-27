import { spawn, ChildProcess, SpawnOptions } from 'child_process';
import { randomUUID } from 'crypto';
import { IAgentModule, IAgent } from '../agent/types';
import { MCPValue } from './types';
import {
  MCPServerConfig,
  MCPTool,
  MCPToolResult,
  MCPServerDefinition,
  MCPJsonSchema,
  MCPMessage,
} from './types';
import { MCPHttpConnection } from './http';
import { Logger } from '../logger/types';
import * as fs from 'fs';
import { ToolError } from '../errors';

// Default timeout for MCP tool calls (in milliseconds)
const DEFAULT_TOOL_CALL_TIMEOUT = 30000;
// Maximum number of MCP servers allowed
const MAX_MCP_SERVERS = 10;
// Maximum buffer size for stdout (10MB)
const MAX_BUFFER_SIZE = 10 * 1024 * 1024;

// A server started through npx may first have to download itself
const STARTUP_TIMEOUT = 60000;
const FORCE_KILL_DELAY = 5000;

export class MCP implements IAgentModule {
  readonly name = 'mcp';
  public processes: Map<string, ChildProcess> = new Map();
  public tools: Map<string, MCPTool> = new Map();
  public servers: Map<string, MCPServerConfig> = new Map();
  private logger: Logger;
  // Requests waiting for their reply, by message id
  private pendingRequests: Map<
    string,
    {
      serverName: string;
      resolve: (message: MCPMessage) => void;
      reject: (error: Error) => void;
      timeoutId: NodeJS.Timeout;
    }
  > = new Map();
  private remotes: Map<string, MCPHttpConnection> = new Map();
  private toolCallTimeout: number = DEFAULT_TOOL_CALL_TIMEOUT;
  private forceKillTimers: Map<number, NodeJS.Timeout> = new Map();

  constructor(private agent: IAgent) {
    this.logger = agent.logger;

    // User-facing info log
    this.logger.info('MCP module initialized');

    this.logger.debug('MCP module initialized', {
      agentId: agent.id,
      agentName: agent.name,
    });
  }

  async initialize(): Promise<void> {
    // User-facing info log
    this.logger.info('MCP module ready');

    this.logger.debug('MCP module initialization completed');
  }

  /**
   * Set the timeout for MCP tool calls
   * @param timeoutMs Timeout in milliseconds
   */
  setToolCallTimeout(timeoutMs: number): void {
    if (timeoutMs <= 0) {
      this.logger.warn('Invalid timeout value, using default');
      this.toolCallTimeout = DEFAULT_TOOL_CALL_TIMEOUT;
      return;
    }
    this.toolCallTimeout = timeoutMs;
    this.logger.debug('Tool call timeout set', { timeoutMs });
  }

  /**
   * Cleanup resources for a specific server
   * @param name Server name
   */
  private cleanupServerResources(name: string): void {
    // Fail the calls that wait for this server; the other servers are not affected
    this.rejectPendingRequests(`Server '${name}' crashed or was terminated`, name);

    // Remove process
    this.processes.delete(name);

    // Remove tools from this server
    for (const [toolName] of this.tools.entries()) {
      if (toolName.startsWith(`${name}:`)) {
        this.tools.delete(toolName);
      }
    }
  }

  private rejectPendingRequests(reason: string, serverName?: string): void {
    for (const [id, pending] of this.pendingRequests.entries()) {
      if (serverName !== undefined && pending.serverName !== serverName) continue;
      clearTimeout(pending.timeoutId);
      this.pendingRequests.delete(id);
      pending.reject(new Error(reason));
    }
  }

  /** Ask a process to stop, and kill it when it has not done so after a while. */
  private stopProcess(childProcess: ChildProcess): void {
    const { pid } = childProcess;
    childProcess.kill('SIGTERM');
    if (!pid || childProcess.exitCode !== null || childProcess.signalCode !== null) return;
    const timer = setTimeout(() => {
      this.forceKillTimers.delete(pid);
      childProcess.kill('SIGKILL');
    }, FORCE_KILL_DELAY);
    this.forceKillTimers.set(pid, timer);
    childProcess.once('exit', () => {
      clearTimeout(timer);
      this.forceKillTimers.delete(pid);
    });
  }

  /**
   * Cleanup all resources - call this before destroying the MCP instance
   */
  async cleanup(): Promise<void> {
    this.logger.info('Cleaning up MCP module');

    this.rejectPendingRequests('MCP cleanup - call cancelled');

    for (const remote of this.remotes.values()) remote.close();
    this.remotes.clear();

    // Stop all processes and wait for them to exit
    const exitPromises = [...this.processes.entries()].map(
      ([name, proc]) =>
        new Promise<void>((resolve) => {
          this.logger.debug('Killing MCP server process during cleanup', {
            name,
            pid: proc.pid ?? 0,
          });
          if (!proc.pid || proc.exitCode !== null || proc.signalCode !== null) {
            resolve();
            return;
          }
          proc.once('exit', () => resolve());
          this.stopProcess(proc);
        })
    );

    // Wait for all processes to exit (with a maximum timeout). Clear the timer afterwards so
    // a finished cleanup does not keep the process alive for the rest of the 10 seconds.
    let maxWaitTimer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        Promise.all(exitPromises),
        new Promise<void>((resolve) => {
          maxWaitTimer = setTimeout(resolve, 10000); // 10 second max wait
        }),
      ]);
    } finally {
      clearTimeout(maxWaitTimer);
    }

    this.processes.clear();
    this.tools.clear();
    this.servers.clear();

    this.logger.info('MCP module cleanup completed');
  }

  /**
   * Alias for cleanup() - for consistent destroy() method naming across modules
   */
  async destroy(): Promise<void> {
    return this.cleanup();
  }

  public async startMCPServer(name: string, config: MCPServerConfig): Promise<void> {
    // User-facing info log
    this.logger.info(`Starting MCP server: ${name}`);

    this.logger.debug('Starting MCP server', {
      name,
      command: config.command ?? 'none',
      hasArgs: !!config.args?.length,
      hasUrl: !!config.url,
      hasCwd: !!config.cwd,
      hasEnv: !!config.env,
    });

    if (config.url) {
      const remote = new MCPHttpConnection(config.url, config.headers);
      this.remotes.set(name, remote);
      await this.connect(name);
      return;
    }

    if (!config.command) {
      this.logger.debug('No command provided for MCP server', { name });
      return;
    }

    // Validate command and args to prevent command injection
    if (typeof config.command !== 'string' || config.command.trim() === '') {
      this.logger.error(`Invalid command for MCP server: ${name}`);
      this.logger.debug('MCP server command validation failed', {
        name,
        command: config.command,
        commandType: typeof config.command,
      });
      throw new Error(
        `Invalid command for MCP server '${name}': command must be a non-empty string`
      );
    }

    // Strict command validation - only allow absolute paths or simple command names
    const command = config.command.trim();
    const isAbsolutePath = command.startsWith('/');
    const isSimpleCommand = /^[a-zA-Z0-9_-]+$/.test(command);

    if (!isAbsolutePath && !isSimpleCommand) {
      this.logger.error(`Unsafe command for MCP server: ${name}`);
      this.logger.debug(
        'MCP server command validation failed - not absolute path or simple command',
        {
          name,
          command,
          isAbsolutePath,
          isSimpleCommand,
        }
      );
      throw new Error(
        `Invalid command for MCP server '${name}': command must be an absolute path or simple command name`
      );
    }

    // For absolute paths, ensure they exist and are executable
    if (isAbsolutePath) {
      try {
        const stats = fs.statSync(command);
        if (!stats.isFile()) {
          throw new Error(`Command is not a file: ${command}`);
        }
        // Check if file is executable (basic check)
        fs.accessSync(command, fs.constants.F_OK | fs.constants.X_OK);
      } catch (error) {
        this.logger.error(`Command file validation failed for MCP server: ${name}`);
        this.logger.debug('MCP server command file validation failed', {
          name,
          command,
          error: error instanceof Error ? error.message : String(error),
        });
        throw new Error(
          `Invalid command file for MCP server '${name}': ${error instanceof Error ? error.message : 'file access error'}`
        );
      }
    }

    // Validate args array
    const args = config.args ?? [];
    if (!Array.isArray(args)) {
      this.logger.error(`Invalid args for MCP server: ${name}`);
      this.logger.debug('MCP server args validation failed', {
        name,
        args,
        argsType: typeof args,
      });
      throw new Error(`Invalid args for MCP server '${name}': args must be an array`);
    }

    // Validate each argument to prevent injection
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (typeof arg !== 'string') {
        this.logger.error(`Invalid argument for MCP server: ${name}`);
        this.logger.debug('MCP server argument validation failed', {
          name,
          invalidArg: arg,
          argType: typeof arg,
          argIndex: i,
        });
        throw new Error(`Invalid argument for MCP server '${name}': all arguments must be strings`);
      }

      // Check for dangerous patterns in arguments
      // Only block specific dangerous options/patterns, allow normal CLI args
      const dangerousPatterns = [
        /[;&|`$(){}[\]]/, // Shell metacharacters
        /\.\./, // Directory traversal
        /\/etc\/|\/proc\/|\/sys\//, // System directories
      ];

      // Dangerous command-line options that could lead to code execution
      const dangerousOptions = [
        '--eval',
        '-e', // Node.js eval
        '--exec', // Execute command
        '--import', // Dynamic import (Node.js)
        '-c', // Python/Ruby command execution
        '--command', // Shell command execution
      ];

      for (const pattern of dangerousPatterns) {
        if (pattern.test(arg)) {
          this.logger.error(`Dangerous argument detected for MCP server: ${name}`);
          this.logger.debug('MCP server dangerous argument detected', {
            name,
            arg: arg.slice(0, 50), // Truncate for logging
            argIndex: i,
            pattern: pattern.toString(),
          });
          throw new Error(
            `Dangerous argument for MCP server '${name}': argument contains unsafe characters or patterns`
          );
        }
      }

      // Check for dangerous options (case-insensitive for options, exact match for values)
      const lowerArg = arg.toLowerCase();
      for (const dangerousOpt of dangerousOptions) {
        if (lowerArg === dangerousOpt || lowerArg.startsWith(`${dangerousOpt}=`)) {
          this.logger.error(`Dangerous option detected for MCP server: ${name}`);
          this.logger.debug('MCP server dangerous option detected', {
            name,
            arg: arg.slice(0, 50),
            argIndex: i,
            matchedOption: dangerousOpt,
          });
          throw new Error(
            `Dangerous argument for MCP server '${name}': option '${dangerousOpt}' is not allowed`
          );
        }
      }

      // Limit argument length to prevent buffer overflow attacks
      if (arg.length > 1000) {
        this.logger.error(`Argument too long for MCP server: ${name}`);
        this.logger.debug('MCP server argument too long', {
          name,
          argIndex: i,
          argLength: arg.length,
          maxLength: 1000,
        });
        throw new Error(
          `Argument too long for MCP server '${name}': maximum length is 1000 characters`
        );
      }
    }

    // Validate environment variables to prevent injection
    if (config.env) {
      for (const [key, value] of Object.entries(config.env)) {
        // Validate environment variable key
        if (!/^[A-Z_][A-Z0-9_]*$/i.test(key)) {
          this.logger.error(`Invalid environment variable key for MCP server: ${name}`);
          this.logger.debug('MCP server environment variable key validation failed', {
            name,
            envKey: key,
          });
          throw new Error(
            `Invalid environment variable key for MCP server '${name}': '${key}' contains invalid characters`
          );
        }

        // Validate environment variable value
        if (typeof value !== 'string' && value !== undefined) {
          this.logger.error(`Invalid environment variable value for MCP server: ${name}`);
          this.logger.debug('MCP server environment variable value validation failed', {
            name,
            envKey: key,
            valueType: typeof value,
          });
          throw new Error(
            `Invalid environment variable value for MCP server '${name}': '${key}' must be a string`
          );
        }

        // Check for dangerous patterns in environment values
        if (value && typeof value === 'string') {
          if (value.includes('\x00') || value.length > 10000) {
            this.logger.error(`Dangerous environment variable value for MCP server: ${name}`);
            this.logger.debug('MCP server dangerous environment variable detected', {
              name,
              envKey: key,
              valueLength: value.length,
            });
            throw new Error(
              `Dangerous environment variable value for MCP server '${name}': '${key}' contains unsafe content`
            );
          }
        }
      }
    }

    // Use process.env by default, only override if explicitly provided
    const envVars = config.env ? { ...process.env, ...config.env } : process.env;

    // Check process limits to prevent resource exhaustion
    if (this.processes.size >= MAX_MCP_SERVERS) {
      this.logger.error(`Too many MCP servers running for agent: ${this.agent.name}`);
      this.logger.debug('MCP server limit reached', {
        name,
        currentProcesses: this.processes.size,
        maxProcesses: MAX_MCP_SERVERS,
        agentId: this.agent.id,
      });
      throw new Error(
        `Cannot start MCP server '${name}': maximum number of MCP servers (${MAX_MCP_SERVERS}) reached`
      );
    }

    this.logger.debug('Spawning MCP server process', {
      name,
      command: config.command,
      argCount: args.length,
      cwd: config.cwd ?? 'default',
      hasCustomEnv: !!config.env,
    });

    let childProcess: ChildProcess;
    try {
      const spawnOptions: SpawnOptions = {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: envVars,
        cwd: config.cwd,
        detached: false, // Prevent process from becoming session leader
      };

      childProcess = spawn(config.command, args, spawnOptions);
    } catch (spawnError) {
      this.logger.error(`Failed to spawn MCP server process: ${name}`);
      this.logger.debug('MCP server spawn error', {
        name,
        error: spawnError instanceof Error ? spawnError.message : String(spawnError),
      });
      throw new Error(
        `Failed to spawn MCP server '${name}': ${spawnError instanceof Error ? spawnError.message : String(spawnError)}`
      );
    }

    // A missing command is reported through this event. Without a listener it would end the
    // whole application, so attach it before anything can throw.
    const started = new Promise<void>((resolve, reject) => {
      childProcess.once('spawn', resolve);
      childProcess.on('error', (error) => {
        this.logger.error(`MCP server error: ${name}`);
        this.logger.debug('MCP server process error', {
          serverName: name,
          error: error.message,
          hasStack: !!error.stack,
        });
        reject(new Error(`MCP server '${name}' failed to start: ${error.message}`));
        if (this.processes.get(name) === childProcess) this.cleanupServerResources(name);
      });
    });
    // Writing to a server that has just exited fails here; its exit is handled below
    childProcess.stdin?.on('error', (error) => {
      this.logger.debug('MCP server stdin error', { serverName: name, error: error.message });
    });

    let buffer = '';
    const stdout = childProcess.stdout;
    if (stdout) {
      stdout.setEncoding('utf8');
      stdout.on('data', (data: string) => {
        buffer += data;

        // Prevent buffer overflow by truncating if it exceeds the limit
        if (buffer.length > MAX_BUFFER_SIZE) {
          const originalLength = buffer.length;
          const truncatedBytes = originalLength - MAX_BUFFER_SIZE;
          buffer = buffer.slice(-MAX_BUFFER_SIZE);
          this.logger.warn(
            `MCP buffer truncated due to size limit for server: ${name}. Discarded ${truncatedBytes} bytes (${(truncatedBytes / 1024 / 1024).toFixed(2)} MB). This may indicate the server is producing excessive output or malformed JSON.`
          );
          this.logger.debug('MCP buffer truncation details', {
            serverName: name,
            originalLength,
            truncatedBytes,
            maxBufferSize: MAX_BUFFER_SIZE,
            retainedLength: buffer.length,
          });
        }

        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          if (line.trim()) {
            try {
              const message = JSON.parse(line);
              this.logger.debug('Received MCP message', {
                serverName: name,
                method: message.method,
                id: message.id,
                hasResult: !!message.result,
              });
              this.handleMessage(name, message);
            } catch (error) {
              this.logger.debug('Failed to parse MCP message', {
                serverName: name,
                line,
                error: error instanceof Error ? error.message : String(error),
              });
            }
          }
        }
      });
    } else {
      this.logger.warn(`MCP server '${name}' has no stdout - communication may be limited`);
    }

    const stderr = childProcess.stderr;
    if (stderr) {
      stderr.on('data', (data: Buffer) => {
        const stderrOutput = data.toString().trim();
        this.logger.error(`MCP server stderr (${name}): ${stderrOutput}`);
        this.logger.debug('MCP server stderr', {
          serverName: name,
          stderr: stderrOutput,
        });
      });
    }

    childProcess.on('exit', (code, signal) => {
      this.logger.info(`MCP server exited: ${name}`);
      this.logger.debug('MCP server process exit', {
        serverName: name,
        exitCode: code ?? null,
        signal: signal ?? null,
      });
      // A server added again under this name has its own process and stays untouched
      if (this.processes.get(name) === childProcess) this.cleanupServerResources(name);
    });

    this.processes.set(name, childProcess);
    await started;

    // User-facing success message
    this.logger.info(`MCP server started: ${name}`);

    this.logger.debug('MCP server process started', {
      name,
      pid: childProcess.pid ?? 0,
      processCount: this.processes.size,
    });

    await this.connect(name);
  }

  /**
   * MCP handshake: initialize, confirm, then load the tools. The server is ready to use when
   * this resolves; when it fails, nothing of the server is left behind.
   */
  private async connect(name: string): Promise<void> {
    try {
      const { error } = await this.request(
        name,
        'initialize',
        {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'astreus', version: '1.0.0' },
        },
        STARTUP_TIMEOUT
      );
      if (error) throw new Error(error.message);
      await this.notify(name, 'notifications/initialized');

      let cursor: MCPValue | undefined;
      do {
        const reply = await this.request(
          name,
          'tools/list',
          cursor === undefined ? undefined : { cursor },
          STARTUP_TIMEOUT
        );
        // A server that offers only resources or prompts does not know this method
        if (reply.error) {
          this.logger.debug('MCP server lists no tools', { name, error: reply.error.message });
          break;
        }
        this.registerTools(name, reply.result?.tools ?? []);
        cursor = reply.result?.nextCursor || undefined;
      } while (cursor !== undefined);
    } catch (error) {
      const childProcess = this.processes.get(name);
      this.remotes.get(name)?.close();
      this.remotes.delete(name);
      this.cleanupServerResources(name);
      if (childProcess) this.stopProcess(childProcess);
      throw new Error(
        `MCP server '${name}' could not be initialized: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  /** Send a request and wait for its reply. Rejects on a timeout or when the server is gone. */
  private request(
    serverName: string,
    method: string,
    params: Record<string, MCPValue> | undefined,
    timeoutMs: number
  ): Promise<MCPMessage> {
    const remote = this.remotes.get(serverName);
    if (remote) return remote.request(method, params, timeoutMs);

    return new Promise((resolve, reject) => {
      if (!this.processes.get(serverName)?.stdin?.writable) {
        reject(new Error(`Server '${serverName}' is not available`));
        return;
      }
      const id = randomUUID();
      const timeoutId = setTimeout(() => {
        this.pendingRequests.delete(id);
        reject(new DOMException(`${method} timed out after ${timeoutMs}ms`, 'TimeoutError'));
      }, timeoutMs);
      this.pendingRequests.set(id, { serverName, resolve, reject, timeoutId });
      this.sendToServer(serverName, { jsonrpc: '2.0', id, method, params });
    });
  }

  private async notify(serverName: string, method: string): Promise<void> {
    const remote = this.remotes.get(serverName);
    if (remote) await remote.notify(method, STARTUP_TIMEOUT);
    else this.sendToServer(serverName, { jsonrpc: '2.0', method });
  }

  private registerTools(serverName: string, tools: MCPTool[]): void {
    this.logger.info(`Discovered ${tools.length} tools from ${serverName}`);
    for (const tool of tools) {
      this.tools.set(`${serverName}:${tool.name}`, tool);
      this.logger.debug('Registered MCP tool', { serverName, toolName: tool.name });
    }
  }

  public handleMessage(serverName: string, message: MCPMessage): void {
    this.logger.debug(
      `Received MCP message from ${serverName}: method=${message.method}, id=${message.id}`
    );
    this.logger.debug('Full MCP message', { serverName, message: JSON.stringify(message) });

    const pending =
      typeof message.id === 'string' ? this.pendingRequests.get(message.id) : undefined;
    if (pending?.serverName === serverName && !message.method) {
      clearTimeout(pending.timeoutId);
      this.pendingRequests.delete(String(message.id));
      pending.resolve(message);
      return;
    }

    // The server may check that this client is alive; it expects an answer
    if (message.method === 'ping' && message.id !== undefined) {
      this.sendToServer(serverName, { jsonrpc: '2.0', id: message.id, result: {} });
    }
  }

  public sendToServer(name: string, message: MCPMessage): void {
    const childProcess = this.processes.get(name);
    if (childProcess?.stdin) {
      this.logger.debug(`Sending to ${name}: ${message.method} (id: ${message.id})`);
      this.logger.debug('Sending message to MCP server', {
        serverName: name,
        method: message.method ?? 'unknown',
        id: message.id ?? 0,
        hasParams: !!message.params,
        message: JSON.stringify(message),
      });
      childProcess.stdin.write(JSON.stringify(message) + '\n');
    } else {
      this.logger.error(`Cannot send message to ${name} - MCP server not available`);
      this.logger.debug('Cannot send message - MCP server not available', {
        serverName: name,
        method: message.method ?? 'unknown',
        processExists: !!childProcess,
        hasStdin: !!childProcess?.stdin,
      });
    }
  }

  getMCPTools(): MCPTool[] {
    const tools = Array.from(this.tools.values());

    this.logger.debug(
      `MCP has ${tools.length} tools available: ${tools.map((t) => t.name).join(', ')}`
    );
    this.logger.debug('Retrieved MCP tools', {
      toolCount: tools.length,
      toolNames: tools.map((t) => t.name),
    });

    return tools;
  }

  /**
   * Validate a server definition before adding it
   * @param serverDef The server definition to validate
   * @throws Error if the server definition is invalid
   */
  private validateServerDefinition(serverDef: MCPServerDefinition): void {
    // Validate name
    if (!serverDef.name || typeof serverDef.name !== 'string') {
      throw new Error('Server definition must have a valid name');
    }

    if (serverDef.name.trim() === '') {
      throw new Error('Server name cannot be empty');
    }

    // Check for invalid characters in name
    if (!/^[a-zA-Z0-9_-]+$/.test(serverDef.name)) {
      throw new Error(
        `Server name '${serverDef.name}' contains invalid characters. Use only alphanumeric, underscore, and dash.`
      );
    }

    // Must have either command or url
    if (!serverDef.command && !serverDef.url) {
      throw new Error(`Server '${serverDef.name}' must have either a command or url`);
    }

    // Cannot have both command and url
    if (serverDef.command && serverDef.url) {
      throw new Error(`Server '${serverDef.name}' cannot have both command and url`);
    }

    // Validate url format if provided
    if (serverDef.url) {
      try {
        new URL(serverDef.url);
      } catch {
        throw new Error(`Server '${serverDef.name}' has invalid URL: ${serverDef.url}`);
      }
    }

    // Check for duplicate server names
    if (this.servers.has(serverDef.name)) {
      throw new Error(`Server '${serverDef.name}' already exists`);
    }
  }

  // Framework-style: Add single MCP server
  async addMCPServer(serverDef: MCPServerDefinition): Promise<void> {
    // Validate server definition first
    this.validateServerDefinition(serverDef);

    // User-facing info log
    this.logger.info(`Adding MCP server: ${serverDef.name}`);

    this.logger.debug('Adding MCP server definition', {
      name: serverDef.name,
      command: serverDef.command ?? 'none',
      hasArgs: !!serverDef.args?.length,
      hasUrl: !!serverDef.url,
      hasCwd: !!serverDef.cwd,
      hasEnv: !!serverDef.env,
    });

    const config: MCPServerConfig = {
      command: serverDef.command,
      args: serverDef.args,
      env: serverDef.env,
      url: serverDef.url,
      headers: serverDef.headers,
      cwd: serverDef.cwd,
    };

    this.servers.set(serverDef.name, config);

    try {
      await this.startMCPServer(serverDef.name, config);
    } catch (error) {
      // Rollback on failure
      this.servers.delete(serverDef.name);
      throw error;
    }

    // User-facing success message
    this.logger.info(`MCP server added: ${serverDef.name}`);

    this.logger.debug('MCP server added successfully', {
      name: serverDef.name,
      totalServers: this.servers.size,
    });
  }

  // Framework-style: Add multiple servers from array
  async addMCPServers(servers: MCPServerDefinition[]): Promise<void> {
    // User-facing info log
    this.logger.info(`Adding ${servers.length} MCP servers`);

    this.logger.debug('Adding multiple MCP servers', {
      serverCount: servers.length,
      serverNames: servers.map((s) => s.name),
    });

    for (const serverDef of servers) {
      await this.addMCPServer(serverDef);
    }

    // User-facing success message
    this.logger.info(`Added ${servers.length} MCP servers`);

    this.logger.debug('Multiple MCP servers added successfully', {
      addedCount: servers.length,
      totalServers: this.servers.size,
    });
  }

  // Framework-style: Remove runtime server
  removeMCPServer(name: string): void {
    // User-facing info log
    this.logger.info(`Removing MCP server: ${name}`);

    this.logger.debug('Removing MCP server', {
      name,
      hasProcess: this.processes.has(name),
      hasServerConfig: this.servers.has(name),
    });

    const childProcess = this.processes.get(name);
    const removedTools = [...this.tools.keys()].filter((tool) => tool.startsWith(`${name}:`));
    this.remotes.get(name)?.close();
    this.remotes.delete(name);
    this.servers.delete(name);
    this.cleanupServerResources(name);
    if (childProcess) this.stopProcess(childProcess);

    // User-facing success message
    this.logger.info(`MCP server removed: ${name}`);

    this.logger.debug('MCP server removed successfully', {
      name,
      removedTools,
      remainingServers: this.servers.size,
      remainingTools: this.tools.size,
    });
  }

  /**
   * Validate MCP tool parameters against inputSchema (JSON Schema)
   * @param tool The MCP tool definition
   * @param args The arguments to validate
   * @returns Error message if validation fails, null if successful
   */
  private validateMCPToolParameters(tool: MCPTool, args: Record<string, MCPValue>): string | null {
    const schema = tool.inputSchema;

    if (!schema || !schema.properties) {
      // No schema defined, skip validation
      return null;
    }

    this.logger.debug('Validating MCP tool parameters', {
      toolName: tool.name,
      expectedParams: Object.keys(schema.properties || {}),
      providedParams: Object.keys(args),
      requiredParams: schema.required || [],
    });

    // Check required parameters
    if (schema.required && Array.isArray(schema.required)) {
      for (const requiredParam of schema.required) {
        if (args[requiredParam] === undefined || args[requiredParam] === null) {
          this.logger.debug('Required MCP parameter missing', {
            toolName: tool.name,
            paramName: requiredParam,
          });
          return `Required parameter '${requiredParam}' is missing`;
        }
      }
    }

    // Validate parameter types against schema
    for (const [paramName, paramValue] of Object.entries(args)) {
      const paramSchema = schema.properties?.[paramName];

      if (!paramSchema) {
        // Unknown parameter - log warning but allow (some tools accept additional params)
        this.logger.debug('Unknown parameter provided to MCP tool', {
          toolName: tool.name,
          paramName,
        });
        continue;
      }

      const typeError = this.validateMCPParameterType(paramValue, paramSchema, paramName);
      if (typeError) {
        return typeError;
      }
    }

    this.logger.debug('MCP tool parameter validation successful', {
      toolName: tool.name,
      validatedParams: Object.keys(args).length,
    });

    return null;
  }

  /**
   * Validate a single parameter value against its JSON schema
   */
  private validateMCPParameterType(
    value: MCPValue,
    schema: MCPJsonSchema,
    paramName: string
  ): string | null {
    if (value === null) {
      // null is generally allowed unless schema explicitly forbids it
      return null;
    }

    const expectedType = schema.type;
    const actualType = Array.isArray(value) ? 'array' : typeof value;

    switch (expectedType) {
      case 'string':
        if (typeof value !== 'string') {
          return `Parameter '${paramName}' expected string, got ${actualType}`;
        }
        // Validate enum if present
        if (schema.enum && !schema.enum.includes(value)) {
          return `Parameter '${paramName}' must be one of: ${schema.enum.join(', ')}`;
        }
        break;
      case 'number':
      case 'integer':
        if (typeof value !== 'number') {
          return `Parameter '${paramName}' expected ${expectedType}, got ${actualType}`;
        }
        if (expectedType === 'integer' && !Number.isInteger(value)) {
          return `Parameter '${paramName}' expected integer, got float`;
        }
        break;
      case 'boolean':
        if (typeof value !== 'boolean') {
          return `Parameter '${paramName}' expected boolean, got ${actualType}`;
        }
        break;
      case 'array':
        if (!Array.isArray(value)) {
          return `Parameter '${paramName}' expected array, got ${actualType}`;
        }
        // Validate array items if schema.items is defined
        if (schema.items && Array.isArray(value)) {
          for (let i = 0; i < value.length; i++) {
            const itemError = this.validateMCPParameterType(
              value[i] as MCPValue,
              schema.items,
              `${paramName}[${i}]`
            );
            if (itemError) {
              return itemError;
            }
          }
        }
        break;
      case 'object':
        if (typeof value !== 'object' || Array.isArray(value)) {
          return `Parameter '${paramName}' expected object, got ${actualType}`;
        }
        // Validate nested properties if defined
        if (schema.properties && typeof value === 'object' && value !== null) {
          const objValue = value as Record<string, MCPValue>;
          for (const [nestedKey, nestedSchema] of Object.entries(schema.properties)) {
            if (objValue[nestedKey] !== undefined) {
              const nestedError = this.validateMCPParameterType(
                objValue[nestedKey],
                nestedSchema,
                `${paramName}.${nestedKey}`
              );
              if (nestedError) {
                return nestedError;
              }
            }
          }
        }
        break;
      default:
        // Unknown type, skip validation
        break;
    }

    return null;
  }

  async callMCPTool(toolName: string, args: Record<string, MCPValue>): Promise<MCPToolResult> {
    // Handle both formats: "tool_name" and "server:tool_name"
    let serverName: string;
    let actualToolName: string;
    let toolKey: string;

    if (toolName.includes(':')) {
      [serverName, actualToolName] = toolName.split(':');
      toolKey = toolName;
    } else {
      // Find all tools with this name across servers
      const matchingTools = Array.from(this.tools.keys()).filter((key) =>
        key.endsWith(`:${toolName}`)
      );

      if (matchingTools.length === 0) {
        // Create normalized ToolError for consistent error handling
        const toolError = new ToolError(
          `MCP tool '${toolName}' not found`,
          toolName,
          'mcp',
          'not_found',
          false
        );
        this.logger.error(`MCP tool not found: ${toolName}`, toolError);
        this.logger.debug('MCP tool not found', {
          requestedTool: toolName,
          availableTools: Array.from(this.tools.keys()),
        });
        return { content: [{ type: 'text', text: toolError.message }], isError: true };
      }

      if (matchingTools.length > 1) {
        // Multiple tools with same name - warn and use deterministic selection (alphabetical)
        matchingTools.sort();
        this.logger.warn(
          `MCP tool name '${toolName}' is ambiguous - found in ${matchingTools.length} servers: ${matchingTools.join(', ')}. Using '${matchingTools[0]}' (alphabetically first). Consider using full name with server prefix.`
        );
        this.logger.debug('MCP tool name ambiguity detected', {
          requestedTool: toolName,
          matchingTools,
          selectedTool: matchingTools[0],
        });
      }

      toolKey = matchingTools[0];
      [serverName, actualToolName] = toolKey.split(':');
    }

    // Get tool definition for validation
    const tool = this.tools.get(toolKey);
    if (tool) {
      // Validate parameters against inputSchema
      const validationError = this.validateMCPToolParameters(tool, args);
      if (validationError) {
        // Create normalized ToolError for validation failures
        const toolError = new ToolError(
          `MCP tool '${actualToolName}' validation failed: ${validationError}`,
          actualToolName,
          'mcp',
          'validation',
          true // Validation errors are recoverable - LLM can try with correct parameters
        );
        this.logger.error(`MCP tool parameter validation failed: ${actualToolName}`, toolError);
        this.logger.debug('MCP tool parameter validation error', {
          toolName: actualToolName,
          serverName,
          validationError,
          providedArgs: Object.keys(args),
        });
        return { content: [{ type: 'text', text: toolError.message }], isError: true };
      }
    }

    // User-facing info log
    this.logger.debug(`Calling MCP tool: ${actualToolName} on ${serverName}`);

    this.logger.debug('Calling MCP tool', {
      fullToolName: toolName,
      serverName,
      actualToolName,
      args: Object.keys(args),
      argCount: Object.keys(args).length,
    });

    // Check if server exists (either from config or runtime)
    if (!this.processes.has(serverName) && !this.remotes.has(serverName)) {
      this.logger.debug('MCP server not running, attempting to start', { serverName });

      // Try to start server if it exists
      const serverConfig = this.servers.get(serverName);
      if (serverConfig) {
        await this.startMCPServer(serverName, serverConfig);
      } else {
        // Create normalized ToolError for server not found
        const toolError = new ToolError(
          `MCP server '${serverName}' not found for tool '${actualToolName}'`,
          actualToolName,
          'mcp',
          'not_found',
          false
        );
        this.logger.error(`MCP server not found: ${serverName}`, toolError);
        this.logger.debug('MCP server not found in configuration', {
          serverName,
          availableServers: Array.from(this.servers.keys()),
        });
        return { content: [{ type: 'text', text: toolError.message }], isError: true };
      }
    }

    try {
      const { result, error } = await this.request(
        serverName,
        'tools/call',
        { name: actualToolName, arguments: args },
        this.toolCallTimeout
      );
      if (error) {
        this.logger.error(`MCP tool call failed: ${actualToolName}`);
        return { content: [{ type: 'text', text: error.message }], isError: true };
      }
      if (!Array.isArray(result?.content)) {
        return { content: [{ type: 'text', text: 'No result' }] };
      }
      this.logger.debug('MCP tool call successful', { serverName, actualToolName });
      return result as unknown as MCPToolResult;
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      // Create normalized ToolError; both cases are recoverable, the model can try again
      const toolError = new ToolError(
        timedOut
          ? `MCP tool '${actualToolName}' timed out after ${this.toolCallTimeout}ms`
          : `MCP tool '${actualToolName}' failed: ${error instanceof Error ? error.message : String(error)}`,
        actualToolName,
        'mcp',
        timedOut ? 'timeout' : 'execution',
        true
      );
      this.logger.error(`MCP tool call failed: ${actualToolName}`, toolError);
      return { content: [{ type: 'text', text: toolError.message }], isError: true };
    }
  }
}

// Agent-based MCP instances - each agent gets its own MCP instance
const mcpInstances = new Map<string, MCP>();

/**
 * Get or create an MCP instance for a specific agent.
 * Each agent has its own isolated MCP instance to prevent cross-contamination.
 * @param agent The agent to get the MCP instance for (required)
 * @returns The MCP instance for the agent
 */
export function getMCP(agent?: IAgent): MCP {
  if (!agent) {
    throw new Error('Agent is required to get MCP instance');
  }
  const agentId = agent.id;
  let instance = mcpInstances.get(agentId);
  if (!instance) {
    instance = new MCP(agent);
    mcpInstances.set(agentId, instance);
  }
  return instance;
}

/**
 * Reset the MCP instance for a specific agent - cleans up all resources
 * @param agentId The agent ID to reset MCP for. If not provided, resets all instances.
 */
export async function resetMCPInstance(agentId?: string): Promise<void> {
  if (agentId) {
    const instance = mcpInstances.get(agentId);
    if (instance) {
      await instance.cleanup();
      mcpInstances.delete(agentId);
    }
  } else {
    // Reset all instances
    for (const [id, instance] of mcpInstances.entries()) {
      await instance.cleanup();
      mcpInstances.delete(id);
    }
  }
}

/**
 * Cleanup MCP instance for a specific agent
 * @param agentId The agent ID to cleanup MCP for
 */
export async function cleanupMCPForAgent(agentId: string): Promise<void> {
  const mcp = mcpInstances.get(agentId);
  if (mcp) {
    // Wait for async cleanup to complete properly
    try {
      await mcp.cleanup?.();
    } catch {
      // Ignore cleanup errors during destruction
    }
    mcpInstances.delete(agentId);
  }
}

export * from './types';
