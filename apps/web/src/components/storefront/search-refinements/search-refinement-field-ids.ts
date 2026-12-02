export interface SearchRefinementFieldIds {
  brandOption: (index: number) => string;
  brandSearch: string;
  category: string;
  condition: string;
  maxPrice: string;
  minPrice: string;
  minRating: string;
  processor: string;
}

/**
 * Builds unique, deterministic element IDs for a mounted instance of
 * SearchRefinementFields so desktop and mobile sheet controls never collide.
 */
export function getSearchRefinementFieldIds(
  prefix: string
): SearchRefinementFieldIds {
  return {
    brandOption: (index: number) => `${prefix}-brand-${index}`,
    brandSearch: `${prefix}-brand-search`,
    category: `${prefix}-category`,
    condition: `${prefix}-condition`,
    maxPrice: `${prefix}-max-price`,
    minPrice: `${prefix}-min-price`,
    minRating: `${prefix}-min-rating`,
    processor: `${prefix}-processor`,
  };
}
