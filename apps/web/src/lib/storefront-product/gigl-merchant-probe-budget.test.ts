import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { giglMerchantProbeBudget } from './gigl-merchant-probe-budget';

describe('giglMerchantProbeBudget', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    giglMerchantProbeBudget.resetForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('caps per-instance cold GIGL discoveries per merchant, emits one structured alert warning per exhausted window, and replenishes after expiry', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (
        let i = 0;
        i < giglMerchantProbeBudget.MAX_DISCOVERIES_PER_MERCHANT_WINDOW;
        i += 1
      ) {
        expect(giglMerchantProbeBudget.tryConsume('merchant-1')).toBe(true);
      }
      expect(giglMerchantProbeBudget.tryConsume('merchant-1')).toBe(false);
      expect(giglMerchantProbeBudget.tryConsume('merchant-1')).toBe(false);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledWith(
        'GIGL schema probe per-instance budget exhausted',
        expect.objectContaining({
          merchantId: 'merchant-1',
          maxDiscoveriesPerWindow:
            giglMerchantProbeBudget.MAX_DISCOVERIES_PER_MERCHANT_WINDOW,
        })
      );

      expect(giglMerchantProbeBudget.tryConsume('merchant-2')).toBe(true);

      vi.advanceTimersByTime(
        giglMerchantProbeBudget.MERCHANT_DISCOVERY_WINDOW_MS + 1
      );
      expect(giglMerchantProbeBudget.tryConsume('merchant-1')).toBe(true);
    } finally {
      warnSpy.mockRestore();
    }
  });
});
