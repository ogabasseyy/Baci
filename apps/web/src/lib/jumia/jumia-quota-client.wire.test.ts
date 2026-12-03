import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reserveJumiaRequestSlot } from './jumia-quota-client';

const mocks = vi.hoisted(() => ({
  beforeWire: vi.fn<() => Promise<void>>(),
  repeatAtBoundary: vi.fn<() => boolean>(),
  rewrite:
    vi.fn<
      (
        input: URL | Request | string,
        init?: RequestInit
      ) => Parameters<typeof fetch>
    >(),
  singleWire: vi.fn<typeof fetch>(),
  unsafeDefaultWire: vi.fn<typeof fetch>(),
  sign: vi.fn(() => 'synthetic-quota-token'),
}));

vi.mock('@/env', () => ({
  getSupabaseUrl: () => 'https://quota-fixture.invalid/',
  getSupabaseAnonKey: () => 'synthetic-anon-key',
}));
vi.mock('@/lib/supabase/scoped-jwt', () => ({
  signScopedSupabaseJwt: mocks.sign,
}));
vi.mock('./jumia-single-https-attempt', () => ({
  sendJumiaSingleHttpsAttempt: mocks.singleWire,
}));
vi.mock('@/lib/supabase/scoped', async (load) => {
  const { createScopedClient } =
    await load<typeof import('@/lib/supabase/scoped')>();
  return {
    createScopedClient: (token: string, guardedWire?: typeof fetch) =>
      createScopedClient(token, async (...args) => {
        // Delay the real SDK at its fetch boundary. Neither the old default
        // transport nor the new single-attempt transport can use the network.
        await mocks.beforeWire();
        const forward = guardedWire ?? mocks.unsafeDefaultWire;
        const rewritten = mocks.rewrite(...args);
        const reply = await forward(...rewritten);
        return mocks.repeatAtBoundary() ? forward(...rewritten) : reply;
      }),
  };
});

let now: number;
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  mocks.beforeWire.mockResolvedValue(undefined);
  mocks.repeatAtBoundary.mockReturnValue(false);
  mocks.rewrite.mockImplementation((input, init) => [input, init]);
  mocks.singleWire.mockImplementation(async () =>
    Response.json({ granted: true })
  );
  mocks.unsafeDefaultWire.mockImplementation(async () =>
    Response.json({ granted: true })
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function lagAtSdkBoundary() {
  const atWire = Promise.withResolvers<void>();
  const canProceed = Promise.withResolvers<void>();
  mocks.beforeWire.mockImplementation(async () => {
    atWire.resolve();
    await canProceed.promise;
  });
  return { atWire, canProceed };
}

it.each([
  'scope',
  'deadline',
  'abort',
])('does not start a Supabase reservation when the %s closes at the lazy SDK wire', async (reason) => {
  const { atWire, canProceed } = lagAtSdkBoundary();
  let current = true;
  const controller = new AbortController();
  const reservation = reserveJumiaRequestSlot({
    deadline: 1050,
    signal: controller.signal,
    isCurrent: () => current,
  });
  await atWire.promise;
  if (reason === 'scope') current = false;
  if (reason === 'deadline') now = 1050;
  if (reason === 'abort') controller.abort();
  canProceed.resolve();

  expect(await reservation).toBeNull();
  expect(mocks.singleWire).not.toHaveBeenCalled();
  expect(mocks.unsafeDefaultWire).not.toHaveBeenCalled();
});

it('does not sign or touch the SDK for an already stale scope', async () => {
  expect(await reserveJumiaRequestSlot({ isCurrent: () => false })).toBeNull();
  expect(mocks.sign).not.toHaveBeenCalled();
  expect(mocks.beforeWire).not.toHaveBeenCalled();
});

it('does not start the wire when the closing scope check throws', async () => {
  const { atWire, canProceed } = lagAtSdkBoundary();
  let broken = false;
  const reservation = reserveJumiaRequestSlot({
    isCurrent: () => {
      if (broken) throw new Error('fixture scope unavailable');
      return true;
    },
  });
  await atWire.promise;
  broken = true;
  canProceed.resolve();
  expect(await reservation).toBeNull();
  expect(mocks.singleWire).not.toHaveBeenCalled();
  expect(mocks.unsafeDefaultWire).not.toHaveBeenCalled();
});

it('will not consume a granted permit once its scope expires', async () => {
  let current = true;
  const permit = await reserveJumiaRequestSlot({ isCurrent: () => current });
  expect(permit).not.toBeNull();
  current = false;
  expect(permit?.consume()).toBe(false);
  current = true;
  expect(permit?.consume()).toBe(false);
  expect(mocks.singleWire).toHaveBeenCalledTimes(1);
});

it('uses one exact bounded HTTPS reservation for the real SDK RPC', async () => {
  const permit = await reserveJumiaRequestSlot({ isCurrent: () => true });
  expect(permit?.consume()).toBe(true);
  expect(permit?.consume()).toBe(false);
  expect(mocks.singleWire).toHaveBeenCalledExactlyOnceWith(
    'https://quota-fixture.invalid/rest/v1/rpc/reserve_jumia_request_slot',
    expect.objectContaining({
      method: 'POST',
      body: '{}',
      redirect: 'error',
      cache: 'no-store',
      signal: expect.any(AbortSignal),
    })
  );
  expect(
    new Headers(mocks.singleWire.mock.calls[0]?.[1]?.headers).get(
      'authorization'
    )
  ).toBe('Bearer synthetic-quota-token');
  expect(mocks.unsafeDefaultWire).not.toHaveBeenCalled();
});

it.each([
  'url',
  'method',
  'body',
])('rejects an SDK request deviating from the exact quota %s', async (change) => {
  mocks.rewrite.mockImplementation((input, init) => {
    if (change === 'url') return [`${input}?unexpected=1`, init];
    if (change === 'method') return [input, { ...init, method: 'GET' }];
    return [input, { ...init, body: '{"unexpected":true}' }];
  });
  expect(await reserveJumiaRequestSlot()).toBeNull();
  expect(mocks.singleWire).not.toHaveBeenCalled();
  expect(mocks.unsafeDefaultWire).not.toHaveBeenCalled();
});

it('does not retry or fall back after an upstream 421 response', async () => {
  mocks.singleWire.mockResolvedValue(new Response(null, { status: 421 }));
  expect(await reserveJumiaRequestSlot()).toBeNull();
  expect(mocks.singleWire).toHaveBeenCalledTimes(1);
  expect(mocks.unsafeDefaultWire).not.toHaveBeenCalled();
});

it('will not put a second exact SDK invocation on the same wire', async () => {
  mocks.repeatAtBoundary.mockReturnValue(true);
  expect(await reserveJumiaRequestSlot()).toBeNull();
  expect(mocks.singleWire).toHaveBeenCalledTimes(1);
  expect(mocks.unsafeDefaultWire).not.toHaveBeenCalled();
});
