'use client';
import {
  buildCatalogSearchSuggestions,
  buildRefinedSearchHref,
  type ProductConditionLabelPreset,
  type SearchRefinements,
  type SearchSuggestionProduct,
} from '@baci/shared/lib';
import { mergeAssistedRefinementsClient as mergeAssistedRefinements } from '@/components/storefront/search-refinements/merge-assisted-refinements-client';
export function SearchAssistance({
  query,
  resultQuery,
  products,
  criteria,
  basePath,
  conditionPreset,
  currency,
}: {
  query: string;
  resultQuery: string;
  products: SearchSuggestionProduct[];
  criteria: SearchRefinements;
  basePath: string;
  conditionPreset?: ProductConditionLabelPreset;
  currency: string;
}) {
  const suggestions = buildCatalogSearchSuggestions(
    query,
    resultQuery,
    products,
    {
      conditionPreset,
      currency,
    }
  ).filter((suggestion) => {
    try {
      mergeAssistedRefinements(criteria, suggestion.proposal, resultQuery);
      return true;
    } catch {
      return false;
    }
  });
  if (!suggestions.length) return null;
  return (
    <fieldset
      aria-label="Search suggestions"
      className="mt-2 flex gap-2 overflow-x-auto pb-2"
    >
      {suggestions.map((suggestion) => (
        <a
          key={suggestion.label}
          href={buildRefinedSearchHref(
            basePath,
            suggestion.proposal.query,
            mergeAssistedRefinements(criteria, suggestion.proposal, resultQuery)
          )}
          className="flex min-h-11 shrink-0 items-center rounded-full border border-store-background-text/20 px-4 text-sm text-store-background-text"
        >
          {suggestion.label}
        </a>
      ))}
    </fieldset>
  );
}
