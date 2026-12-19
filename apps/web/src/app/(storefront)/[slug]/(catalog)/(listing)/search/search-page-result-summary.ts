import { formatSearchSummary } from './search-page-summary';

export function formatSearchPageSummary({
  hasGiftCards,
  searchFailed,
  query,
  searchQuery,
  totalCount,
  visibleCount,
  page,
}: {
  hasGiftCards: boolean;
  searchFailed: boolean;
  query: string;
  searchQuery: string;
  totalCount: number;
  visibleCount: number;
  page: number;
}) {
  if (hasGiftCards && visibleCount === 0)
    return 'Gift cards matching your search';
  if (searchFailed) return `We couldn't load results for “${query}”.`;
  const summary = formatSearchSummary({
    query: searchQuery,
    totalCount,
    visibleCount,
    page,
  });
  return hasGiftCards
    ? `${summary} Gift cards also match your search.`
    : summary;
}
