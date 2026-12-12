// @vitest-environment node
import type { BrowserContext, Route } from 'playwright-core';
import { afterEach, expect, it, vi } from 'vitest';
import {
  routeOfflineHttps,
  startCheckpointHost,
} from './checkpoint-b-host-server';

const origin = 'https://preview.example.org';
const execution = 'https://artifacts.baci-offline.invalid';

afterEach(() => vi.unstubAllGlobals());

it('serves the current activation state and a private launch with the pinned frame origin', async () => {
  let active = true;
  const host = await startCheckpointHost({
    executionOrigin: execution,
    hostPort: 0,
    launch: { fixture: 'private' },
    isActive: () => active,
    gateway: { close: vi.fn() },
  });
  try {
    const address = host.address();
    if (!address || typeof address === 'string')
      throw Error('Missing test host');
    const base = `http://127.0.0.1:${address.port}`;
    const launch = await fetch(`${base}/launch`);
    expect(launch.headers.get('content-security-policy')).toContain(
      `frame-src ${execution};`
    );
    expect(launch.headers.get('cache-control')).toBe('no-store');
    expect(launch.headers.get('referrer-policy')).toBe('no-referrer');
    expect(await launch.json()).toEqual({ fixture: 'private' });
    expect(await (await fetch(`${base}/active`)).json()).toEqual({
      active: true,
    });
    active = false;
    expect(await (await fetch(`${base}/active`)).json()).toEqual({
      active: false,
    });
  } finally {
    host.closeAllConnections();
    await new Promise<void>((resolve) => host.close(() => resolve()));
  }
});

it.each([
  [origin, 'GET', 4100],
  [execution, 'GET', 4101],
  [origin, 'POST', null],
  [execution, 'PUT', null],
  [`${origin}.example.org`, 'GET', null],
] as const)('restricts %s %s to its offline port', async (url, method, port) => {
  const register = vi.fn();
  const fetchMock = vi.fn(async () => new Response('ok'));
  vi.stubGlobal('fetch', fetchMock);
  await routeOfflineHttps(
    { route: register } as unknown as BrowserContext,
    origin,
    execution,
    4100
  );
  expect(register).toHaveBeenCalledWith('**/*', expect.any(Function));
  const route = {
    request: () => ({ url: () => `${url}/test?q=1`, method: () => method }),
    abort: vi.fn(),
    fulfill: vi.fn(),
  };
  const handle: (route: Partial<Route>) => Promise<void> =
    register.mock.calls[0][1];
  await handle(route as unknown as Route);
  if (port === null) {
    expect(route.abort).toHaveBeenCalledOnce();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(route.fulfill).not.toHaveBeenCalled();
  } else {
    expect(fetchMock).toHaveBeenCalledWith(
      `http://127.0.0.1:${port}/test?q=1`,
      { redirect: 'error' }
    );
    expect(route.fulfill).toHaveBeenCalledWith(
      expect.objectContaining({ status: 200, body: Buffer.from('ok') })
    );
    expect(route.abort).not.toHaveBeenCalled();
  }
});
