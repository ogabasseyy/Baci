// @vitest-environment node
import { once } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { BUILDER_METADATA_PATH } from './metadata';
import { createBuilderMcpNodeServer } from './node';

afterEach(() => {
  vi.unstubAllEnvs();
});

it('serves discovery on a real loopback listener and shuts down cleanly', async () => {
  vi.stubEnv('BUILDER_MCP_EXPERIENCE_ENABLED', 'true');
  const runtime = createBuilderMcpNodeServer();
  runtime.server.listen(0, '127.0.0.1');
  await once(runtime.server, 'listening');
  try {
    const address = runtime.server.address();
    if (!address || typeof address === 'string') throw Error('fixture');
    const response = await fetch(
      `http://127.0.0.1:${address.port}${BUILDER_METADATA_PATH}`
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toBeTruthy();
    expect(runtime.server.requestTimeout).toBe(310000);
    expect(runtime.server.headersTimeout).toBe(10000);

    const toolsRes = await fetch(
      `http://127.0.0.1:${address.port}/builder/mcp`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/list',
          params: {},
        }),
      }
    );
    expect(toolsRes.status).toBe(200);
    const toolsJson = (await toolsRes.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    expect(toolsJson.result.tools).toHaveLength(22);
  } finally {
    await runtime.close();
  }
  expect(runtime.server.listening).toBe(false);
  await runtime.close();

  vi.stubEnv('BUILDER_MCP_EXPERIENCE_ENABLED', 'false');
  const disabledRuntime = createBuilderMcpNodeServer();
  disabledRuntime.server.listen(0, '127.0.0.1');
  await once(disabledRuntime.server, 'listening');
  try {
    const addr = disabledRuntime.server.address();
    if (!addr || typeof addr === 'string') throw Error('fixture');
    const disabledRes = await fetch(
      `http://127.0.0.1:${addr.port}/builder/mcp`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/list',
          params: {},
        }),
      }
    );
    const disabledJson = (await disabledRes.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    expect(disabledRuntime.server.requestTimeout).toBe(30000);
    expect(disabledJson.result.tools).toHaveLength(8);
  } finally {
    await disabledRuntime.close();
  }
});
