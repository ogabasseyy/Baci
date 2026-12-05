import { expect, it } from 'vitest';
import { getPhoneListingSearchTerms } from './get-phone-listing-search-terms';

it('does not request a duplicate unqualified page with no preferences', () => {
  expect(
    getPhoneListingSearchTerms({ storage: [], colors: [], conditions: [] })
  ).toEqual({ terms: [], exhaustive: true });
});

it('combines unique capacities, finishes and conditions', () => {
  expect(
    getPhoneListingSearchTerms({
      storage: [1024, 1024, 256],
      colors: ['black', 'white'],
      conditions: ['open_box'],
    }).terms
  ).toEqual([
    ['1TB', 'black', 'open box'],
    ['256GB', 'black', 'open box'],
    ['1TB', 'white', 'open box'],
    ['256GB', 'white', 'open box'],
  ]);
});

it('bounds the search fan-out when multiple axes have choices', () => {
  const { terms: searches, exhaustive } = getPhoneListingSearchTerms({
    storage: [64, 128, 256, 512],
    colors: ['black', 'white', 'blue'],
    conditions: ['new', 'used'],
  });
  expect(exhaustive).toBe(false);
  expect(searches).toHaveLength(6);
  expect(new Set(searches.map((terms) => terms.join(' '))).size).toBe(6);
  expect(searches.every((terms) => terms.length === 3)).toBe(true);
  expect([...new Set(searches.map(([storage]) => storage))].sort()).toEqual([
    '128GB',
    '256GB',
    '512GB',
    '64GB',
  ]);
  expect([...new Set(searches.map(([, color]) => color))].sort()).toEqual([
    'black',
    'blue',
    'white',
  ]);
  expect(
    [...new Set(searches.map(([, , condition]) => condition))].sort()
  ).toEqual(['new', 'used']);
});
