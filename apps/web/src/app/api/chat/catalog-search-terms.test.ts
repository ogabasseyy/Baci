import { expect, it } from 'vitest';
import {
  catalogSearchTerms,
  merchantSearchTerms,
} from './catalog-search-terms';

it('keeps merchandise identity separate from an explicit price constraint', () => {
  expect(
    merchantSearchTerms('How much is the linen dress under ₦50,000?', 'NGN')
  ).toBe('linen dress');
  expect(merchantSearchTerms("How much is Levi's 501?", 'NGN')).toContain(
    '501'
  );
});
it('preserves the category for merchant search while keeping unqualified discovery empty', () => {
  expect(catalogSearchTerms('Which laptop should I buy?')).toBe('');
  expect(catalogSearchTerms('Which Dell laptop should I buy?', true)).toBe(
    'Dell laptop'
  );
  expect(catalogSearchTerms('')).toBe('');
});
