import { describe, expect, it } from 'vitest';
import { cacheInvalidationDrainCronResponseSchemas } from './cache-invalidation-drain-cron';

const broadClaim = {
  attempts: 1,
  claim_token: '11111111-1111-4111-8111-111111111111',
  generation: 2,
  merchant_id: '22222222-2222-4222-8222-222222222222',
  product_slugs: ['cache-phone'],
  related_identifiers: ['shop-one', 'shop.example.com'],
  target_id: 'shop-one',
  target_kind: 'storefront_slug',
};

const productClaim = {
  ...broadClaim,
  product_slugs: ['cache-phone'],
  related_identifiers: [],
  target_id: 'cache-phone',
  target_kind: 'storefront_product',
};

describe('cacheInvalidationDrainCronResponseSchemas', () => {
  it('accepts at most 5 broad claims and at most 20 total claims per RPC batch', () => {
    const fiveBroad = Array.from({ length: 5 }, (_, index) => ({
      ...broadClaim,
      target_id: `shop-${index}`,
    }));
    expect(
      cacheInvalidationDrainCronResponseSchemas.claims.safeParse(fiveBroad)
        .success
    ).toBe(true);
    expect(
      cacheInvalidationDrainCronResponseSchemas.claims.safeParse([
        ...fiveBroad,
        { ...broadClaim, target_id: 'shop-overflow' },
      ]).success
    ).toBe(false);

    const mixedTwenty = [
      ...fiveBroad,
      ...Array.from({ length: 15 }, (_, index) => ({
        ...productClaim,
        target_id: `product-${index}`,
      })),
    ];
    expect(
      cacheInvalidationDrainCronResponseSchemas.claims.safeParse(mixedTwenty)
        .success
    ).toBe(true);
    expect(
      cacheInvalidationDrainCronResponseSchemas.claims.safeParse([
        ...mixedTwenty,
        { ...productClaim, target_id: 'product-overflow' },
      ]).success
    ).toBe(false);
  });

  it('accepts only a boolean dead-letter alert state', () => {
    expect(
      cacheInvalidationDrainCronResponseSchemas.claims.safeParse([]).success
    ).toBe(true);
    expect(
      cacheInvalidationDrainCronResponseSchemas.deadLetters.safeParse(true)
        .success
    ).toBe(true);
    expect(
      cacheInvalidationDrainCronResponseSchemas.deadLetters.safeParse('true')
        .success
    ).toBe(false);
  });
});
