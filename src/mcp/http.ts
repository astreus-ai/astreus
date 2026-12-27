import { randomUUID } from 'crypto';
import type { MCPMessage, MCPValue } from './types';

/**
 * Client side of the MCP Streamable HTTP transport: every message is a POST to one endpoint,
 * and the server answers a request with JSON or with a short event stream.
 */
export class MCPHttpConnection {
  private sessionId?: string;
  private protocolVersion?: string;
  private readonly closed = new AbortController();

  constructor(
    private readonly url: string,
    private readonly headers: Record<string, string> = {}
  ) {}

  async request(
    method: string,
    params: Record<string, MCPValue> | undefined,
    timeoutMs: number
  ): Promise<MCPMessage> {
    const id = randomUUID();
    const signal = AbortSignal.any([this.closed.signal, AbortSignal.timeout(timeoutMs)]);
    const response = await this.post({ jsonrpc: '2.0', id, method, params }, signal);
    this.sessionId = response.headers.get('mcp-session-id') ?? this.sessionId;

    const message = await readReply(response, id);
    const version = message.result?.protocolVersion;
    if (method === 'initialize' && typeof version === 'string') this.protocolVersion = version;
    return message;
  }

  async notify(method: string, timeoutMs: number): Promise<void> {
    const signal = AbortSignal.any([this.closed.signal, AbortSignal.timeout(timeoutMs)]);
    const response = await this.post({ jsonrpc: '2.0', method }, signal);
    await response.body?.cancel();
  }

  /** Stop open requests and end the session on the server, without waiting for its answer. */
  close(): void {
    this.closed.abort(new Error('MCP connection closed'));
    if (!this.sessionId) return;
    fetch(this.url, {
      method: 'DELETE',
      headers: this.requestHeaders(),
      signal: AbortSignal.timeout(2000),
    }).catch(() => undefined); // Ending a session is optional for servers
  }

  private requestHeaders(): Record<string, string> {
    return {
      ...this.headers,
      ...(this.sessionId && { 'mcp-session-id': this.sessionId }),
      ...(this.protocolVersion && { 'mcp-protocol-version': this.protocolVersion }),
    };
  }

  private async post(message: MCPMessage, signal: AbortSignal): Promise<Response> {
    const response = await fetch(this.url, {
      method: 'POST',
      headers: {
        ...this.requestHeaders(),
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(message),
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`MCP server answered with HTTP ${response.status}`);
    }
    return response;
  }
}

async function readReply(response: Response, id: string): Promise<MCPMessage> {
  if (!response.headers.get('content-type')?.includes('text/event-stream')) {
    return (await response.json()) as MCPMessage;
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error('MCP server sent an empty event stream');
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const events = (done ? `${buffer}\n\n` : buffer).split(/\r?\n\r?\n/);
      buffer = events.pop() ?? '';
      for (const event of events) {
        const data = event
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n');
        if (!data) continue;
        // The stream may carry progress notifications before the reply
        const message = JSON.parse(data) as MCPMessage;
        if (message.id === id) return message;
      }
      if (done) throw new Error('MCP server closed the event stream without a reply');
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
