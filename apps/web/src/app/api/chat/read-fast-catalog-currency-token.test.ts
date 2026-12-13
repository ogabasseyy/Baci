import { expect, it } from 'vitest';
import { readFastCatalogCurrencyToken } from './read-fast-catalog-currency-token';

it.each([
  ['NGN 400000', 'NGN'],
  ['naira 400000', 'NGN'],
  ['₦400000', 'NGN'],
  ['GHS 2000', 'GHS'],
  ['£500', 'GBP'],
] as const)('reads the attached currency for %s', (text, code) => {
  expect(readFastCatalogCurrencyToken(text, true)).toMatchObject({ code });
});

it.each([
  'Pixel 8',
  'S24',
  'all brands',
])('does not treat %s as a currency token', (text) => {
  expect(readFastCatalogCurrencyToken(text, true)).toBeUndefined();
});
