import { expect, it } from 'vitest';
import { readFastCatalogCurrencySuffix } from './read-fast-catalog-currency-suffix';

it('preserves standalone corrections and stops at a new request', () => {
  expect(
    readFastCatalogCurrencySuffix(' USD . CAD').tokens.map(
      (token) => token.code
    )
  ).toEqual(['USD', 'CAD']);
  expect(readFastCatalogCurrencySuffix('. Try Samsung models').length).toBe(0);
});
