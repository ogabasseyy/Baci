import { SUPPLEMENTARY_PRODUCT_GUIDE_BRAND_ALIASES } from '@/config/product-guide-brand-aliases';
import { CONTENT_CLUSTER_SUPPORT } from '@/config/storefront-content-clusters';
import type { SupportedClusterCategory } from '@/lib/storefront-content/content-cluster-types';

type BrandAliasMap = Record<string, readonly string[]>;

function isSupportedClusterCategory(
  categorySlug: string
): categorySlug is SupportedClusterCategory {
  return Object.hasOwn(CONTENT_CLUSTER_SUPPORT, categorySlug);
}

/**
 * Merges the pinned cluster `brandTokens` with PDP-only supplementary brand and
 * sub-brand line aliases so cross-brand PDP guide filtering isolates rival
 * brands without mutating `CONTENT_CLUSTER_SUPPORT` (which `getProductModelIdentifiers`
 * strips from model phrases).
 */
export function getProductGuideBrandAliases(
  categorySlug: string
): BrandAliasMap {
  if (!isSupportedClusterCategory(categorySlug)) {
    return {};
  }

  const base = CONTENT_CLUSTER_SUPPORT[categorySlug]?.brandTokens ?? {};
  const extra = SUPPLEMENTARY_PRODUCT_GUIDE_BRAND_ALIASES[categorySlug];
  if (!extra) {
    return base;
  }

  const merged: Record<string, readonly string[]> = { ...base };
  for (const [brand, aliases] of Object.entries(extra)) {
    const existing = merged[brand] ?? [];
    merged[brand] = Array.from(new Set([...existing, ...aliases]));
  }
  return merged;
}
