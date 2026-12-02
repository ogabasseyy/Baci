import { expect, it } from 'vitest';
import { getGiftCardProductPath } from './get-gift-card-product-path';

it('keeps digital checkout links separate from existing catalog product pages', () => {
  expect(getGiftCardProductPath('3633')).toBe(
    '/gift-cards/buy/playstation-store-us-gift-card-4'
  );
  expect(getGiftCardProductPath('2844')).toBe(
    '/gift-cards/buy/playstation-store-us-gift-card-10'
  );
  expect(getGiftCardProductPath('another&card')).toBe(
    '/gift-cards?selection=another%26card'
  );
});
