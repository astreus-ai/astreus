// A small MCP server over stdio for tests. The first argument picks a behaviour.
import process from 'node:process';
import { createInterface } from 'node:readline';
import { setTimeout } from 'node:timers';

const mode = process.argv[2] ?? 'normal';
let initialized = false;

const send = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const tool = (name) => ({
  name,
  description: name,
  inputSchema: { type: 'object', properties: {} },
});

if (mode === 'stubborn') process.on('SIGTERM', () => {});

createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') {
    if (mode === 'broken') return send({ id, error: { code: -1, message: 'license expired' } });
    // A slow start, like a server that npx downloads first
    return setTimeout(
      () => send({ id, result: { protocolVersion: params.protocolVersion, capabilities: {} } }),
      150
    );
  }
  if (method === 'notifications/initialized') initialized = true;
  if (method === 'tools/list') {
    if (!initialized) return send({ id, error: { code: -2, message: 'not initialized' } });
    return params?.cursor
      ? send({ id, result: { tools: [tool('deny'), tool('quit'), tool('hang')] } })
      : send({ id, result: { tools: [tool('big'), tool('pid')], nextCursor: 'page-2' } });
  }
  if (method === 'tools/call') {
    if (params.name === 'big') {
      return send({ id, result: { content: [{ type: 'text', text: 'ü'.repeat(300_000) }] } });
    }
    if (params.name === 'pid') {
      return send({ id, result: { content: [{ type: 'text', text: String(process.pid) }] } });
    }
    if (params.name === 'deny') {
      return send({ id, error: { code: -3, message: 'permission denied' } });
    }
    if (params.name === 'quit') process.exit(1);
  }
});
