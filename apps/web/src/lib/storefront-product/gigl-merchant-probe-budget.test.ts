import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetRedis, mockLimit } = vi.hoisted(() => ({
  mockGetRedis: vi.fn<() => object | null>(() => null),
  mockLimit: vi.fn(),
}));

vi.mock('@/lib/redis', () => ({
  getRedis: () => mockGetRedis(),
}));

vi.mock('@upstash/ratelimit', () => ({
  Ratelimit: class MockRatelimit {
    static slidingWindow = vi.fn(() => 'sliding-4-10m');
    limit = (...args: unknown[]) => mockLimit(...args);
  },
}));

import { giglMerchantProbeBudget } from './gigl-merchant-probe-budget';

describe('giglMerchantProbeBudget', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    mockGetRedis.mockReturnValue(null);
    giglMerchantProbeBudget.resetForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('enforces a merchant-global sliding-window cap across serverless instances via Upstash Redis when configured', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockGetRedis.mockReturnValue({ client: 'upstash' });
      mockLimit
        .mockResolvedValueOnce({ success: true })
        .mockResolvedValueOnce({ success: false });

      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-global')
      ).resolves.toBe(true);
      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-global')
      ).resolves.toBe(false);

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

  it('fails closed without granting per-instance in-memory allowances when configured Redis rejects or times out', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockGetRedis.mockReturnValue({ client: 'upstash' });
      mockLimit
        .mockRejectedValueOnce(new Error('upstash connection reset'))
        .mockImplementationOnce(() => new Promise<never>(() => {}));

      await expect(
        giglMerchantProbeBudget.tryConsume('merchant-redis-down')
      ).resolves.toBe(false);

      const timedOutAttempt = giglMerchantProbeBudget.tryConsume(
        'merchant-redis-down'
      );
      await vi.advanceTimersByTimeAsync(400);
      await expect(timedOutAttempt).resolves.toBe(false);

      expect(warnSpy).toHaveBeenCalledTimes(2);
      expect(warnSpy).toHaveBeenCalledWith(
        'GIGL schema probe Redis limiter unavailable; failing closed',
        expect.objectContaining({
          merchantId: 'merchant-redis-down',
          scope: 'redis-global',
        })
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('falls back to bounded in-memory sliding-window enforcement when Redis is unavailable and replenishes after expiry', async () => {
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
