import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { assertLoopbackUrl, SMOKE_USER_AGENT } from './check-live-mcp-tools.mjs';
import { DEFAULT_REQUIRED_TOOLS } from './mcp-tool-inventory.mjs';

async function runSmoke(
  toolNames,
  requiredTools = '',
  {
    externalMcpStatus = 200,
    loopbackUrlOverride,
    useLoopbackFallback = false,
  } = {}
) {
  const seenUserAgents = [];
  const server = createServer((request, response) => {
    seenUserAgents.push(request.headers['user-agent']);
    if (request.url === '/health') {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ status: 'healthy' }));
      return;
    }

    if (request.url === '/mcp' && externalMcpStatus !== 200) {
      response.statusCode = externalMcpStatus;
      response.setHeader('content-type', 'text/html');
      response.end('<html><body><h1>Forbidden</h1></body></html>');
      return;
    }

    response.setHeader('content-type', 'application/json');
    response.end(
      JSON.stringify({
        id: 1,
        jsonrpc: '2.0',
        result: { tools: toolNames.map((name) => ({ name })) },
      })
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  try {
    const child = spawn(
      process.execPath,
      [fileURLToPath(new URL('./check-live-mcp-tools.mjs', import.meta.url))],
      {
        env: {
          ...process.env,
          MCP_HEALTH_URL: `http://127.0.0.1:${port}/health`,
          MCP_LOOPBACK_SMOKE_URL:
            loopbackUrlOverride ??
            (useLoopbackFallback
              ? `http://127.0.0.1:${port}/loopback-mcp`
              : ''),
          MCP_REQUIRED_TOOLS: requiredTools,
          MCP_SMOKE_URL: `http://127.0.0.1:${port}/mcp`,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
    });
    child.stderr.on('data', (chunk) => {
      output += chunk;
    });
    const [code] = await once(child, 'close');
    return { code, output, seenUserAgents };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('accepts the current inventory without the retired alias', async () => {
  const result = await runSmoke(DEFAULT_REQUIRED_TOOLS);
  assert.equal(result.code, 0, result.output);
});

test('fails when the persistent guest cart tool is missing', async () => {
  const result = await runSmoke(DEFAULT_REQUIRED_TOOLS.filter((name) => name !== 'update_ogabassey_guest_cart'));
  assert.notEqual(result.code, 0);
  assert.match(result.output, /Missing tools: update_ogabassey_guest_cart/);
});

test('fails when the misleading retired alias is still advertised', async () => {
  const result = await runSmoke([...DEFAULT_REQUIRED_TOOLS, 'add_to_cart']);
  assert.notEqual(result.code, 0);
  assert.match(result.output, /Retired tools: add_to_cart/);
});

test('honors an explicit inventory override for another MCP server', async () => {
  const result = await runSmoke(['add_to_cart'], 'add_to_cart');
  assert.equal(result.code, 0, result.output);
});

test('verifies live inventory via origin loopback when external /mcp enforces mTLS HTTP 403', async () => {
  const result = await runSmoke(DEFAULT_REQUIRED_TOOLS, '', {
    externalMcpStatus: 403,
    useLoopbackFallback: true,
  });
  assert.equal(result.code, 0, result.output);
  assert.match(
    result.output,
    /enforced HTTP 403 \(mTLS required\); verifying live inventory via origin loopback/
  );
  assert.ok(
    result.seenUserAgents.every((ua) => ua === SMOKE_USER_AGENT),
    'every smoke HTTP request must send the descriptive smoke User-Agent'
  );
});

test('does not mask non-403 external route failures (HTTP 404) with loopback fallback', async () => {
  const result = await runSmoke(DEFAULT_REQUIRED_TOOLS, '', {
    externalMcpStatus: 404,
    useLoopbackFallback: true,
  });
  assert.notEqual(result.code, 0);
  assert.match(result.output, /HTTP 404/);
});

test('reports actionable mTLS gate hint when external /mcp returns 403 without loopback configured', async () => {
  const result = await runSmoke(DEFAULT_REQUIRED_TOOLS, '', {
    externalMcpStatus: 403,
    useLoopbackFallback: false,
  });
  assert.notEqual(result.code, 0);
  assert.match(result.output, /HTTP 403.*mTLS client gate/i);
});

test('assertLoopbackUrl permits only http loopback hosts and rejects remote or https URLs', async () => {
  assert.equal(
    assertLoopbackUrl('http://127.0.0.1:8787/mcp'),
    'http://127.0.0.1:8787/mcp'
  );
  assert.equal(
    assertLoopbackUrl('http://localhost:8787/mcp'),
    'http://localhost:8787/mcp'
  );
  assert.equal(
    assertLoopbackUrl('http://[::1]:8787/mcp'),
    'http://[::1]:8787/mcp'
  );

  for (const invalidUrl of [
    'https://127.0.0.1:8787/mcp',
    'http://mcp.ogabassey.com/mcp',
    'http://82.29.190.219:8787/mcp',
    'http://user:secret@127.0.0.1:8787/mcp',
    'not-a-url',
  ]) {
    assert.throws(
      () => assertLoopbackUrl(invalidUrl),
      /Invalid MCP_LOOPBACK_SMOKE_URL/
    );
  }

  const result = await runSmoke(DEFAULT_REQUIRED_TOOLS, '', {
    externalMcpStatus: 403,
    loopbackUrlOverride: 'https://evil.example.com/mcp',
  });
  assert.notEqual(result.code, 0);
  assert.match(result.output, /Invalid MCP_LOOPBACK_SMOKE_URL/);
});
