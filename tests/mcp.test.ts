import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Agent } from '../src/agent';
import { DEFAULT_AGENT_CONFIG } from '../src/agent/defaults';
import { initializeLoggerSync } from '../src/logger';
import { MCP } from '../src/mcp';

initializeLoggerSync({ level: 'silent', enableConsole: false, enableFile: false });

const fixture = resolve('tests/fixtures/mcp-server.mjs');

function server(name: string, mode = 'normal') {
  return { name, command: process.execPath, args: [fixture, mode] };
}

async function withMCP(run: (mcp: MCP) => Promise<void>): Promise<void> {
  const mcp = new MCP(
    new Agent({
      ...DEFAULT_AGENT_CONFIG,
      id: randomUUID(),
      name: 'mcp',
      createdAt: new Date(),
      updatedAt: new Date(),
    })
  );
  try {
    await run(mcp);
  } finally {
    await mcp.cleanup();
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test('every tool of a server is ready when addMCPServer() resolves', async () => {
  await withMCP(async (mcp) => {
    await mcp.addMCPServer(server('files'));
    assert.deepEqual(
      mcp.getMCPTools().map((tool) => tool.name),
      ['big', 'pid', 'deny', 'quit', 'hang']
    );
  });
});

test('a server keeps running after its first seconds', async () => {
  await withMCP(async (mcp) => {
    await mcp.addMCPServer(server('files'));
    await new Promise((done) => setTimeout(done, 5500));
    assert.equal((await mcp.callMCPTool('pid', {})).isError, undefined);
  });
});

test('large results arrive complete', async () => {
  await withMCP(async (mcp) => {
    mcp.setToolCallTimeout(3000);
    await mcp.addMCPServer(server('files'));
    const result = await mcp.callMCPTool('big', {});
    assert.equal(result.content[0].text, 'ü'.repeat(300_000));
  });
});

test('an error of the server reaches the caller as an error', async () => {
  await withMCP(async (mcp) => {
    await mcp.addMCPServer(server('files'));
    assert.deepEqual(await mcp.callMCPTool('deny', {}), {
      content: [{ type: 'text', text: 'permission denied' }],
      isError: true,
    });
  });
});

test('a crashing server only fails its own calls', async () => {
  await withMCP(async (mcp) => {
    mcp.setToolCallTimeout(700);
    await mcp.addMCPServers([server('first'), server('second')]);
    const waiting = mcp.callMCPTool('second:hang', {});
    const crashed = await mcp.callMCPTool('first:quit', {});
    assert.match(crashed.content[0].text ?? '', /'first' crashed/);
    assert.match((await waiting).content[0].text ?? '', /timed out after 700ms/);
  });
});

test('servers that cannot start reject and leave nothing behind', async () => {
  await withMCP(async (mcp) => {
    await assert.rejects(
      mcp.addMCPServer({ name: 'missing', command: 'no-such-mcp-command' }),
      /'missing' failed to start: .*ENOENT/
    );
    await assert.rejects(mcp.addMCPServer(server('broken', 'broken')), /license expired/);
    assert.equal(mcp.servers.size, 0);
    assert.equal(mcp.processes.size, 0);
    await mcp.addMCPServer(server('broken'));
    assert.equal(mcp.getMCPTools().length, 5);
  });
});

test('a removed server stops, and its name can be used again at once', async () => {
  await withMCP(async (mcp) => {
    await mcp.addMCPServer(server('files'));
    const first = Number((await mcp.callMCPTool('pid', {})).content[0].text);
    mcp.removeMCPServer('files');
    await mcp.addMCPServer(server('files'));
    await new Promise((done) => setTimeout(done, 300));
    const second = Number((await mcp.callMCPTool('pid', {})).content[0].text);
    assert.notEqual(first, second);
    assert.equal(isAlive(first), false);
  });
});

test('a server that ignores SIGTERM is killed during cleanup', async () => {
  let pid = 0;
  await withMCP(async (mcp) => {
    await mcp.addMCPServer(server('files', 'stubborn'));
    pid = Number((await mcp.callMCPTool('pid', {})).content[0].text);
  });
  assert.equal(isAlive(pid), false);
});

test('container servers may use docker run -i', async () => {
  await withMCP(async (mcp) => {
    await assert.rejects(
      mcp.addMCPServer({ name: 'docker', command: 'no-such-docker', args: ['run', '-i', '--rm'] }),
      /ENOENT/
    );
  });
});

test('remote servers work over Streamable HTTP with JSON and event stream replies', async () => {
  const received: { method?: string; headers: IncomingHttpHeaders }[] = [];
  const http = createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => (body += chunk));
    request.on('end', () => {
      if (request.method === 'DELETE') {
        received.push({ method: 'DELETE', headers: request.headers });
        response.end();
        return;
      }
      const message = JSON.parse(body);
      received.push({ method: message.method, headers: request.headers });
      if (message.id === undefined) {
        response.writeHead(202).end();
        return;
      }
      const reply = (result: object) => ({ jsonrpc: '2.0', id: message.id, result });
      if (message.method === 'initialize') {
        response.writeHead(200, {
          'content-type': 'application/json',
          'mcp-session-id': 'session-1',
        });
        response.end(JSON.stringify(reply({ protocolVersion: '2025-06-18', capabilities: {} })));
      } else if (message.method === 'tools/list') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify(
            reply({
              tools: [{ name: 'search', description: 'Search', inputSchema: { type: 'object' } }],
            })
          )
        );
      } else {
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.write('data: {"jsonrpc":"2.0","method":"notifications/progress"}\n\n');
        const event = `event: message\ndata: ${JSON.stringify(
          reply({ content: [{ type: 'text', text: 'two results' }] })
        )}\n\n`;
        response.write(event.slice(0, 40));
        setTimeout(() => response.end(event.slice(40)), 20);
      }
    });
  });
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const { port } = http.address() as AddressInfo;
  try {
    await withMCP(async (mcp) => {
      await mcp.addMCPServer({
        name: 'remote',
        url: `http://127.0.0.1:${port}/mcp`,
        headers: { authorization: 'Bearer test' },
      });
      assert.deepEqual(await mcp.callMCPTool('search', { query: 'x' }), {
        content: [{ type: 'text', text: 'two results' }],
      });
    });
    await new Promise((done) => setTimeout(done, 50));
    assert.deepEqual(
      received.map((item) => item.method),
      ['initialize', 'notifications/initialized', 'tools/list', 'tools/call', 'DELETE']
    );
    assert.ok(received.every((item) => item.headers.authorization === 'Bearer test'));
    assert.ok(received.slice(1).every((item) => item.headers['mcp-session-id'] === 'session-1'));
    assert.ok(
      received.slice(1).every((item) => item.headers['mcp-protocol-version'] === '2025-06-18')
    );
  } finally {
    http.closeAllConnections();
    http.close();
  }
});

test('an unreachable remote server rejects', async () => {
  await withMCP(async (mcp) => {
    await assert.rejects(
      mcp.addMCPServer({ name: 'remote', url: 'http://127.0.0.1:9/mcp' }),
      /could not be initialized/
    );
    assert.equal(mcp.servers.size, 0);
  });
});
