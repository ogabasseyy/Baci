// @vitest-environment node
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { expect, it, vi } from 'vitest';
import { createBuilderMcpHttpHandler } from './http';
import { BUILDER_METADATA_PATH } from './metadata';
import { pilotBuilderTools } from './pilot-builder-tools';
import { pilotExperienceTools } from './pilot-experience-tools';
import { createBuilderPilotMcpHttpHandler } from './pilot-http';

it('does not trust IPv6 loopback forwarding on the IPv4-only pilot listener', async () => {
  const handler = createBuilderPilotMcpHttpHandler({
    executeBuilderTool: vi.fn(),
    verifyAccessToken: vi.fn(),
  });
  const server = createServer((req, res) => {
    Object.defineProperty(req.socket, 'remoteAddress', { value: '::1' });
    void handler.handle(req, res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('fixture');
  const url = `http://127.0.0.1:${address.port}${BUILDER_METADATA_PATH}`;
  try {
    for (let i = 0; i < 120; i++) {
      const response = await fetch(url, {
        headers: { 'x-forwarded-for': '192.0.2.1' },
      });
      expect(response.status).toBe(200);
      await response.text();
    }
    const response = await fetch(url, {
      headers: { 'x-forwarded-for': '192.0.2.2' },
    });
    expect(response.status).toBe(429);
    await response.text();
  } finally {
    await handler.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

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
        expect.objectContaining({
          name: 'list_storefronts',
          description: expect.stringContaining('get_experience_capabilities'),
        }),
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

it('discovers exactly the pilot tools and rejects a hidden publication call', async () => {
  const executeBuilderTool = vi.fn();
  const handler = createBuilderPilotMcpHttpHandler({
    experience: { enabled: true },
    executeBuilderTool,
    verifyAccessToken: vi.fn(),
  });
  const server = createServer((req, res) => {
    void handler.handle(req, res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('fixture');
  const origin = `http://127.0.0.1:${address.port}`;
  const rpc = async (method: string, params?: unknown) => {
    const response = await fetch(`${origin}/builder/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: 'Bearer valid.outer.token',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
    return response.json();
  };

  try {
    const metadata = await fetch(`${origin}${BUILDER_METADATA_PATH}`);
    expect(await metadata.json()).toMatchObject({
      scopes_supported: ['storefront.read', 'storefront.write'],
    });
    const discovery = await rpc('tools/list');
    expect(
      discovery.result.tools.map((tool: { name: string }) => tool.name)
    ).toEqual([...pilotBuilderTools, ...pilotExperienceTools]);
    const result = await rpc('tools/call', {
      name: 'publish_experience',
      arguments: {},
    });
    expect(result.error).toEqual(
      expect.objectContaining({ code: expect.any(Number) })
    );
    expect(executeBuilderTool).not.toHaveBeenCalled();
  } finally {
    await handler.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it.each([
  ['mcp.usebaci.com', 'auth.usebaci.com', 'builder-mcp.usebaci.com', false],
  [
    'builder-mcp.usebaci.com',
    'builder-auth.usebaci.com',
    'mcp.usebaci.com',
    true,
  ],
])('isolates discovery and auth challenges for %s', async (host, issuer, otherHost, pilot) => {
  const deps = { executeBuilderTool: vi.fn(), verifyAccessToken: vi.fn() };
  const handler = pilot
    ? createBuilderPilotMcpHttpHandler(deps)
    : createBuilderMcpHttpHandler(deps);
  const server = createServer((req, res) => {
    void handler.handle(req, res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('fixture');
  const get = (
    authority: string,
    path: string,
    origin?: string,
    client?: string
  ) =>
    new Promise<{
      status?: number;
      challenge: string | undefined;
      body: string;
    }>((resolve, reject) => {
      const req = request(
        {
          hostname: '127.0.0.1',
          port: address.port,
          path,
          headers: {
            host: authority,
            ...(client ? { 'x-baci-builder-client': client } : {}),
            ...(origin ? { origin } : {}),
          },
        },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            body += chunk;
          });
          res.once('error', reject);
          res.once('end', () =>
            resolve({
              status: res.statusCode,
              challenge: res.headers['www-authenticate'],
              body,
            })
          );
        }
      );
      req.once('error', reject);
      req.end();
    });
  try {
    const metadata = await get(host, BUILDER_METADATA_PATH, `https://${host}`);
    expect(metadata.status).toBe(200);
    expect(JSON.parse(metadata.body)).toMatchObject({
      resource: `https://${host}/builder/mcp`,
      authorization_servers: [`https://${issuer}`],
      scopes_supported: pilot
        ? ['storefront.read', 'storefront.write']
        : ['storefront.read', 'storefront.write', 'storefront.publish'],
    });
    const wrongHost = await get(otherHost, BUILDER_METADATA_PATH);
    expect(wrongHost.status).not.toBe(200);
    expect(
      (await get(host, BUILDER_METADATA_PATH, `https://${otherHost}`)).status
    ).toBe(403);
    expect(
      (await get(host, BUILDER_METADATA_PATH, 'https://usebaci.com')).status
    ).toBe(pilot ? 403 : 200);
    expect(
      (await get(host, BUILDER_METADATA_PATH, 'https://chatgpt.com')).status
    ).toBe(200);
    if (pilot) {
      const response = await fetch(
        `http://127.0.0.1:${address.port}/builder/mcp`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            'X-Baci-Builder-Client': 'antigravity',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
              protocolVersion: '2025-06-18',
              clientInfo: { name: 'qa', version: '1' },
              capabilities: {},
            },
          }),
        }
      );
      await response.text();
      expect(response.status).toBe(401);
      expect(response.headers.get('www-authenticate')).toContain(
        'scope="storefront.read storefront.write"'
      );
    }
    const challenge = await get(host, '/builder/mcp');
    expect(challenge.status).toBe(401);
    expect(challenge.challenge).toContain('scope="storefront.read"');
    for (const client of ['antigravity', 'unknown']) {
      const hinted = await get(host, '/builder/mcp', undefined, client);
      expect(hinted.status).toBe(401);
      expect(hinted.challenge).toContain(
        pilot && client === 'antigravity'
          ? 'scope="storefront.read storefront.write"'
          : 'scope="storefront.read"'
      );
    }
    expect(challenge.challenge).toContain(
      `resource_metadata="https://${host}${BUILDER_METADATA_PATH}"`
    );
  } finally {
    await handler.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
