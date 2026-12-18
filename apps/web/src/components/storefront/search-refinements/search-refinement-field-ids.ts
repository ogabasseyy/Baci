export interface SearchRefinementFieldIds {
  brandSearch: string;
  category: string;
  condition: string;
  maxPrice: string;
  minPrice: string;
  minRating: string;
  processor: string;
}

function slugifyBrandOption(brand: string): string {
  return (
    brand
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'option'
  );
}

/**
 * Builds deterministic, filter-stable element IDs for brand checkboxes from
 * the full deduplicated brand list under a dedicated `-brand-option-`
 * namespace, tracking all assigned IDs so slug collisions (including brands
 * ending in `-2` or named `Search`) never collide or shift while filtering.
 */
export function buildSearchRefinementBrandIds(
  prefix: string,
  brands: readonly string[]
): Map<string, string> {
  const ids = new Map<string, string>();
  const usedIds = new Set<string>();

  for (const brand of brands) {
    if (ids.has(brand)) continue;
    const baseId = `${prefix}-brand-option-${slugifyBrandOption(brand)}`;
    let candidate = baseId;
    let suffix = 2;
    while (usedIds.has(candidate)) {
      candidate = `${baseId}-${suffix}`;
      suffix += 1;
    }
    usedIds.add(candidate);
    ids.set(brand, candidate);
  }

  return ids;
}

/**
 * Builds unique, deterministic element IDs for a mounted instance of
 * SearchRefinementFields so desktop and mobile sheet controls never collide.
 */
export function getSearchRefinementFieldIds(
  prefix: string
): SearchRefinementFieldIds {
  return {
    brandSearch: `${prefix}-brand-search`,
    category: `${prefix}-category`,
    condition: `${prefix}-condition`,
    maxPrice: `${prefix}-max-price`,
    minPrice: `${prefix}-min-price`,
    minRating: `${prefix}-min-rating`,
    processor: `${prefix}-processor`,
  };
}
