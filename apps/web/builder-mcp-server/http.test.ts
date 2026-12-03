// @vitest-environment node
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { expect, it, vi } from 'vitest';
import { createBuilderMcpHttpHandler } from './http';
import { BUILDER_METADATA_PATH } from './metadata';
import { createBuilderPilotMcpHttpHandler } from './pilot-http';
import { pilotBuilderTools, pilotExperienceTools } from './pilot-tools';

it.each([
  true,
  false,
])('trusts forwarded rate-limit identities only for configured proxy peers (%s)', async (trusted) => {
  const handler = createBuilderMcpHttpHandler({
    executeBuilderTool: vi.fn(),
    verifyAccessToken: vi.fn(),
    trustedProxies: trusted ? ['127.0.0.1'] : [],
  });
  const server = createServer((req, res) => {
    void handler.handle(req, res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('fixture');
  const request = (ip: string) =>
    fetch(`http://127.0.0.1:${address.port}${BUILDER_METADATA_PATH}`, {
      headers: { 'x-forwarded-for': ip },
    });
  try {
    for (let i = 0; i < 120; i++) {
      const response = await request('192.0.2.1');
      expect(response.status).toBe(200);
      await response.text();
    }
    const blocked = await request('192.0.2.1');
    expect(blocked.status).toBe(429);
    await blocked.text();
    const other = await request('192.0.2.2');
    expect(other.status).toBe(trusted ? 200 : 429);
    await other.text();
  } finally {
    await handler.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it('serves all 22 builder + experience tools over Streamable HTTP when experience is enabled', async () => {
  const handler = createBuilderMcpHttpHandler({
    experience: { enabled: true },
    executeBuilderTool: vi.fn(),
    verifyAccessToken: vi.fn(),
  });
  const server = createServer((req, res) => {
    void handler.handle(req, res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('fixture');
  try {
    const res = await fetch(`http://127.0.0.1:${address.port}/builder/mcp`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer valid.outer.token',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    expect(body.result.tools).toHaveLength(22);
    expect(body.result.tools.map((t) => t.name)).toEqual(
      expect.arrayContaining([
        'build_experience',
        'preview_experience',
        'read_experience',
      ])
    );
  } finally {
    await handler.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it('admits >100 KiB begin_experience_upload payloads while rejecting >64 KiB legacy builder calls with 413', async () => {
  const executeBuilderTool = vi.fn(async () => ({
    status: 'ok',
    value: {
      uploadId: '22222222-2222-4222-8222-222222222222',
      acceptedBytes: 0,
    },
  }));
  const handler = createBuilderMcpHttpHandler({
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
  const largeSource = `export default function App() { return <main>${'x'.repeat(110_000)}</main>; }`;
  const { createHash } = await import('node:crypto');
  const digest = createHash('sha256').update(largeSource).digest('hex');
  const storefrontId = '11111111-1111-4111-8111-111111111111';
  try {
    const uploadRes = await fetch(
      `http://127.0.0.1:${address.port}/builder/mcp`,
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer valid.outer.token',
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 10,
          method: 'tools/call',
          params: {
            name: 'begin_experience_upload',
            arguments: {
              storefrontId,
              manifest: {
                format: 'baci.experience/v2',
                runtime: 'react-browser-sandbox/v1',
                sdkVersion: 'commerce-bridge/v1',
                entry: 'App.tsx',
                files: [{ path: 'App.tsx', content: largeSource }],
                packages: [],
                routes: [{ path: '/', view: 'home' }],
                assets: [],
                capabilities: ['catalog.read'],
              },
              files: {
                files: [
                  {
                    path: 'App.tsx',
                    bytes: Buffer.byteLength(largeSource),
                    digest,
                  },
                ],
              },
            },
          },
        }),
      }
    );
    expect(uploadRes.status).toBe(200);
    expect(executeBuilderTool).toHaveBeenCalledWith(
      'valid.outer.token',
      'begin_experience_upload',
      expect.objectContaining({ storefrontId }),
      expect.anything()
    );

    const legacyOversized = await fetch(
      `http://127.0.0.1:${address.port}/builder/mcp`,
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer valid.outer.token',
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 11,
          method: 'tools/call',
          params: {
            name: 'list_storefronts',
            arguments: { cursor: 'y'.repeat(70_000) },
          },
        }),
      }
    );
    expect(legacyOversized.status).toBe(413);

    let enteredFirstTool!: () => void;
    const firstToolEntered = new Promise<void>((resolve) => {
      enteredFirstTool = resolve;
    });
    let releaseFirstTool!: () => void;
    const firstToolGate = new Promise<void>((resolve) => {
      releaseFirstTool = resolve;
    });
    executeBuilderTool.mockImplementationOnce(async () => {
      enteredFirstTool();
      await firstToolGate;
      return {
        status: 'ok',
        value: {
          uploadId: '22222222-2222-4222-8222-222222222222',
          acceptedBytes: 0,
        },
      };
    });
    const makeLargeUploadBody = (id: number) =>
      JSON.stringify({
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: {
          name: 'begin_experience_upload',
          arguments: {
            storefrontId,
            manifest: {
              format: 'baci.experience/v2',
              runtime: 'react-browser-sandbox/v1',
              sdkVersion: 'commerce-bridge/v1',
              entry: 'App.tsx',
              files: [{ path: 'App.tsx', content: largeSource }],
              packages: [],
              routes: [{ path: '/', view: 'home' }],
              assets: [],
              capabilities: ['catalog.read'],
            },
            files: {
              files: [
                {
                  path: 'App.tsx',
                  bytes: Buffer.byteLength(largeSource),
                  digest,
                },
              ],
            },
          },
        },
      });

    const inFlightUpload = fetch(
      `http://127.0.0.1:${address.port}/builder/mcp`,
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer valid.outer.token',
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: makeLargeUploadBody(12),
      }
    );
    await firstToolEntered;

    const overlappingSameToken = await fetch(
      `http://127.0.0.1:${address.port}/builder/mcp`,
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer valid.outer.token',
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: makeLargeUploadBody(13),
      }
    );
    expect(overlappingSameToken.status).toBe(429);

    releaseFirstTool();
    expect((await inFlightUpload).status).toBe(200);

    const postReleaseUpload = await fetch(
      `http://127.0.0.1:${address.port}/builder/mcp`,
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer valid.outer.token',
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: makeLargeUploadBody(14),
      }
    );
    expect(postReleaseUpload.status).toBe(200);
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
  const get = (authority: string, path: string, origin?: string) =>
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
    const challenge = await get(host, '/builder/mcp');
    expect(challenge.status).toBe(401);
    expect(challenge.challenge).toContain(
      `resource_metadata="https://${host}${BUILDER_METADATA_PATH}"`
    );
  } finally {
    await handler.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
