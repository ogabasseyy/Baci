import { describe, expect, it } from 'vitest';
import { giftCardWalletReviewSchema } from './gift-card-wallet-review';

describe('giftCardWalletReviewSchema', () => {
  it.each([
    '1',
    '2844',
    '1234567890123456',
  ])('accepts the product ID %s', (productId) => {
    expect(giftCardWalletReviewSchema.parse({ productId })).toEqual({
      productId,
    });
  });

  it.each([
    null,
    2844,
    '',
    '2844a',
    '2844 ',
    '12345678901234567',
  ])('rejects an invalid product ID %s', (productId) => {
    expect(giftCardWalletReviewSchema.safeParse({ productId }).success).toBe(
      false
    );
  });
});
