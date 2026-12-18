import { expect, it } from 'vitest';
import { giftCardFamilies } from './catalog-pages';
import { getGiftCardCatalogPath } from './get-gift-card-catalog-path';

it('builds country paths', () => {
  const family = giftCardFamilies[0];
  expect(getGiftCardCatalogPath(family, family.markets[0])).toBe(
    '/gift-cards/brands/playstation-store/us'
  );
});
