import { Agent } from '../agent';
import type { IAgent } from '../agent/types';
import { MetadataObject } from '../types';

/**
 * Primitive values that can be returned as node results
 */
export type GraphResultPrimitive = string | number | boolean | null | Date;

/**
 * Complex result data that can contain primitives, arrays, or nested objects
 */
export type GraphResultValue =
  | GraphResultPrimitive
  | GraphResultPrimitive[]
  | { [key: string]: GraphResultValue };

export type GraphNodeType = 'agent' | 'task';
export type GraphExecutionStatus = 'idle' | 'running' | 'completed' | 'failed' | 'paused';

/**
 * Token usage statistics for a node
 */
export interface NodeUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  contextTokens?: number; // Tokens used for context/memory loading
  model?: string;
  cost?: number; // Optional cost calculation
}

export interface GraphNode {
  id: string; // UUID
  type: GraphNodeType;
  name: string;
  description?: string;

  // Agent node properties
  agentId?: string; // UUID
  agent?: Agent;

  // Task node properties
  prompt?: string;
  model?: string;
  stream?: boolean;
  taskId?: string; // UUID - ID of the task created during execution

  // Sub-agent delegation properties
  useSubAgents?: boolean; // Whether this node should use sub-agents
  subAgentDelegation?: 'auto' | 'manual' | 'sequential'; // Delegation strategy
  subAgentCoordination?: 'parallel' | 'sequential'; // Coordination pattern

  // Execution properties
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped' | 'scheduled';
  priority: number;
  dependencies: string[]; // Node IDs that must complete first

  // Scheduling properties
  schedule?: string; // Simple schedule string (e.g., 'daily@07:00')

  // Results
  result?: GraphResultValue;
  error?: string;

  // Usage tracking
  usage?: NodeUsage;

  // Metadata
  metadata?: MetadataObject;
  createdAt: Date;
  updatedAt: Date;
}

export interface GraphEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  condition?: string;
  metadata?: MetadataObject;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Graph-level usage statistics
 */
export interface GraphUsage {
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;
  totalContextTokens: number;
  totalCost?: number; // Available only when every executed task has a known cost
  nodeUsages: Record<string, NodeUsage>; // Node ID -> usage mapping
  modelsUsed: string[]; // List of models used
}

export interface GraphConfig {
  id?: string; // UUID
  name: string;
  description?: string;
  maxConcurrency?: number;
  timeout?: number; // Limit for a whole run in ms (default: 5 minutes); run({ timeout }) overrides it
  retryAttempts?: number; // How often a failed node runs again before it counts as failed (default: 0)
  subAgentAware?: boolean;
  optimizeSubAgentUsage?: boolean;
  subAgentCoordination?: 'parallel' | 'sequential' | 'adaptive';
  autoLink?: boolean; // Automatically link new nodes to the previous node for linear flows
  // Context limits
  maxContextTokens?: number; // Maximum context tokens before warning
  contextWarningThreshold?: number; // Warning threshold (0-1, e.g., 0.8 = 80%)
  // Timeout configuration for sub-agent nodes
  subAgentNodeTimeout?: number; // Extended timeout for nodes using sub-agents (default: 5 minutes)
  metadata?: MetadataObject;
}

export interface Graph {
  id?: string; // UUID
  defaultAgentId?: string; // UUID - Default agent for this graph
  config: GraphConfig;
  nodes: GraphNode[];
  edges: GraphEdge[];
  status: GraphExecutionStatus;
  startedAt?: Date;
  completedAt?: Date;
  executionLog: GraphExecutionLogEntry[];
  usage?: GraphUsage; // Aggregated usage statistics
  createdAt: Date;
  updatedAt: Date;
}

export interface GraphExecutionLogEntry {
  timestamp: Date;
  level: 'info' | 'warn' | 'error' | 'debug';
  message: string;
  nodeId?: string;
  metadata?: MetadataObject;
}

export interface GraphExecutionResult {
  graph: Graph;
  success: boolean;
  completedNodes: number;
  failedNodes: number;
  duration: number;
  results: Record<string, GraphResultValue>; // Node ID -> result mapping
  errors: Record<string, string>; // Node ID -> error mapping
  usage: GraphUsage; // Total usage statistics for this execution
}

export interface AddNodeOptions {
  dependencies?: string[];
  priority?: number;
  metadata?: MetadataObject;
}

export interface AddAgentNodeOptions extends AddNodeOptions {
  agentId: string; // UUID
}

export interface AddTaskNodeOptions extends AddNodeOptions {
  name?: string; // Optional name for the task
  prompt: string;
  model?: string;
  agentId?: string; // UUID - Run on this agent instead of the graph's (loaded when needed)
  agent?: IAgent; // Run on this agent instance, with the plugins and MCP servers it has
  stream?: boolean; // Enable streaming for this task
  schedule?: string; // Simple schedule string (e.g., 'daily@07:00', 'weekly@monday@09:00')
  dependsOn?: string[]; // Node names that must complete first (alternative to dependencies)
  // Sub-agent delegation options
  useSubAgents?: boolean; // Force enable/disable sub-agent usage for this task
  subAgentDelegation?: 'auto' | 'manual' | 'sequential'; // Sub-agent delegation strategy
  subAgentCoordination?: 'parallel' | 'sequential'; // Sub-agent coordination pattern
}

export interface GraphSchedulingOptions {
  respectSchedules?: boolean; // Whether to respect node schedules during execution
  waitForScheduled?: boolean; // Whether to wait for scheduled nodes or skip them
  timezone?: string; // IANA timezone of schedule times (default: 'UTC')
  schedulingCheckInterval?: number; // How often to check for scheduled nodes (ms)
  onChunk?: (chunk: string) => void; // Callback for streaming chunks
}

/**
 * State change event for graph execution tracking
 * Allows Agent to track state changes during graph execution
 */
export interface GraphStateChangeEvent {
  type:
    | 'node_started'
    | 'node_completed'
    | 'node_failed'
    | 'graph_started'
    | 'graph_completed'
    | 'graph_failed';
  nodeId?: string;
  nodeName?: string;
  graphId?: string;
  status: GraphExecutionStatus;
  result?: GraphResultValue;
  error?: string;
  usage?: NodeUsage;
  timestamp: Date;
}

/**
 * Callback type for graph state change events
 * This allows Agent to track state changes during graph execution
 */
export type GraphStateChangeCallback = (event: GraphStateChangeEvent) => void | Promise<void>;
