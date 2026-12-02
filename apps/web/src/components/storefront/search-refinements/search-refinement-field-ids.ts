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
 * the full deduplicated brand list, appending a numeric suffix on slug
 * collisions so filtering never shifts an existing option's ID.
 */
export function buildSearchRefinementBrandIds(
  prefix: string,
  brands: readonly string[]
): Map<string, string> {
  const ids = new Map<string, string>();
  const slugCounts = new Map<string, number>();

  for (const brand of brands) {
    if (ids.has(brand)) continue;
    const baseSlug = slugifyBrandOption(brand);
    const count = (slugCounts.get(baseSlug) ?? 0) + 1;
    slugCounts.set(baseSlug, count);
    const suffix = count === 1 ? baseSlug : `${baseSlug}-${count}`;
    ids.set(brand, `${prefix}-brand-${suffix}`);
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
