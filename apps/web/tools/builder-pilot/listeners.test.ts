// @vitest-environment node
import { createServer, request } from 'node:http';
import { expect, it, vi } from 'vitest';
import { BUILDER_PILOT_MCP_HOST } from '../../src/lib/builder-connector/resource';
import { listenPilot } from './listeners';

const executionOrigin = 'https://baci-builder-output.ogabassey-ai.workers.dev';
const executionHost = new URL(executionOrigin).host;
const authHost = 'builder-auth.usebaci.com';
const loopback = '127.0.0.1';
const doc = `/resource/${'a'.repeat(64)}/index.html`;

async function reservePort() {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, loopback, resolve));
  const address = server.address();
  if (!address || typeof address === 'string')
    throw Error('Test port unavailable');
  return {
    port: address.port,
    release: () =>
      new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function get(
  port: number,
  host: string,
  path: string,
  method = 'GET',
  headers = {}
) {
  return new Promise<{
    status?: number;
    headers: Record<string, unknown>;
    body: string;
  }>((resolve, reject) => {
    const req = request(
      { hostname: loopback, port, path, method, headers: { host, ...headers } },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.once('end', () =>
          resolve({ status: res.statusCode, headers: res.headers, body })
        );
        res.once('error', reject);
      }
    );
    req.once('error', reject);
    req.end();
  });
}

const originKey = 'A'.repeat(43);
const relay = { 'x-baci-execution-origin-key': originKey };
const iframe = {
  ...relay,
  'sec-fetch-mode': 'navigate',
  'sec-fetch-dest': 'iframe',
  'sec-fetch-site': 'cross-site',
};
function fixture() {
  const authRuntime = {
    handler: vi
      .fn<Parameters<typeof listenPilot>[0]['authRuntime']['handler']>()
      .mockImplementation(async (_req, res) => {
        res.end('auth');
      }),
  };
  const mcp = {
    handle: vi
      .fn<Parameters<typeof listenPilot>[0]['mcp']['handle']>()
      .mockImplementation(async (_req, res) => {
        res.end('mcp');
      }),
    close: vi.fn().mockResolvedValue(undefined),
  };
  const pilot = {
    executionOrigin,
    deliver: vi.fn(
      async (request: Request) =>
        new Response(await Promise.resolve(request.method), {
          headers: { 'content-type': 'text/html', 'set-cookie': 'discard=1' },
        })
    ),
  };
  const nextHandler = vi.fn<Parameters<typeof listenPilot>[0]['nextHandler']>(
    (req, res) => {
      res.end(JSON.stringify(req.headers));
    }
  );
  return { authRuntime, mcp, pilot, nextHandler, originKey };
}

it('mounts each boundary on its own loopback port and only dispatches admitted routes', async () => {
  const [auth, web, output] = await Promise.all([
    reservePort(),
    reservePort(),
    reservePort(),
  ]);
  await Promise.all([auth.release(), web.release(), output.release()]);
  const deps = fixture();
  const close = await listenPilot(deps, {
    auth: auth.port,
    web: web.port,
    output: output.port,
  });
  try {
    expect((await get(auth.port, authHost, '/jwks')).body).toBe('auth');
    const resume = `/auth/${'r'.repeat(43)}`;
    expect((await get(auth.port, authHost, resume)).body).toBe('auth');
    expect((await get(auth.port, authHost, resume, 'POST')).status).toBe(404);
    expect((await get(auth.port, authHost, `${resume}/extra`)).status).toBe(
      404
    );
    expect(
      (await get(auth.port, authHost, '/onboarding/cancel?state=test')).body
    ).toBe('auth');
    expect(
      (await get(auth.port, authHost, '/onboarding/cancel', 'POST')).status
    ).toBe(404);
    expect(
      (await get(auth.port, authHost, '/onboarding/receipt', 'POST')).body
    ).toBe('auth');
    expect((await get(auth.port, authHost, '/onboarding/receipt')).status).toBe(
      404
    );
    expect(
      (await get(auth.port, authHost, '/onboarding/receipt?x=1', 'POST')).status
    ).toBe(404);
    expect((await get(auth.port, BUILDER_PILOT_MCP_HOST, '/jwks')).status).toBe(
      404
    );
    expect((await get(auth.port, authHost, '/disconnect', 'POST')).status).toBe(
      404
    );

    expect(
      (await get(web.port, BUILDER_PILOT_MCP_HOST, '/builder/mcp')).body
    ).toBe('mcp');
    for (const [path, clientIp, expectedFor] of [
      ['/builder/mcp', '192.0.2.1, 198.51.100.2', undefined],
      [
        '/.well-known/oauth-protected-resource/builder/mcp',
        '192.0.2.2',
        '192.0.2.2',
      ],
      ['/builder/mcp', 'arbitrary-client-label', undefined],
      ['/builder/mcp', '2001:db8::1', '2001:db8::1'],
    ] as const) {
      const response = await get(
        web.port,
        BUILDER_PILOT_MCP_HOST,
        path,
        'GET',
        {
          'x-forwarded-for': '203.0.113.123',
          'x-baci-pilot-client-ip': clientIp,
          'x-forwarded-host': 'wrong.example',
          'x-forwarded-proto': 'http',
          'x-forwarded-port': '9999',
          forwarded: 'for=192.0.2.10;host=wrong.example;proto=http',
        }
      );
      expect(response.status).toBe(200);
      const [received] = deps.mcp.handle.mock.lastCall ?? [];
      expect(received?.headers).toMatchObject({
        'x-forwarded-host': BUILDER_PILOT_MCP_HOST,
        'x-forwarded-proto': 'https',
      });
      expect(received?.headers['x-forwarded-for']).toBe(expectedFor);
      expect(received?.headers).not.toHaveProperty('x-forwarded-port');
      expect(received?.headers).not.toHaveProperty('forwarded');
      expect(received?.headers).not.toHaveProperty('x-baci-pilot-client-ip');
    }
    expect(
      (
        await get(web.port, 'wrong.example', '/builder/mcp', 'GET', {
          'x-forwarded-host': BUILDER_PILOT_MCP_HOST,
        })
      ).status
    ).toBe(404);

    const next = await get(
      web.port,
      BUILDER_PILOT_MCP_HOST,
      '/builder/experience/preview?merchant=private',
      'GET',
      {
        'x-forwarded-host': 'wrong.example',
        'x-forwarded-proto': 'http',
        'x-middleware-subrequest': 'malformed',
      }
    );
    expect(JSON.parse(next.body)).toMatchObject({
      'x-forwarded-host': BUILDER_PILOT_MCP_HOST,
      'x-forwarded-proto': 'https',
    });
    expect(JSON.parse(next.body)).not.toHaveProperty('x-middleware-subrequest');
    for (const path of [
      '/dashboard',
      '/api/orders',
      '/_next/static/../server',
      '/_next/static/%2e%2e/server',
    ])
      expect((await get(web.port, BUILDER_PILOT_MCP_HOST, path)).status).toBe(
        404
      );
    expect(
      (await get(web.port, BUILDER_PILOT_MCP_HOST, '/login', 'POST')).status
    ).toBe(404);
    expect(deps.nextHandler).toHaveBeenCalledOnce();

    for (const method of ['GET', 'HEAD']) {
      const unsigned = await get(output.port, executionHost, doc, method);
      expect(unsigned).toMatchObject({ status: 404, body: '' });
      expect(unsigned.headers).not.toHaveProperty('content-type');
    }
    expect(
      (
        await get(output.port, executionHost, doc, 'GET', {
          'x-baci-execution-origin-key': 'B'.repeat(43),
        })
      ).status
    ).toBe(404);
    expect(
      (await get(output.port, executionHost, doc, 'GET', relay)).status
    ).toBe(404);
    expect(
      (
        await get(output.port, executionHost, doc, 'GET', {
          ...iframe,
          'sec-fetch-dest': 'document',
        })
      ).status
    ).toBe(404);
    expect(deps.pilot.deliver).not.toHaveBeenCalled();
    const file = await get(output.port, executionHost, doc, 'GET', {
      ...iframe,
      origin: 'null',
    });
    expect(file).toMatchObject({ status: 200, body: 'GET' });
    expect(
      deps.pilot.deliver.mock.calls[0][0].headers.has(
        'x-baci-execution-origin-key'
      )
    ).toBe(false);
    expect(file.headers).not.toHaveProperty('set-cookie');
    expect(deps.pilot.deliver.mock.calls[0][0].headers.get('origin')).toBe(
      'null'
    );
    expect(
      await get(output.port, executionHost, doc, 'HEAD', relay)
    ).toMatchObject({
      status: 200,
      body: '',
    });
    expect(
      (await get(output.port, executionHost, `${doc}?cache=1`, 'GET', relay))
        .status
    ).toBe(404);
    expect((await get(output.port, authHost, doc, 'GET', relay)).status).toBe(
      404
    );
    expect(
      (
        await get(output.port, executionHost, doc, 'GET', {
          ...relay,
          cookie: 'session=hidden',
        })
      ).status
    ).toBe(404);
    expect(
      (
        await get(output.port, executionHost, doc, 'GET', {
          ...relay,
          authorization: 'Bearer opaque',
        })
      ).status
    ).toBe(404);
    const asset = doc.replace('index.html', 'assets/example');
    for (const [mode, destination, origin] of [
      ['no-cors', 'image', {}],
      ['cors', 'font', { origin: 'null' }],
    ] as const) {
      expect(
        (
          await get(output.port, executionHost, asset, 'GET', {
            ...relay,
            ...origin,
            'sec-fetch-mode': mode,
            'sec-fetch-dest': destination,
            'sec-fetch-site': 'cross-site',
          })
        ).status
      ).toBe(200);
    }
    expect(deps.pilot.deliver).toHaveBeenCalledTimes(4);
  } finally {
    await close();
    await close();
  }
  expect(deps.mcp.close).toHaveBeenCalledOnce();
});

it('closes bound listeners and MCP when a later port cannot bind', async () => {
  const [auth, busy, output] = await Promise.all([
    reservePort(),
    reservePort(),
    reservePort(),
  ]);
  await Promise.all([auth.release(), output.release()]);
  try {
    const deps = fixture();
    await expect(
      listenPilot(deps, {
        auth: auth.port,
        web: busy.port,
        output: output.port,
      })
    ).rejects.toMatchObject({ code: 'EADDRINUSE' });
    expect(deps.mcp.close).toHaveBeenCalledOnce();
    await expect(get(auth.port, authHost, '/jwks')).rejects.toMatchObject({
      code: 'ECONNREFUSED',
    });
  } finally {
    await busy.release();
  }
});
