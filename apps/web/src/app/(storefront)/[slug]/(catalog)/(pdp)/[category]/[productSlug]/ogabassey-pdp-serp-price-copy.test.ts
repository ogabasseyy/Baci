import { describe, expect, it } from 'vitest';
import {
  formatOgabasseySerpStartingPrice,
  textMentionsCurrencyAmount,
} from './ogabassey-pdp-serp-price-copy';

describe('ogabassey-pdp-serp-price-copy', () => {
  it('detects exact live currency amounts without matching unrelated fee or face-value amounts', () => {
    expect(
      textMentionsCurrencyAmount(
        'Includes optional ₦15,000 screen protection plan across Nigeria.',
        390_500,
        'NGN'
      )
    ).toBe(false);
    expect(
      textMentionsCurrencyAmount(
        'Ogabassey Gift Card ₦50,000 in Nigeria',
        47_500,
        'NGN'
      )
    ).toBe(false);
    expect(
      textMentionsCurrencyAmount(
        'Available from NGN 390500.00 in Lagos.',
        390_500,
        'NGN'
      )
    ).toBe(true);
    expect(formatOgabasseySerpStartingPrice(390_500, true, 'NGN').label).toBe(
      'From ₦390,500'
    );
  });

  it('compares fractional non-NGN prices without integer rounding false positives', () => {
    expect(
      textMentionsCurrencyAmount('Available from £391 in London.', 390.5, 'GBP')
    ).toBe(false);
    expect(
      textMentionsCurrencyAmount(
        'Available from £390.50 in London.',
        390.5,
        'GBP'
      )
    ).toBe(true);
  });
});
