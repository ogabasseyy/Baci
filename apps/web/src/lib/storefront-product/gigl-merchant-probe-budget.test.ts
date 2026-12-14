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

  it('caps cold GIGL benchmark discoveries per merchant within a 10-minute window and replenishes after expiry', () => {
    for (
      let i = 0;
      i < giglMerchantProbeBudget.MAX_DISCOVERIES_PER_MERCHANT_WINDOW;
      i += 1
    ) {
      expect(giglMerchantProbeBudget.tryConsume('merchant-1')).toBe(true);
    }
    expect(giglMerchantProbeBudget.tryConsume('merchant-1')).toBe(false);
    // Independent merchants maintain separate budgets
    expect(giglMerchantProbeBudget.tryConsume('merchant-2')).toBe(true);

    vi.advanceTimersByTime(
      giglMerchantProbeBudget.MERCHANT_DISCOVERY_WINDOW_MS + 1
    );
    expect(giglMerchantProbeBudget.tryConsume('merchant-1')).toBe(true);
  });
});
