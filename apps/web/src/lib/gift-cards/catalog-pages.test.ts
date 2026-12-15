import { expect, it } from 'vitest';
import {
  getGiftCardAmount,
  getGiftCardFamily,
  getIndexableGiftCardPaths,
  giftCardFamilies,
} from './catalog-pages';

it('lists only the reviewed canonicals and no variant, wallet or quote URLs', () => {
  expect(getIndexableGiftCardPaths()).toEqual([
    '/gift-cards',
    '/gift-cards/playstation-store',
    '/gift-cards/playstation-store/us',
    '/gift-cards/nintendo-eshop',
    '/gift-cards/nintendo-eshop/us',
    '/gift-cards/xbox',
    '/gift-cards/xbox/us',
  ]);
});

it('resolves an amount to the exact SKU for the requested market', () => {
  const nintendo = getGiftCardFamily('nintendo-eshop');
  const us = nintendo?.markets.find((market) => market.slug === 'us');
  const france = nintendo?.markets.find((market) => market.slug === 'fr');
  expect(us && getGiftCardAmount(us, '10')).toEqual([10, '2667']);
  expect(france && getGiftCardAmount(france, '15')).toEqual([15, '2065']);
  expect(france && getGiftCardAmount(france, '10')).toBeUndefined();
  expect(us && getGiftCardAmount(us, ['10', '20'])).toBeUndefined();
  expect(getGiftCardFamily('constructor')).toBeUndefined();
});

it('has one SKU per market and amount and no duplicated SKU across markets', () => {
  const ids: string[] = [];
  for (const { markets } of giftCardFamilies) {
    for (const { amounts } of markets) {
      expect(new Set(amounts.map(([amount]) => amount)).size).toBe(
        amounts.length
      );
      ids.push(...amounts.map(([, id]) => id));
    }
  }
  expect(new Set(ids).size).toBe(ids.length);
});
