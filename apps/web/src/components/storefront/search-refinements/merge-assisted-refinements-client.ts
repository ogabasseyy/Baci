import type {
  SearchAssistanceProposal,
  SearchRefinements,
} from '@baci/shared/lib';
import { resetRefinementsForQuery } from '@baci/shared/lib/reset-refinements-for-query';
import { parseSearchRefinementsClient } from './parse-search-refinements-client';

export function mergeAssistedRefinementsClient(
  current: SearchRefinements,
  proposal: SearchAssistanceProposal,
  committedQuery: string
): SearchRefinements {
  const base = resetRefinementsForQuery(
    committedQuery,
    proposal.query,
    current
  );
  const next = { ...base, ...proposal.filters };
  const parsed = parseSearchRefinementsClient({
    brand: next.brands,
    category: next.categoryId,
    condition: next.condition,
    processor: next.processor,
    minPrice: next.minPrice?.toString(),
    maxPrice: next.maxPrice?.toString(),
    sort: next.sort,
    minRating: next.minRating?.toString(),
  });
  if (!parsed.success) {
    throw new Error(parsed.error);
  }
  return parsed.data;
}
