// @vitest-environment node
import { once } from 'node:events';
import { createServer } from 'node:http';
import { expect, it, vi } from 'vitest';
import { createBuilderPilotMcpHttpHandler } from './pilot-http';

it('supports anonymous pilot discovery and gives both tool families the pilot authorization challenge', async () => {
  const verifyAccessToken = vi.fn();
  const executeBuilderTool = vi.fn();
  const handler = createBuilderPilotMcpHttpHandler({
    experience: { enabled: true },
    verifyAccessToken,
    executeBuilderTool,
  });
  const server = createServer((request, response) => {
    void handler.handle(request, response);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string')
    throw Error('Missing test listener');
  const rpc = async (method: string, params?: unknown) => {
    const response = await fetch(
      `http://127.0.0.1:${address.port}/builder/mcp`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      }
    );
    expect(response.status).toBe(200);
    return (await response.json()).result;
  };

  try {
    const discovery = await rpc('tools/list');
    expect(discovery.tools).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'list_storefronts' }),
        expect.objectContaining({ name: 'get_experience_capabilities' }),
      ])
    );
    for (const [name, args] of [
      ['list_storefronts', {}],
      [
        'get_experience_capabilities',
        { storefrontId: '11111111-1111-4111-8111-111111111111' },
      ],
    ] as const) {
      const result = await rpc('tools/call', { name, arguments: args });
      expect(result).toMatchObject({
        isError: true,
        structuredContent: { code: 'CONNECTION_REVOKED' },
        _meta: {
          'mcp/www_authenticate': [
            expect.stringContaining(
              'resource_metadata="https://builder-mcp.usebaci.com/.well-known/oauth-protected-resource/builder/mcp"'
            ),
          ],
        },
      });
    }
    expect(verifyAccessToken).not.toHaveBeenCalled();
    expect(executeBuilderTool).not.toHaveBeenCalled();
  } finally {
    await handler.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
