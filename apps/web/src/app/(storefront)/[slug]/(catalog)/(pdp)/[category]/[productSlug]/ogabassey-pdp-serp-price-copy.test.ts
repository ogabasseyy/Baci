import { describe, expect, it } from 'vitest';
import {
  formatOgabasseySerpStartingPrice,
  productIdentityHasSameCurrencyDenomination,
  textMentionsCurrencyAmount,
} from './ogabassey-pdp-serp-price-copy';

describe('ogabassey-pdp-serp-price-copy', () => {
  it('detects exact live currency amounts without matching unrelated fee amounts', () => {
    expect(
      textMentionsCurrencyAmount(
        'Includes optional ₦15,000 screen protection plan across Nigeria.',
        390_500,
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
  });

  it('detects same-currency denominations in product names without matching foreign-currency denominations', () => {
    expect(
      productIdentityHasSameCurrencyDenomination(
        'Ogabassey Gift Card ₦50,000',
        'NGN'
      )
    ).toBe(true);
    expect(
      productIdentityHasSameCurrencyDenomination('PSN Gift Card £50 GBP', 'NGN')
    ).toBe(false);
    expect(formatOgabasseySerpStartingPrice(390_500, true, 'NGN').label).toBe(
      'From ₦390,500'
    );
  });
});
