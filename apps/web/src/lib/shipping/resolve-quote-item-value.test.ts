import { describe, expect, it } from 'vitest';
import { resolveQuoteItemValue } from './resolve-quote-item-value';

describe('resolveQuoteItemValue', () => {
  it('uses negotiatedPrice when present (including 0) and otherwise price', () => {
    expect(resolveQuoteItemValue({ price: 50_000 })).toBe(50_000);
    expect(
      resolveQuoteItemValue({ price: 50_000, negotiatedPrice: 42_500 })
    ).toBe(42_500);
    expect(resolveQuoteItemValue({ price: 50_000, negotiatedPrice: 0 })).toBe(
      0
    );
  });

  it('returns 0 only when both quizAwardId and quizVoucherToken are present', () => {
    expect(
      resolveQuoteItemValue({
        price: 50_000,
        negotiatedPrice: 45_000,
        quizAwardId: 'award-1',
        quizVoucherToken: 'token-1',
      })
    ).toBe(0);

    expect(
      resolveQuoteItemValue({
        price: 50_000,
        negotiatedPrice: 45_000,
        quizAwardId: 'award-1',
      })
    ).toBe(45_000);

    expect(
      resolveQuoteItemValue({
        price: 50_000,
        quizVoucherToken: 'token-1',
      })
    ).toBe(50_000);
  });
});
