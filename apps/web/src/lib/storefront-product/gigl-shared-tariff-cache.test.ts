import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetRedis } = vi.hoisted(() => ({
  mockGetRedis: vi.fn<() => object | null>(() => null),
}));

vi.mock('@/lib/redis', () => ({
  getRedis: () => mockGetRedis(),
}));

import {
  evictMerchantGiglBenchmarkDiscoveryCache,
  resetGiglBenchmarkDiscoveryCacheForTests,
  runGiglBenchmarkDiscovery,
} from './run-gigl-benchmark-discovery';

function createFakeSharedUpstashRedis() {
  const kv = new Map<string, unknown>();
  return {
    kv,
    get: vi.fn(async (key: string) => kv.get(key) ?? null),
    mget: vi.fn(async (...keys: string[]) =>
      keys.map((key) => kv.get(key) ?? null)
    ),
    set: vi.fn(async (key: string, value: string) => {
      // Real @upstash/redis auto-parses JSON strings on subsequent get/mget reads
      kv.set(key, JSON.parse(value));
      return 'OK';
    }),
    incr: vi.fn(async (key: string) => {
      const next = Number(kv.get(key) ?? 0) + 1;
      kv.set(key, next);
      return next;
    }),
    expire: vi.fn(async () => 1),
  };
}

describe('giglSharedTariffCache cross-Lambda persistence', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    mockGetRedis.mockReturnValue(null);
    resetGiglBenchmarkDiscoveryCacheForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('persists detached after() GIGL tariffs into shared Redis so a fresh serverless Lambda serves the warmed rate without re-probing or burning budget', async () => {
    const sharedRedis = createFakeSharedUpstashRedis();
    mockGetRedis.mockReturnValue(sharedRedis);

    const key = 'merchant-1|ikeja|lagos|1|350000';
    const sampleRates = [
      {
        addressCountry: 'NG',
        price: 16400,
        rateType: 'upper_bound' as const,
        currency: 'NGN',
        transitDaysMin: 1,
        transitDaysMax: 3,
      },
    ];

    // Instance A: caller detaches at 600ms while discovery finishes at 4,000ms inside after()
    const callerAbort = new AbortController();
    const coldCall = runGiglBenchmarkDiscovery(
      key,
      callerAbort.signal,
      () =>
        new Promise<typeof sampleRates>((resolve) => {
          setTimeout(() => resolve(sampleRates), 4_000);
        }),
      { merchantId: 'merchant-1', fallbackWhenBudgetExhausted: [] }
    );

    setTimeout(() => callerAbort.abort(), 600);
    const detachAssertion = expect(coldCall).rejects.toThrow(
      'GIGL schema shipping quote timeout'
    );
    await vi.advanceTimersByTimeAsync(650);
    await detachAssertion;

    // Background after() finishes at 4,000ms and writes verified tariff to shared Redis
    await vi.advanceTimersByTimeAsync(3_500);
    expect(sharedRedis.set).toHaveBeenCalledTimes(1);

    // Simulate cold serverless Instance B (empty local warmedBenchmarkCache Map)
    vi.resetModules();
    const instanceB = await import('./run-gigl-benchmark-discovery');
    const neverCalledCarrierRunner = vi.fn(async () => []);

    await expect(
      instanceB.runGiglBenchmarkDiscovery(
        key,
        undefined,
        neverCalledCarrierRunner,
        { merchantId: 'merchant-1', fallbackWhenBudgetExhausted: [] }
      )
    ).resolves.toEqual(sampleRates);
    expect(neverCalledCarrierRunner).not.toHaveBeenCalled();
  });

  it('never writes empty [] outage results to shared Redis and atomically invalidates shared Redis tariffs across Lambdas on merchant eviction', async () => {
    const sharedRedis = createFakeSharedUpstashRedis();
    mockGetRedis.mockReturnValue(sharedRedis);

    const key = 'merchant-2|ikeja|lagos|1|500000';
    await expect(
      runGiglBenchmarkDiscovery(key, undefined, async () => [], {
        merchantId: 'merchant-2',
      })
    ).resolves.toEqual([]);
    expect(sharedRedis.set).not.toHaveBeenCalled();

    resetGiglBenchmarkDiscoveryCacheForTests();
    await expect(
      runGiglBenchmarkDiscovery(
        key,
        undefined,
        async () => [{ addressCountry: 'NG', price: 14000, currency: 'NGN' }],
        { merchantId: 'merchant-2' }
      )
    ).resolves.toHaveLength(1);
    expect(sharedRedis.set).toHaveBeenCalledTimes(1);

    // Evicting merchant-2 bumps Redis generation counter so cold Instance C recomputes fresh rates
    evictMerchantGiglBenchmarkDiscoveryCache('merchant-2');
    await Promise.resolve();

    vi.resetModules();
    const instanceC = await import('./run-gigl-benchmark-discovery');
    const refreshedRunner = vi.fn(async () => [
      { addressCountry: 'NG', price: 15200, currency: 'NGN' },
    ]);
    await expect(
      instanceC.runGiglBenchmarkDiscovery(key, undefined, refreshedRunner, {
        merchantId: 'merchant-2',
      })
    ).resolves.toEqual([
      { addressCountry: 'NG', price: 15200, currency: 'NGN' },
    ]);
    expect(refreshedRunner).toHaveBeenCalledTimes(1);
  });
});
