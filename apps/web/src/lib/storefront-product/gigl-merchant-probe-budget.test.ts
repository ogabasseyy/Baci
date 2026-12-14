import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetRedis, mockGetRemaining, mockLimit } = vi.hoisted(() => ({
  mockGetRedis: vi.fn<() => object | null>(() => null),
  mockGetRemaining: vi.fn(),
  mockLimit: vi.fn(),
}));

vi.mock('@/lib/redis', () => ({
  getRedis: () => mockGetRedis(),
}));

vi.mock('@upstash/ratelimit', () => ({
  Ratelimit: class MockRatelimit {
    prefix: string;
    constructor(opts: { prefix: string }) {
      this.prefix = opts.prefix;
    }
    static slidingWindow = vi.fn((tokens: number) => `sliding-${tokens}-10m`);
    getRemaining = (key: string) => mockGetRemaining(this.prefix, key);
    limit = (key: string) => mockLimit(this.prefix, key);
  },
}));

import { giglMerchantProbeBudget } from './gigl-merchant-probe-budget';

describe('giglMerchantProbeBudget', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    mockGetRedis.mockReturnValue(null);
    mockGetRemaining.mockResolvedValue({ remaining: 2, limit: 2, reset: 0 });
    mockLimit.mockResolvedValue({ success: true, reset: Date.now() + 600_000 });
    giglMerchantProbeBudget.resetForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('enforces both merchant-global and platform-global sliding-window caps via Upstash Redis', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockGetRedis.mockReturnValue({ client: 'upstash' });
      mockGetRemaining
        .mockResolvedValueOnce({ remaining: 1, limit: 2, reset: 0 })
        .mockResolvedValueOnce({ remaining: 1, limit: 4, reset: 0 })
        .mockResolvedValueOnce({ remaining: 0, limit: 2, reset: 0 })
        .mockResolvedValueOnce({ remaining: 1, limit: 2, reset: 0 })
        .mockResolvedValueOnce({ remaining: 0, limit: 4, reset: 0 });

      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-global')
      ).resolves.toBe(true);
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-global')
      ).resolves.toBe(false);
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-other')
      ).resolves.toBe(false);

      expect(mockLimit).toHaveBeenCalledTimes(2);
      expect(warnSpy).toHaveBeenCalledWith(
        'GIGL schema probe merchant budget exhausted',
        expect.objectContaining({
          merchantId: 'merchant-global',
          scope: 'redis-global',
        })
      );
      expect(warnSpy).toHaveBeenCalledWith(
        'GIGL schema probe global budget exhausted',
        expect.objectContaining({
          merchantId: 'merchant-other',
          scope: 'redis-global',
        })
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('fails closed when Redis limit() exceeds the 2s local deadline and accounts for the late-resolved token instead of discarding it', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockGetRedis.mockReturnValue({ client: 'upstash' });
      let resolveLateMerchantConsume!: (value: {
        success: boolean;
        reset: number;
      }) => void;

      mockLimit.mockImplementation((prefix: string) => {
        if (prefix.endsWith(':global')) {
          return Promise.resolve({
            success: true,
            reset: Date.now() + 600_000,
          });
        }
        return new Promise((resolve) => {
          resolveLateMerchantConsume = resolve;
        });
      });

      const slowAttempt = giglMerchantProbeBudget.tryConsume('merchant-slow');
      await vi.advanceTimersByTimeAsync(2_050);
      // Fails closed on deadline expiry — no probe runs
      await expect(slowAttempt).resolves.toBe(false);

      // Underlying Redis limit() finishes 300ms later having consumed 1 token
      resolveLateMerchantConsume({
        success: true,
        reset: Date.now() + 600_000,
      });
      await Promise.resolve();

      // Next probe reclaims the already-paid orphaned token (both global & merchant) without double-charging Redis
      mockLimit.mockClear();
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-slow')
      ).resolves.toBe(true);
      expect(mockLimit).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('fails closed on preflight timeout, Upstash timeout reason, empty merchantId, or unconfigured Redis in production', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockGetRedis.mockReturnValue({ client: 'upstash' });
      mockGetRemaining
        .mockRejectedValueOnce(new Error('upstash connection reset'))
        .mockImplementationOnce(() => new Promise<never>(() => {}))
        .mockResolvedValue({ remaining: 2, limit: 2, reset: 0 });
      mockLimit.mockResolvedValueOnce({ success: true, reason: 'timeout' });

      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-redis-down')
      ).resolves.toBe(false);

      const timedOutPreflight = giglMerchantProbeBudget.tryConsume(
        'merchant-redis-down'
      );
      await vi.advanceTimersByTimeAsync(550);
      await expect(timedOutPreflight).resolves.toBe(false);
      expect(mockLimit).not.toHaveBeenCalled();

      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-redis-down')
      ).resolves.toBe(false);
      await expect(giglMerchantProbeBudget.tryConsume('')).resolves.toBe(false);

      vi.stubEnv('NODE_ENV', 'production');
      mockGetRedis.mockReturnValue(null);
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-prod-no-redis')
      ).resolves.toBe(false);
    } finally {
      vi.unstubAllEnvs();
      warnSpy.mockRestore();
    }
  });

  it('enforces both merchant (2/10m) and platform-global (4/10m) caps in local dev fallback and replenishes after expiry', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-1')
      ).resolves.toBe(true);
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-1')
      ).resolves.toBe(true);
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-1')
      ).resolves.toBe(false);

      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-2')
      ).resolves.toBe(true);
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-2')
      ).resolves.toBe(true);
      // 5th global probe within 10m hits MAX_DISCOVERIES_GLOBAL_WINDOW (4)
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-3')
      ).resolves.toBe(false);

      vi.advanceTimersByTime(
        giglMerchantProbeBudget.MERCHANT_DISCOVERY_WINDOW_MS + 1
      );
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-1')
      ).resolves.toBe(true);
    } finally {
      warnSpy.mockRestore();
    }
  });
});
