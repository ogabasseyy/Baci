import { expect, it } from 'vitest';

it('binds a capacity only when the whole remaining catalogue request is that option', async () => {
  const { catalogSearchTerms } = await import('./fast-catalog-intent');
  expect(catalogSearchTerms('Actually I need 512GB')).toBe('512GB');
  expect(catalogSearchTerms('My username is 512GB')).not.toBe('512GB');
});

it('keeps the brand independent of the category in catalogue operands', async () => {
  const { catalogSearchTerms } = await import('./fast-catalog-intent');
  expect(catalogSearchTerms('Which laptop should I buy?')).toBe('');
  expect(catalogSearchTerms('Which Dell laptop should I buy?')).toBe('Dell');
  expect(catalogSearchTerms('Which Dell laptop should I buy?', true)).toBe(
    'Dell laptop'
  );
});
