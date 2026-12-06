import { describe, expect, it } from 'vitest';
import { isValidChannel, PAYMENT_CHANNELS } from './paystack-channels';

describe('paystack-channels', () => {
  it('includes card, apple_pay, and google_pay as valid Paystack channels', () => {
    expect(PAYMENT_CHANNELS).toContain('card');
    expect(PAYMENT_CHANNELS).toContain('apple_pay');
    expect(PAYMENT_CHANNELS).toContain('google_pay');
    expect(isValidChannel('card')).toBe(true);
    expect(isValidChannel('apple_pay')).toBe(true);
    expect(isValidChannel('google_pay')).toBe(true);
    expect(isValidChannel('crypto')).toBe(false);
  });
});
