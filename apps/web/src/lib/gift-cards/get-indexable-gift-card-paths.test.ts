import { expect, it } from 'vitest';
import { getIndexableGiftCardPaths } from './get-indexable-gift-card-paths';

it('lists only the reviewed canonicals and no variant, wallet or quote URLs', () => {
  expect(getIndexableGiftCardPaths()).toEqual([
    '/gift-cards',
    '/gift-cards/brands/playstation-store',
    '/gift-cards/brands/playstation-store/us',
    '/gift-cards/brands/nintendo-eshop',
    '/gift-cards/brands/nintendo-eshop/us',
    '/gift-cards/brands/xbox',
    '/gift-cards/brands/xbox/us',
  ]);
});
