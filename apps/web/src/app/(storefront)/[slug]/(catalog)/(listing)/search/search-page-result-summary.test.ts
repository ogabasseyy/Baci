import { expect, it } from 'vitest';
import { formatSearchPageSummary } from './search-page-result-summary';

it('distinguishes gift cards, mixed results, and search failures', () => {
  const options = {
    query: 'phone',
    searchQuery: 'phone',
    visibleCount: 1,
    totalCount: 1,
    page: 1,
    hasGiftCards: true,
    searchFailed: false,
  };
  expect(formatSearchPageSummary(options)).toBe(
    '1 result for “phone” Gift cards also match your search.'
  );
  expect(formatSearchPageSummary({ ...options, visibleCount: 0 })).toBe(
    'Gift cards matching your search'
  );
  expect(
    formatSearchPageSummary({
      ...options,
      hasGiftCards: false,
      searchFailed: true,
    })
  ).toBe("We couldn't load results for “phone”.");
});
