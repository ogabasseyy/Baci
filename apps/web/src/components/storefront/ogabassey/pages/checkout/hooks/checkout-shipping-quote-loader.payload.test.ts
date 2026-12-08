import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadCheckoutShippingQuotes } from './checkout-shipping-quote-loader';
import {
  createQuoteLoaderTestState,
  quoteResponse,
  receiver,
} from './checkout-shipping-quote-loader.test-helpers';

describe('loadCheckoutShippingQuotes item payload mapping', () => {
  beforeEach(() => {
    global.fetch = vi.fn().mockResolvedValue(quoteResponse());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('threads valid UUID product_id and uses value 0 for quiz-voucher items', async () => {
    const productId = '550e8400-e29b-41d4-a716-446655440000';
    const state = createQuoteLoaderTestState();

    await loadCheckoutShippingQuotes(
      receiver,
      [
        {
          id: productId,
          name: 'iPhone 15',
          quantity: 1,
          price: 450_000,
          quizAwardId: 'award-1',
          quizVoucherToken: 'token-1',
        },
        {
          id: 'non-uuid-legacy-id',
          name: 'Case',
          quantity: 2,
          price: 5_000,
        },
      ],
      state
    );

    const requestBody = JSON.parse(
      String((global.fetch as ReturnType<typeof vi.fn>).mock.calls[0]?.[1]?.body)
    );
    expect(requestBody.items).toEqual([
      {
        product_id: productId,
        name: 'iPhone 15',
        quantity: 1,
        weight: 1,
        value: 0,
      },
      {
        name: 'Case',
        quantity: 2,
        weight: 1,
        value: 5_000,
      },
    ]);
  });
});
