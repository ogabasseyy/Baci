import { expect, it } from 'vitest';
import { catalogMatchesModel } from './fast-catalog-model';

it.each([
  "Levi's 501",
  'Levi’s 501',
  'Levis 501',
])('preserves the product identifier through punctuation sanitization for %s', (query) => {
  expect(catalogMatchesModel(query, "Levi's 501", null)).toBe(true);
  expect(catalogMatchesModel(query, 'Levi’s 501', null)).toBe(true);
  expect(catalogMatchesModel(query, 'Levi’s 502', null)).toBe(false);
});
