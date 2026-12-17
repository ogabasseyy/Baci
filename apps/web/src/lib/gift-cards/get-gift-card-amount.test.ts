import { expect, it } from 'vitest';
import { getGiftCardAmount } from './get-gift-card-amount';
import { getGiftCardFamily } from './get-gift-card-family';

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
