import { expect, it } from 'vitest';
import { getIndexableGiftCardPaths } from './get-indexable-gift-card-paths';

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
