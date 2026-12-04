import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  sign: vi.fn(),
  rpc: vi.fn(),
  retry: vi.fn(),
  abortSignal: vi.fn(),
}));

vi.mock('@/env', () => ({
  getSupabaseUrl: () => 'https://quota-fixture.invalid/',
}));
vi.mock('@/lib/supabase/scoped', () => ({
  createScopedClient: mocks.createClient,
}));
vi.mock('@/lib/supabase/scoped-jwt', () => ({
  signScopedSupabaseJwt: mocks.sign,
}));

const allowed = { data: { granted: true }, error: null };

describe('reserveJumiaRequestSlot', () => {
  let now: number;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.spyOn(Date, 'now').mockReturnValue(1_788_429_600_123);
    mocks.sign.mockReturnValue('synthetic-quota-token');
    mocks.createClient.mockReturnValue({ rpc: mocks.rpc });
    mocks.rpc.mockReturnValue({ retry: mocks.retry });
    mocks.retry.mockReturnValue({ abortSignal: mocks.abortSignal });
    mocks.abortSignal.mockResolvedValue(allowed);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('issues a fixed, fresh quota credential per RPC and returns one-use permits', async () => {
    const { reserveJumiaRequestSlot } = await import('./jumia-quota-client');

    const first = await reserveJumiaRequestSlot();
    const second = await reserveJumiaRequestSlot();

    for (const [claims] of mocks.sign.mock.calls) {
      expect(claims).toEqual({
        aud: 'authenticated',
        iat: 1_788_429_600,
        exp: 1_788_429_615,
        jti: expect.stringMatching(/^[0-9a-f-]{36}$/),
        jumia_quota_context: 'server-quota-reserve',
        role: 'jumia_quota_reserver',
      });
    }
    const jtis = mocks.sign.mock.calls.map(([claim]) => claim.jti);
    expect(new Set(jtis).size).toBe(2);
    expect(mocks.createClient.mock.calls).toEqual([
      ['synthetic-quota-token', expect.any(Function)],
      ['synthetic-quota-token', expect.any(Function)],
    ]);
    expect(mocks.rpc.mock.calls).toEqual([
      ['reserve_jumia_request_slot'],
      ['reserve_jumia_request_slot'],
    ]);
    expect(mocks.retry.mock.calls).toEqual([[false], [false]]);
    expect(first?.consume()).toBe(true);
    expect(first?.consume()).toBe(false);
    expect(second?.consume()).toBe(true);
  });

  it.each([
    { data: { granted: false }, error: null },
    { data: { granted: true }, error: { message: 'synthetic DB error' } },
    { data: { granted: true, extra: true }, error: null },
    { data: { granted: 'true' }, error: null },
    { data: [{ granted: true }], error: null },
    { data: null, error: null },
    { data: { granted: true } },
  ])('denies any response except the exact grant without error: %j', async (reply) => {
    const { reserveJumiaRequestSlot } = await import('./jumia-quota-client');
    mocks.abortSignal.mockResolvedValue(reply);

    expect(await reserveJumiaRequestSlot()).toBeNull();
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it('denies a rejected transport without retry', async () => {
    const { reserveJumiaRequestSlot } = await import('./jumia-quota-client');
    mocks.abortSignal.mockRejectedValue(new Error('synthetic transport error'));

    expect(await reserveJumiaRequestSlot()).toBeNull();
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it('denies a signing exception before creating the RPC', async () => {
    const { reserveJumiaRequestSlot } = await import('./jumia-quota-client');
    mocks.sign.mockImplementation(() => {
      throw new Error('synthetic signer error');
    });

    expect(await reserveJumiaRequestSlot()).toBeNull();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('skips signing when already aborted', async () => {
    const { reserveJumiaRequestSlot } = await import('./jumia-quota-client');

    expect(
      await reserveJumiaRequestSlot({ signal: AbortSignal.abort() })
    ).toBeNull();
    expect(mocks.sign).not.toHaveBeenCalled();
  });

  it.each([
    1000,
    999,
    Number.NaN,
    Number.POSITIVE_INFINITY,
  ])('denies an invalid or elapsed caller deadline of %s before signing', async (deadline) => {
    const { reserveJumiaRequestSlot } = await import('./jumia-quota-client');

    expect(await reserveJumiaRequestSlot({ deadline })).toBeNull();
    expect(mocks.sign).not.toHaveBeenCalled();
  });

  it('does not send the RPC when signing consumed the budget', async () => {
    const { reserveJumiaRequestSlot } = await import('./jumia-quota-client');
    mocks.sign.mockImplementation(() => {
      now = 1250;
      return 'synthetic-late-token';
    });

    expect(await reserveJumiaRequestSlot()).toBeNull();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each([
    1250,
    999,
    Number.NaN,
  ])('denies a positive reply with stale or invalid clock value %s', async (end) => {
    const { reserveJumiaRequestSlot } = await import('./jumia-quota-client');
    mocks.abortSignal.mockImplementation(async () => {
      now = end;
      return allowed;
    });

    expect(await reserveJumiaRequestSlot()).toBeNull();
  });

  it('bounds an unresponsive RPC by the caller deadline and aborts its transport', async () => {
    const { reserveJumiaRequestSlot } = await import('./jumia-quota-client');
    mocks.abortSignal.mockReturnValue(new Promise(() => undefined));
    const reservation = reserveJumiaRequestSlot({ deadline: 1050 });

    await vi.advanceTimersByTimeAsync(50);

    expect(await reservation).toBeNull();
    expect(mocks.abortSignal.mock.calls[0]?.[0].aborted).toBe(true);
  });

  it('bounds an unresponsive RPC at 250 ms even with a later caller deadline', async () => {
    const { reserveJumiaRequestSlot } = await import('./jumia-quota-client');
    mocks.abortSignal.mockReturnValue(new Promise(() => undefined));
    const reservation = reserveJumiaRequestSlot({ deadline: 1500 });

    await vi.advanceTimersByTimeAsync(250);

    expect(await reservation).toBeNull();
    expect(mocks.abortSignal.mock.calls[0]?.[0].aborted).toBe(true);
  });

  it('denies immediately when the caller aborts an in-flight reservation', async () => {
    const { reserveJumiaRequestSlot } = await import('./jumia-quota-client');
    const controller = new AbortController();
    mocks.abortSignal.mockReturnValue(new Promise(() => undefined));
    const reservation = reserveJumiaRequestSlot({ signal: controller.signal });

    controller.abort();

    expect(await reservation).toBeNull();
    expect(mocks.abortSignal.mock.calls[0]?.[0].aborted).toBe(true);
  });

  it('denies a permit consumed at the now-expired shortened deadline', async () => {
    const { reserveJumiaRequestSlot } = await import('./jumia-quota-client');
    const permit = await reserveJumiaRequestSlot({ deadline: 1050 });
    now = 1050;

    expect(permit?.consume()).toBe(false);
    now = 1040;
    expect(permit?.consume()).toBe(false);
  });

  it('denies a permit if the caller aborts after reservation', async () => {
    const { reserveJumiaRequestSlot } = await import('./jumia-quota-client');
    const controller = new AbortController();
    const permit = await reserveJumiaRequestSlot({ signal: controller.signal });

    controller.abort();

    expect(permit?.consume()).toBe(false);
  });
});
