import { describe, expect, it } from 'vitest';
import { toClientQuoteItemPayload } from './to-client-quote-item-payload';

const VALID_UUID = '550e8400-e29b-41d4-a716-446655440000';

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
