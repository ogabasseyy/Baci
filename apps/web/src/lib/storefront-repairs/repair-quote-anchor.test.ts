import { expect, it } from 'vitest';
import { repairQuoteAnchor } from './repair-quote-anchor';

it('keeps the quote identifier in the storefront anchor', () => {
  const quoteId = '1eb44833-04ef-42a6-818e-38263da2bf76';
  expect(repairQuoteAnchor(quoteId)).toBe(`repair-${quoteId}`);
});
