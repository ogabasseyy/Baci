import { afterEach, expect, it, vi } from 'vitest';
import {
  findGiftCardPreviewMatches,
  getGiftCardReplacement,
} from './preview-catalog';

afterEach(() => vi.unstubAllEnvs());

it('finds the US PlayStation pilot card for PSN searches', () => {
  vi.stubEnv('OGABASSEY_GIFT_CARD_PREVIEW_USD_CENTS', '{"2844":1028}');
  expect(findGiftCardPreviewMatches('PSN US $10')).toEqual([
    { id: '2844', brand: 'PlayStation Store', denomination: 10 },
  ]);
});

it('matches configured gift cards by brand and never returns supplier costs', () => {
  vi.stubEnv(
    'OGABASSEY_GIFT_CARD_PREVIEW_USD_CENTS',
    '{"3007":630,"2067":615}'
  );
  expect(findGiftCardPreviewMatches('Amazon gift card')).toEqual([
    { id: '3007', brand: 'Amazon', denomination: 5 },
  ]);
  expect(findGiftCardPreviewMatches('gift cards')).toHaveLength(2);
  expect(findGiftCardPreviewMatches('iPhone')).toEqual([]);
});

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

it.each([
  ['PSN US $10', ['2844']],
  ['PlayStation USD 4', ['3633']],
  ['PSN 4 USD', ['3633']],
  ['PlayStation $5', []],
  ['PlayStation $4.50', []],
  ['PSN gift card', ['2844', '3633']],
])('uses the requested denomination in %s', (query, ids) => {
  vi.stubEnv(
    'OGABASSEY_GIFT_CARD_PREVIEW_USD_CENTS',
    '{"2844":1027,"3633":442}'
  );
  expect(findGiftCardPreviewMatches(query).map((card) => card.id)).toEqual(ids);
});
