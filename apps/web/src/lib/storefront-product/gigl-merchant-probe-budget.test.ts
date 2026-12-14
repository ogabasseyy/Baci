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
    static slidingWindow = vi.fn(() => 'sliding-4-10m');
    getRemaining = (...args: unknown[]) => mockGetRemaining(...args);
    limit = (...args: unknown[]) => mockLimit(...args);
  },
}));

import { giglMerchantProbeBudget } from './gigl-merchant-probe-budget';

describe('giglMerchantProbeBudget', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    mockGetRedis.mockReturnValue(null);
    mockGetRemaining.mockResolvedValue({ remaining: 4, limit: 4, reset: 0 });
    giglMerchantProbeBudget.resetForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('enforces a merchant-global sliding-window cap across serverless instances via Upstash Redis when configured', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockGetRedis.mockReturnValue({ client: 'upstash' });
      mockGetRemaining
        .mockResolvedValueOnce({ remaining: 1, limit: 4, reset: 0 })
        .mockResolvedValueOnce({ remaining: 0, limit: 4, reset: 0 });
      mockLimit.mockResolvedValueOnce({ success: true });

      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-global')
      ).resolves.toBe(true);
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-global')
      ).resolves.toBe(false);

      expect(mockLimit).toHaveBeenCalledTimes(1);
      expect(mockLimit).toHaveBeenCalledWith('merchant-global');
      expect(warnSpy).toHaveBeenCalledWith(
        'GIGL schema probe merchant budget exhausted',
        expect.objectContaining({
          merchantId: 'merchant-global',
          scope: 'redis-global',
        })
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('fails closed on read-only preflight timeout or Redis errors without invoking limit() to burn sliding-window tokens', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockGetRedis.mockReturnValue({ client: 'upstash' });
      mockGetRemaining
        .mockRejectedValueOnce(new Error('upstash connection reset'))
        .mockImplementationOnce(() => new Promise<never>(() => {}))
        .mockResolvedValueOnce({ remaining: 4, limit: 4, reset: 0 });
      mockLimit.mockResolvedValueOnce({ success: true, reason: 'timeout' });

      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-redis-down')
      ).resolves.toBe(false);

      const timedOutPreflight = giglMerchantProbeBudget.tryConsume(
        'merchant-redis-down'
      );
      await vi.advanceTimersByTimeAsync(550);
      await expect(timedOutPreflight).resolves.toBe(false);
      // Read-only preflight timed out, so mutating limit() was never called!
      expect(mockLimit).not.toHaveBeenCalled();

      // Upstash internal fail-open timeout response is also rejected fail-closed
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-redis-down')
      ).resolves.toBe(false);
      expect(mockLimit).toHaveBeenCalledTimes(1);

      // Missing merchantId fails closed
      await expect(giglMerchantProbeBudget.tryConsume('')).resolves.toBe(false);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('fails closed in production or Vercel runtimes when Upstash Redis is unconfigured so per-instance fallbacks cannot multiply carrier probes', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubEnv('NODE_ENV', 'production');
    try {
      mockGetRedis.mockReturnValue(null);
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-prod-no-redis')
      ).resolves.toBe(false);
    } finally {
      vi.unstubAllEnvs();
      warnSpy.mockRestore();
    }
  });

  it('falls back to bounded in-memory sliding-window enforcement when Redis is unconfigured and replenishes after expiry', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (
        let i = 0;
        i < giglMerchantProbeBudget.MAX_DISCOVERIES_PER_MERCHANT_WINDOW;
        i += 1
      ) {
        await expect(
          giglMerchantProbeBudget.tryConsume('merchant-1')
        ).resolves.toBe(true);
      }
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-1')
      ).resolves.toBe(false);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-2')
      ).resolves.toBe(true);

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
