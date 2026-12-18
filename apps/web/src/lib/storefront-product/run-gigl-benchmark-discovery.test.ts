import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { giglMerchantProbeBudget } from './gigl-merchant-probe-budget';
import { GiglBenchmarkTimeoutAbortError } from './gigl-schema-quote-scheduler';
import {
  resetGiglBenchmarkDiscoveryCacheForTests,
  runGiglBenchmarkDiscovery,
} from './run-gigl-benchmark-discovery';

describe('runGiglBenchmarkDiscovery', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetGiglBenchmarkDiscoveryCacheForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('deduplicates concurrent cold callers sharing a benchmarkKey before budget checks and queues distinct keys beyond 2 without dropping results', async () => {
    const budgetSpy = vi.spyOn(giglMerchantProbeBudget, 'tryConsume');
    try {
      const runnerCalls: string[] = [];
      const makeRunner = (key: string, merchantId: string, value: number) =>
        vi.fn(async () => {
          await giglMerchantProbeBudget.consumeLiveProbeOrThrow(merchantId);
          return await new Promise<number>((resolve) => {
            runnerCalls.push(key);
            setTimeout(() => resolve(value), 20);
          });
        });

      const r1 = makeRunner('k1', 'merchant-dedup-a', 6100);
      const r1Dup = makeRunner('k1', 'merchant-dedup-a', 6100);
      const r2 = makeRunner('k2', 'merchant-dedup-a', 6200);
      const r3 = makeRunner('k3', 'merchant-dedup-b', 6300);

      const pending = Promise.all([
        runGiglBenchmarkDiscovery('k1', undefined, r1, {
          merchantId: 'merchant-dedup-a',
        }),
        runGiglBenchmarkDiscovery('k1', undefined, r1Dup, {
          merchantId: 'merchant-dedup-a',
        }),
        runGiglBenchmarkDiscovery('k2', undefined, r2, {
          merchantId: 'merchant-dedup-a',
        }),
        runGiglBenchmarkDiscovery('k3', undefined, r3, {
          merchantId: 'merchant-dedup-b',
        }),
      ]);

      await vi.advanceTimersByTimeAsync(100);
      const results = await pending;

      expect(results).toEqual([6100, 6100, 6200, 6300]);
      expect(r1).toHaveBeenCalledTimes(1);
      expect(r1Dup).not.toHaveBeenCalled();
      expect(budgetSpy).toHaveBeenCalledTimes(3);
      expect(runnerCalls).toEqual(['k1', 'k2', 'k3']);
    } finally {
      budgetSpy.mockRestore();
    }
  });

  it('keeps both active and queued discoveries warming the cache in the background when caller 150ms deadlines detach', async () => {
    let release1!: () => void;
    let release2!: () => void;
    const p1 = runGiglBenchmarkDiscovery(
      'hold-1',
      undefined,
      () =>
        new Promise<string>((resolve) => {
          release1 = () => resolve('ok-1');
        })
    );
    const detach2 = new AbortController();
    const p2 = runGiglBenchmarkDiscovery(
      'hold-2',
      detach2.signal,
      () =>
        new Promise<string>((resolve) => {
          release2 = () => resolve('warmed-2');
        })
    );

    const detachQueued3 = new AbortController();
    const p3 = runGiglBenchmarkDiscovery(
      'queued-3',
      detachQueued3.signal,
      async () => 'warmed-queued-3'
    );
    detachQueued3.abort();
    await expect(p3).rejects.toBeInstanceOf(GiglBenchmarkTimeoutAbortError);

    // Detaching caller 2 rejects caller 2 immediately while hold-2 keeps warming in background
    detach2.abort();
    await expect(p2).rejects.toBeInstanceOf(GiglBenchmarkTimeoutAbortError);

    const p4 = runGiglBenchmarkDiscovery(
      'live-4',
      undefined,
      async () => 'ok-4'
    );
    release1();
    await expect(p4).resolves.toBe('ok-4');
    await expect(p1).resolves.toBe('ok-1');

    // Queued-3 still acquired the freed slot and warmed the cache after its caller detached
    const neverCalledForQueued3 = vi.fn(async () => 'recomputed-3');
    await expect(
      runGiglBenchmarkDiscovery('queued-3', undefined, neverCalledForQueued3)
    ).resolves.toBe('warmed-queued-3');
    expect(neverCalledForQueued3).not.toHaveBeenCalled();

    // Finish background warming of hold-2 and verify subsequent hit receives warmed value
    release2();
    await vi.advanceTimersByTimeAsync(0);
    const neverCalledRunner = vi.fn(async () => 'recomputed');
    await expect(
      runGiglBenchmarkDiscovery('hold-2', undefined, neverCalledRunner)
    ).resolves.toBe('warmed-2');
    expect(neverCalledRunner).not.toHaveBeenCalled();
  });

  it('does not consume probe budget on Next.js use-cache hits and serves cached rates even after live-probe budget is exhausted', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const budgetSpy = vi.spyOn(giglMerchantProbeBudget, 'tryConsume');
    try {
      // Simulate Next.js 'use cache' hit: function body (and consumeLiveProbeOrThrow) never runs
      const nextCacheHitRunner = vi.fn(async () => [6500]);
      await expect(
        runGiglBenchmarkDiscovery(
          'cached-key-1',
          undefined,
          nextCacheHitRunner,
          {
            merchantId: 'merchant-long-tail',
            fallbackWhenBudgetExhausted: [],
          }
        )
      ).resolves.toEqual([6500]);
      expect(budgetSpy).not.toHaveBeenCalled();

      // Exhaust all per-merchant live-probe tokens on true cache misses
      for (
        let i = 0;
        i < giglMerchantProbeBudget.MAX_DISCOVERIES_PER_MERCHANT_WINDOW;
        i += 1
      ) {
        await expect(
          runGiglBenchmarkDiscovery(
            `miss-${i}`,
            undefined,
            async () => {
              await giglMerchantProbeBudget.consumeLiveProbeOrThrow(
                'merchant-long-tail'
              );
              return [7000 + i];
            },
            {
              merchantId: 'merchant-long-tail',
              fallbackWhenBudgetExhausted: [],
            }
          )
        ).resolves.toEqual([7000 + i]);
      }

      // 5th true cache miss returns fallbackWhenBudgetExhausted and expires its short
      // 10s local burst cooldown well before the 3-minute outage negative-cache TTL
      vi.useFakeTimers();
      try {
        await expect(
          runGiglBenchmarkDiscovery(
            'miss-throttled',
            undefined,
            async () => {
              await giglMerchantProbeBudget.consumeLiveProbeOrThrow(
                'merchant-long-tail'
              );
              return [9999];
            },
            {
              merchantId: 'merchant-long-tail',
              fallbackWhenBudgetExhausted: [],
            }
          )
        ).resolves.toEqual([]);

        await vi.advanceTimersByTimeAsync(11_000);
        giglMerchantProbeBudget.resetForTests();

        await expect(
          runGiglBenchmarkDiscovery(
            'miss-throttled',
            undefined,
            async () => {
              await giglMerchantProbeBudget.consumeLiveProbeOrThrow(
                'merchant-long-tail'
              );
              return [9999];
            },
            {
              merchantId: 'merchant-long-tail',
              fallbackWhenBudgetExhausted: [],
            }
          )
        ).resolves.toEqual([9999]);
      } finally {
        vi.useRealTimers();
      }

      // Another Next.js 'use cache' hit STILL succeeds despite exhausted live-probe budget!
      await expect(
        runGiglBenchmarkDiscovery(
          'cached-key-2',
          undefined,
          async () => [6800],
          {
            merchantId: 'merchant-long-tail',
            fallbackWhenBudgetExhausted: [],
          }
        )
      ).resolves.toEqual([6800]);
    } finally {
      budgetSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });
});
