import { describe, expect, it } from 'vitest';
import { resolvePinnedReceiptTaxBasis } from './resolve-pinned-receipt-tax-basis';

describe('resolvePinnedReceiptTaxBasis', () => {
  it('returns an explicit taxBasis without recalculating', () => {
    expect(
      resolvePinnedReceiptTaxBasis({
        taxBasis: 'inclusive',
        total: 107500,
        subtotal: 100000,
        shippingFee: 0,
        discountAmount: 0,
        taxAmount: 7500,
      })
    ).toBe('inclusive');
    expect(
      resolvePinnedReceiptTaxBasis({
        taxBasis: 'exclusive',
        total: 100000,
        subtotal: 100000,
        shippingFee: 0,
        discountAmount: 0,
        taxAmount: 7500,
      })
    ).toBe('exclusive');
  });

  it('infers exclusive tax basis when total equals pretax plus tax', () => {
    expect(
      resolvePinnedReceiptTaxBasis({
        taxBasis: null,
        total: 108500,
        subtotal: 100000,
        shippingFee: 2000,
        giftWrappingFee: 1000,
        discountAmount: 2000,
        taxAmount: 7500,
      })
    ).toBe('exclusive');
  });

  it('infers inclusive tax basis when total equals pretax including fees', () => {
    expect(
      resolvePinnedReceiptTaxBasis({
        taxBasis: null,
        total: 101000,
        subtotal: 100000,
        shippingFee: 2000,
        giftWrappingFee: 1000,
        discountAmount: 2000,
        taxAmount: 6976.74,
      })
    ).toBe('inclusive');
  });

  it('returns undefined when tax is zero, unreconciled, or non-finite', () => {
    expect(
      resolvePinnedReceiptTaxBasis({
        total: 100000,
        subtotal: 100000,
        shippingFee: 0,
        discountAmount: 0,
        taxAmount: 0,
      })
    ).toBeUndefined();
    expect(
      resolvePinnedReceiptTaxBasis({
        total: 105000,
        subtotal: 100000,
        shippingFee: 0,
        discountAmount: 0,
        taxAmount: 7500,
      })
    ).toBeUndefined();
    expect(
      resolvePinnedReceiptTaxBasis({
        total: Number.NaN,
        subtotal: 100000,
        shippingFee: 0,
        discountAmount: 0,
        taxAmount: 7500,
      })
    ).toBeUndefined();
  });
});
