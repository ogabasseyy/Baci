import { beforeEach, describe, expect, it, vi } from 'vitest';
import { giglProbeLocalFallback } from './gigl-probe-local-fallback';

describe('giglProbeLocalFallback', () => {
  beforeEach(() => {
    giglProbeLocalFallback.resetForTests();
  });

  it('never evicts live merchants to reset their probe budget and reclaims expired buckets first', () => {
    const warn = vi.fn();
    const windowMs = 600_000;
    const baseNow = 1_000_000;

    // Exhaust merchant-0 at t = baseNow
    expect(
      giglProbeLocalFallback.tryConsumeBucket({
        bucketKey: 'merchant-0',
        limit: 1,
        windowMs,
        now: baseNow,
        warnOnExhausted: warn,
      })
    ).toBe(true);

    // Fill all remaining live slots within the same window
    for (let i = 1; i < giglProbeLocalFallback.MAX_TRACKED_BUCKETS; i += 1) {
      expect(
        giglProbeLocalFallback.tryConsumeBucket({
          bucketKey: `merchant-${i}`,
          limit: 1,
          windowMs,
          now: baseNow + 1_000,
          warnOnExhausted: warn,
        })
      ).toBe(true);
    }

    // Overflowing while all 512 buckets are still live fails closed without evicting merchant-0
    expect(
      giglProbeLocalFallback.tryConsumeBucket({
        bucketKey: 'merchant-overflow',
        limit: 1,
        windowMs,
        now: baseNow + 2_000,
        warnOnExhausted: warn,
      })
    ).toBe(false);
    expect(
      giglProbeLocalFallback.tryConsumeBucket({
        bucketKey: 'merchant-0',
        limit: 1,
        windowMs,
        now: baseNow + 2_000,
        warnOnExhausted: warn,
      })
    ).toBe(false);

    // Once merchant-0 expires while others remain live, expired sweep reclaims that slot
    expect(
      giglProbeLocalFallback.tryConsumeBucket({
        bucketKey: 'merchant-overflow',
        limit: 1,
        windowMs,
        now: baseNow + windowMs + 1,
        warnOnExhausted: warn,
      })
    ).toBe(true);
  });
});
