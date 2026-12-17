import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockAfter, mockGetRedis } = vi.hoisted(() => ({
  mockAfter: vi.fn((cb: () => unknown) => {
    void cb();
  }),
  mockGetRedis: vi.fn<() => object | null>(() => null),
}));

vi.mock('next/server', () => ({
  after: (cb: () => unknown) => mockAfter(cb),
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

  it('persists detached after() GIGL tariffs into shared Redis so a fresh serverless Lambda serves the warmed rate without re-probing', async () => {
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

    await vi.advanceTimersByTimeAsync(3_500);
    expect(sharedRedis.set).toHaveBeenCalledTimes(1);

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

  it('captures pre-discovery generation, keeps eviction alive via after(), and discards mid-discovery invalidated writes across Lambdas', async () => {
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
    let markRunnerStarted!: () => void;
    const runnerStarted = new Promise<void>((resolve) => {
      markRunnerStarted = resolve;
    });
    let finishOldDiscovery!: () => void;
    const inFlightOld = runGiglBenchmarkDiscovery(
      key,
      undefined,
      () => {
        markRunnerStarted();
        return new Promise<Array<{ addressCountry: string; price: number }>>(
          (resolve) => {
            finishOldDiscovery = () =>
              resolve([{ addressCountry: 'NG', price: 9900 }]);
          }
        );
      },
      { merchantId: 'merchant-2' }
    );
    await runnerStarted;

    // Eviction fires on another Lambda (Redis INCR + after() lifecycle registration) while old discovery is still running
    mockAfter.mockClear();
    vi.resetModules();
    const mutatingInstance = await import('./run-gigl-benchmark-discovery');
    await mutatingInstance.evictMerchantGiglBenchmarkDiscoveryCache(
      'merchant-2'
    );
    expect(mockAfter).toHaveBeenCalled();

    // Old discovery finishes late — must NOT publish stale pre-eviction rates under the new generation
    finishOldDiscovery();
    await inFlightOld;
    expect(sharedRedis.set).not.toHaveBeenCalled();

    vi.resetModules();
    const coldInstance = await import('./run-gigl-benchmark-discovery');
    const freshRunner = vi.fn(async () => [
      { addressCountry: 'NG', price: 15200 },
    ]);
    await expect(
      coldInstance.runGiglBenchmarkDiscovery(key, undefined, freshRunner, {
        merchantId: 'merchant-2',
      })
    ).resolves.toEqual([{ addressCountry: 'NG', price: 15200 }]);
    expect(freshRunner).toHaveBeenCalledTimes(1);
  });

  it('enforces the 18-discovery active+queue cap (2 active + 16 queued) after async Redis misses across a 30-key cold burst', async () => {
    const sharedRedis = createFakeSharedUpstashRedis();
    mockGetRedis.mockReturnValue(sharedRedis);

    let admittedRunners = 0;
    const burst = Array.from({ length: 30 }, (_, idx) =>
      runGiglBenchmarkDiscovery(
        `merchant-burst|ikeja|lagos|1|${(idx + 1) * 10_000}`,
        undefined,
        () => {
          admittedRunners += 1;
          return new Promise<number[]>((resolve) =>
            setTimeout(() => resolve([7000 + idx]), 50)
          );
        },
        { merchantId: 'merchant-burst', fallbackWhenBudgetExhausted: [] }
      )
    );

    await vi.advanceTimersByTimeAsync(1_000);
    const results = await Promise.all(burst);
    expect(admittedRunners).toBe(18);
    expect(results.filter((r) => r.length === 1)).toHaveLength(18);
    expect(results.filter((r) => r.length === 0)).toHaveLength(12);
  });

  it('rejects a deferred shared-cache hit snapshot when local merchant eviction fires mid-lookup so stale rates never repopulate warmedBenchmarkCache', async () => {
    const sharedRedis = createFakeSharedUpstashRedis();
    mockGetRedis.mockReturnValue(sharedRedis);
    const key = 'merchant-race|ikeja|lagos|1|350000';
    await runGiglBenchmarkDiscovery(
      key,
      undefined,
      async () => [{ addressCountry: 'NG', price: 11_000 }],
      { merchantId: 'merchant-race' }
    );

    // Clear only local warmedBenchmarkCache via fresh module test reset while keeping sharedRedis populated with gen=0
    resetGiglBenchmarkDiscoveryCacheForTests();
    const realMget = sharedRedis.mget.getMockImplementation();
    if (!realMget) throw new Error('Expected mget implementation');
    let releaseStaleSnapshot!: () => void;
    sharedRedis.mget.mockImplementationOnce(async (...keys: string[]) => {
      // Snapshot taken BEFORE eviction increments Redis generation
      const staleSnapshot = await realMget(...keys);
      await new Promise<void>((resolve) => {
        releaseStaleSnapshot = resolve;
      });
      return staleSnapshot;
    });

    const refreshedRunner = vi.fn(async () => [
      { addressCountry: 'NG', price: 17_500 },
    ]);
    const inFlightRead = runGiglBenchmarkDiscovery(
      key,
      undefined,
      refreshedRunner,
      { merchantId: 'merchant-race' }
    );
    await Promise.resolve();
    await evictMerchantGiglBenchmarkDiscoveryCache('merchant-race');
    releaseStaleSnapshot();

    await expect(inFlightRead).resolves.toEqual([
      { addressCountry: 'NG', price: 17_500 },
    ]);
    expect(refreshedRunner).toHaveBeenCalledTimes(1);

    const followUpNeverCalled = vi.fn(async () => []);
    await expect(
      runGiglBenchmarkDiscovery(key, undefined, followUpNeverCalled, {
        merchantId: 'merchant-race',
      })
    ).resolves.toEqual([{ addressCountry: 'NG', price: 17_500 }]);
    expect(followUpNeverCalled).not.toHaveBeenCalled();
  });
});
