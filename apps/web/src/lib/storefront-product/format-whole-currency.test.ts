import { describe, expect, it } from 'vitest';
import { formatWholeCurrency } from './format-whole-currency';

describe('formatWholeCurrency', () => {
  it('rounds NGN amounts to whole currency units without decimals', () => {
    expect(formatWholeCurrency(499999.6, 'ngn')).toBe('₦500,000');
  });

  it('preserves standard fractional precision for non-NGN currencies', () => {
    expect(formatWholeCurrency(499.5, 'usd')).toBe('$499.50');
  });
});
