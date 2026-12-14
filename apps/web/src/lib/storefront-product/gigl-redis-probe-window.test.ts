import type { Ratelimit } from '@upstash/ratelimit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { giglRedisProbeWindow } from './gigl-redis-probe-window';

describe('giglRedisProbeWindow', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    giglRedisProbeWindow.resetForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reclaims late-resolved Redis tokens within their reset window and drops them once expired', async () => {
    let resolveLate!: (value: { success: boolean; reset: number }) => void;
    const limit = vi.fn(
      () =>
        new Promise<{ success: boolean; reset: number }>((resolve) => {
          resolveLate = resolve;
        })
    );
    const limiter = {
      getRemaining: vi.fn().mockResolvedValue({ remaining: 0 }),
      limit,
    } as unknown as Ratelimit;

    const first = expect(
      giglRedisProbeWindow.consumeWithLateTokenAccounting(
        limiter,
        'm-1',
        600_000,
        Date.now()
      )
    ).rejects.toThrow(/timeout/i);
    await vi.advanceTimersByTimeAsync(2_050);
    await first;

    resolveLate({ success: true, reset: Date.now() + 10_000 });
    await Promise.resolve();

    // Preflight sees the orphaned paid token even if Redis remaining is now 0
    await expect(
      giglRedisProbeWindow.preflightHasCapacity(
        limiter,
        'm-1',
        'preflight',
        Date.now()
      )
    ).resolves.toBe(true);

    // Expiring past reset drops the orphaned token without reclaiming
    await vi.advanceTimersByTimeAsync(11_000);
    await expect(
      giglRedisProbeWindow.preflightHasCapacity(
        limiter,
        'm-1',
        'preflight',
        Date.now()
      )
    ).resolves.toBe(false);
  });
});
