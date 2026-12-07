import { describe, expect, it } from 'vitest';
import {
  resolveQuoteItemProductId,
  resolveQuoteItemValue,
  toClientQuoteItemPayload,
} from './quote-item-payload';

const VALID_UUID = '550e8400-e29b-41d4-a716-446655440000';
const SECOND_UUID = '660e8400-e29b-41d4-a716-446655440001';

describe('resolveQuoteItemProductId', () => {
  it('prefers valid UUID on product_id and trims whitespace', () => {
    expect(
      resolveQuoteItemProductId({
        product_id: `  ${VALID_UUID}  `,
        id: SECOND_UUID,
      })
    ).toBe(VALID_UUID);
  });

  it('falls back to id when product_id is absent and id is a valid UUID', () => {
    expect(resolveQuoteItemProductId({ id: VALID_UUID })).toBe(VALID_UUID);
  });

  it('returns undefined when product_id or id is synthetic or non-UUID', () => {
    expect(resolveQuoteItemProductId({ product_id: 'prod-1' })).toBeUndefined();
    expect(
      resolveQuoteItemProductId({ id: 'phone-cart-line' })
    ).toBeUndefined();
    expect(resolveQuoteItemProductId({ id: 42 })).toBeUndefined();
    expect(resolveQuoteItemProductId({})).toBeUndefined();
  });

  it('does not fall back to a valid UUID id when product_id is invalid', () => {
    expect(
      resolveQuoteItemProductId({
        product_id: 'legacy-non-uuid',
        id: VALID_UUID,
      })
    ).toBeUndefined();
  });
});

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

describe('toClientQuoteItemPayload', () => {
  it('maps valid UUIDs, weight default 1, and voucher/negotiated values', () => {
    expect(
      toClientQuoteItemPayload({
        id: VALID_UUID,
        name: 'iPhone 15',
        quantity: 2,
        price: 450_000,
        negotiatedPrice: 420_000,
      })
    ).toEqual({
      product_id: VALID_UUID,
      name: 'iPhone 15',
      quantity: 2,
      weight: 1,
      value: 420_000,
    });

    const synthetic = toClientQuoteItemPayload({
      id: 'non-uuid-item',
      name: 'Quiz Prize',
      quantity: 1,
      price: 100_000,
      quizAwardId: 'award-1',
      quizVoucherToken: 'token-1',
    });
    expect(synthetic).toEqual({
      name: 'Quiz Prize',
      quantity: 1,
      weight: 1,
      value: 0,
    });
    expect(synthetic).not.toHaveProperty('product_id');
  });
});
