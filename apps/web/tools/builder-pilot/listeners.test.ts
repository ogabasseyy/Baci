// @vitest-environment node
import { expect, it } from 'vitest';
import { BUILDER_PILOT_MCP_HOST } from '../../src/lib/builder-connector/resource';
import { listenPilot } from './listeners';
import {
  authHost,
  fixture,
  get,
  openFixture,
  reservePort,
} from './listeners.test-support';

it('rejects a noncanonical output key before binding the loopback listeners', async () => {
  let close: (() => Promise<void>) | undefined;
  try {
    close = await listenPilot(
      { ...fixture(), originKey: `${'A'.repeat(42)}B` },
      { auth: 0, web: 0, output: 0 }
    );
    throw Error('Accepted noncanonical output key');
  } catch (error) {
    expect(error).toMatchObject({ message: 'INVALID_ORIGIN_KEY' });
  } finally {
    await close?.();
  }
});

it('dispatches only admitted auth, MCP, and web routes on their loopback ports', async () => {
  const { auth, web, deps, close } = await openFixture();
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

it('limits mobile ingress to exact authenticated JSON posts without cookies', async () => {
  const { web, deps, close } = await openFixture();
  try {
    const path = '/api/builder/mobile-draft';
    const headers = {
      authorization: 'Bearer synthetic',
      'content-type': 'application/json',
      cookie: 'remove=1',
    };
    const send = (
      url: string,
      method = 'POST',
      h: Record<string, string> = headers
    ) => get(web.port, BUILDER_PILOT_MCP_HOST, url, method, h);
    expect((await send(path, 'GET')).status).toBe(404);
    expect((await send(`${path}?debug=1`)).status).toBe(404);
    expect((await send(path, 'POST', {})).status).toBe(401);
    expect(
      (await send(path, 'POST', { ...headers, 'content-type': 'text/plain' }))
        .status
    ).toBe(415);
    const accepted = await send(path);
    expect(accepted.status).toBe(200);
    expect(JSON.parse(accepted.body)).not.toHaveProperty('cookie');
    expect(deps.nextHandler).toHaveBeenCalledOnce();
  } finally {
    await close();
  }
});
