import { afterEach, expect, it, vi } from 'vitest';
import { getGiftCardReplacement } from './get-gift-card-replacement';

afterEach(() => vi.unstubAllEnvs());

it('only returns the exact enabled digital replacement for the US $4 listing', () => {
  expect(
    getGiftCardReplacement('playstation-store-us-gift-card-4')
  ).toBeUndefined();
  vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW_USD_CENTS', '{"3633":442}');
  expect(
    getGiftCardReplacement('playstation-store-us-gift-card-4')
  ).toMatchObject({
    id: '3633',
    brand: 'PlayStation Store',
    denomination: 4,
    usdCents: 442,
  });
  expect(
    getGiftCardReplacement('playstation-store-us-gift-card-2')
  ).toBeUndefined();
  expect(getGiftCardReplacement('psn-gift-card-gbp-10')).toBeUndefined();
});
