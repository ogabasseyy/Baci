// @vitest-environment node
import type { BrowserContext, Route } from 'playwright-core';
import { afterEach, expect, it, vi } from 'vitest';
import { routeOfflineHttps } from './route-offline-https';

const origin = 'https://preview.example.org';
const execution = 'https://artifacts.baci-offline.invalid';

afterEach(() => vi.unstubAllGlobals());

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
