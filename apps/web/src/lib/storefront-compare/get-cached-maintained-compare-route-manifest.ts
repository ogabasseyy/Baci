import { cacheLife, cacheTag } from 'next/cache';
import { buildBrandCompareCandidate } from './compare-eligibility';
import { buildCuratedCompareSlugSet } from './compare-indexability-policy';
import { getCachedCompareCategoryInventory } from './get-cached-compare-category-inventory';
import { getMaintainedCompareRouteManifest } from './get-maintained-compare-route-manifest';
import {
  getPublishedStorefrontComparisonRevision,
  type StorefrontComparisonRevision,
} from './get-published-storefront-comparison-revision';

interface CompareRouteIndex {
  complete?: boolean;
  brandSlug: string | null;
  productRoutes: string[];
}

interface MaintainedManifestInput {
  categorySlug: string;
  merchantId: string;
  storeSlug: string;
  storeUrl: string;
}

const COMPARE_MANIFEST_CACHE_LIFE = {
  stale: 3600,
  revalidate: 86400,
  expire: 604800,
} as const;

function tagMaintainedManifest(
  input: MaintainedManifestInput,
  comparisonRevision?: StorefrontComparisonRevision
): void {
  try {
    cacheLife(COMPARE_MANIFEST_CACHE_LIFE);
    if (comparisonRevision) {
      cacheTag(`comparison-revision-${input.merchantId}-${comparisonRevision}`);
      return;
    }
    cacheTag(
      `products-${input.merchantId}`,
      `categories-${input.merchantId}`,
      `features-${input.merchantId}`,
      'merchants',
      `merchant-id-${input.merchantId}`,
      `merchant-${input.storeSlug}`
    );
  } catch {
    // Unit tests do not run with Next cacheComponents enabled.
  }
}

async function buildMaintainedCompareRouteManifest(
  input: MaintainedManifestInput,
  comparisonRevision?: StorefrontComparisonRevision
): Promise<CompareRouteIndex> {
  const inventory = await getCachedCompareCategoryInventory(
    input.merchantId,
    input.categorySlug,
    comparisonRevision
  );

  if (inventory.isCollection) return { brandSlug: null, productRoutes: [] };

  const categoryName = inventory.fallbackName || input.categorySlug;
  const curatedSlugs = buildCuratedCompareSlugSet({
    storeUrl: input.storeUrl,
    categorySlug: input.categorySlug,
    categoryName,
    products: inventory.products,
  });

  return {
    complete: !inventory.truncated,
    brandSlug:
      buildBrandCompareCandidate({
        categorySlug: input.categorySlug,
        products: inventory.products,
      })?.canonicalSlug ?? null,
    productRoutes: [
      ...getMaintainedCompareRouteManifest({
        storeUrl: input.storeUrl,
        categorySlug: input.categorySlug,
        categoryName,
        products: inventory.products,
        curatedSlugs,
      }),
    ],
  };
}

async function getLocallyCachedMaintainedCompareRouteManifest(
  input: MaintainedManifestInput
): Promise<CompareRouteIndex> {
  'use cache';
  tagMaintainedManifest(input);
  return await buildMaintainedCompareRouteManifest(input);
}

async function getRevisionCachedMaintainedCompareRouteManifest(
  input: MaintainedManifestInput,
  comparisonRevision: StorefrontComparisonRevision
): Promise<CompareRouteIndex> {
  'use cache: remote';
  tagMaintainedManifest(input, comparisonRevision);
  return await buildMaintainedCompareRouteManifest(input, comparisonRevision);
}

// Consult the compact shared index before deserializing up to 600 inventory
// rows for each distinct comparison. Only a durable revision can rule out a
// pair early. Preserve the local resolution path during an authority outage.
export async function getPublishedCompareRouteIndex(
  input: MaintainedManifestInput
): Promise<
  (CompareRouteIndex & { revision: StorefrontComparisonRevision }) | null
> {
  let comparisonRevision: StorefrontComparisonRevision | null;
  try {
    comparisonRevision = await getPublishedStorefrontComparisonRevision(
      input.merchantId
    );
  } catch {
    // Fall through to the isolated local cache. A failed revision read cannot
    // be represented as a shared "not maintained" cache entry.
    comparisonRevision = null;
  }

  if (comparisonRevision) {
    const index = await getRevisionCachedMaintainedCompareRouteManifest(
      input,
      comparisonRevision
    );
    return { ...index, revision: comparisonRevision };
  }

  return null;
}

/**
 * Shares maintained route computation only when every locally cached input is
 * keyed by a fresh, durable merchant revision. If that authority is unavailable
 * the local cache remains a fail-open performance fallback, never a shared
 * negative decision.
 */
export async function getCachedMaintainedCompareRouteManifest(
  merchantId: string,
  categorySlug: string,
  storeSlug: string,
  storeUrl: string,
  onLocalFallback?: () => void
): Promise<string[]> {
  const input = { merchantId, categorySlug, storeSlug, storeUrl };

  const published = await getPublishedCompareRouteIndex(input);
  if (published) return published.productRoutes;

  // Let sitemap callers avoid sharing a local fallback through CDN caches.
  const local = await getLocallyCachedMaintainedCompareRouteManifest(input);
  onLocalFallback?.();
  return local.productRoutes;
}
