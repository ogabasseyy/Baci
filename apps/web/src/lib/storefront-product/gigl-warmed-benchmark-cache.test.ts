import { AsyncLocalStorage } from 'node:async_hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearWarmedBenchmarkCache,
  consumeBenchmarkBudgetDeferred,
  evictWarmedMerchantBenchmarks,
  markBenchmarkBudgetDeferred,
  readLocalMerchantEvictionEpoch,
  readWarmedBenchmark,
  runWithBudgetDeferralTracking,
  storeWarmedBenchmark,
  WARMED_BUDGET_DEFERRED_TTL_MS,
} from './gigl-warmed-benchmark-cache';

describe('gigl-warmed-benchmark-cache', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearWarmedBenchmarkCache();
  });

  afterEach(() => {
    vi.useRealTimers();
    clearWarmedBenchmarkCache();
  });

  it('enforces positive, empty, and budget-deferred TTLs plus LRU capacity bounds', () => {
    storeWarmedBenchmark('m-1|positive', [16_400]);
    storeWarmedBenchmark('m-1|empty', []);
    storeWarmedBenchmark('m-1|deferred', [], WARMED_BUDGET_DEFERRED_TTL_MS);

    expect(readWarmedBenchmark<number[]>('m-1|deferred')).toEqual({
      hit: true,
      value: [],
    });

    vi.advanceTimersByTime(WARMED_BUDGET_DEFERRED_TTL_MS + 1);
    expect(readWarmedBenchmark('m-1|deferred')).toBeNull();
    expect(readWarmedBenchmark<number[]>('m-1|empty')).toEqual({
      hit: true,
      value: [],
    });

    vi.advanceTimersByTime(3 * 60_000);
    expect(readWarmedBenchmark('m-1|empty')).toBeNull();
    expect(readWarmedBenchmark<number[]>('m-1|positive')).toEqual({
      hit: true,
      value: [16_400],
    });

    clearWarmedBenchmarkCache();
    for (let idx = 0; idx < 257; idx += 1) {
      storeWarmedBenchmark(`m-cap|key-${idx}`, [idx]);
    }
    expect(readWarmedBenchmark('m-cap|key-0')).toBeNull();
    expect(readWarmedBenchmark<number[]>('m-cap|key-256')).toEqual({
      hit: true,
      value: [256],
    });
  });

  it('consumes deferred markers once, expires stale markers after 30s, and evicts per merchant', () => {
    markBenchmarkBudgetDeferred('m-1|lagos|lagos|1|1500000');
    expect(consumeBenchmarkBudgetDeferred('m-1|lagos|lagos|1|1500000')).toBe(
      true
    );
    expect(consumeBenchmarkBudgetDeferred('m-1|lagos|lagos|1|1500000')).toBe(
      false
    );

    markBenchmarkBudgetDeferred('m-1|lagos|lagos|1|750000');
    vi.advanceTimersByTime(30_001);
    expect(consumeBenchmarkBudgetDeferred('m-1|lagos|lagos|1|750000')).toBe(
      false
    );

    storeWarmedBenchmark('m-1|cached', [12_000]);
    storeWarmedBenchmark('m-2|cached', [14_000]);
    markBenchmarkBudgetDeferred('m-1|pending');
    markBenchmarkBudgetDeferred('m-2|pending');

    expect(readLocalMerchantEvictionEpoch('m-1')).toBe(0);
    evictWarmedMerchantBenchmarks('m-1');
    expect(readLocalMerchantEvictionEpoch('m-1')).toBe(1);
    expect(readLocalMerchantEvictionEpoch('m-2')).toBe(0);

    expect(readWarmedBenchmark('m-1|cached')).toBeNull();
    expect(consumeBenchmarkBudgetDeferred('m-1|pending')).toBe(false);
    expect(readWarmedBenchmark<number[]>('m-2|cached')).toEqual({
      hit: true,
      value: [14_000],
    });
    expect(consumeBenchmarkBudgetDeferred('m-2|pending')).toBe(true);
  });

  it('tracks budget deferral across detached async boundaries while propagating unrelated errors', async () => {
    const detachedSnapshot = AsyncLocalStorage.snapshot();

    const deferredOutcome = await runWithBudgetDeferralTracking(
      'm-1|ikeja|lagos|1|1500000',
      () =>
        detachedSnapshot(async () => {
          markBenchmarkBudgetDeferred('m-1|ikeja|lagos|1|1500000');
          throw new Error('An error occurred in the Server Components render.');
        })
    );
    expect('budgetDeferred' in deferredOutcome).toBe(true);
    expect(consumeBenchmarkBudgetDeferred('m-1|ikeja|lagos|1|1500000')).toBe(
      false
    );

    // Pre-existing orphaned marker must be cleared before runner executes so
    // unrelated runtime errors propagate instead of being swallowed.
    markBenchmarkBudgetDeferred('m-1|ikeja|lagos|2|2000000');
    await expect(
      runWithBudgetDeferralTracking('m-1|ikeja|lagos|2|2000000', async () => {
        throw new Error('unexpected station parser failure');
      })
    ).rejects.toThrow('unexpected station parser failure');
  });
});
