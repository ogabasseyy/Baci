import { OGABASSEY_ARCHIVE_EXCLUSIONS } from '@/config/ogabassey-archive-exclusions';

/**
 * Normalizes product indexing facts for storefront PDPs and sitemaps.
 *
 * Approved scope: previously published standalone `status = 'archived'` PDPs
 * (`parentProductId` absent/null, non-blank `slug`, and verified
 * `hasPublicationHistory === true` from `public.product_publication_history`)
 * on published storefronts outside configured exclusions remain indexable (`isActive: true`) so discontinued
 * product URLs retain 200 OK `OutOfStock` search equity rather than 404ing,
 * while never-published archived rows, blank-slug archived rows, `draft` rows,
 * unpublished stores, and consolidated archived children (`parentProductId`
 * present) remain non-indexable.
 */
export function toProductIndexingFacts({
  isStorePublished,
  productId,
  status,
  parentProductId,
  hasPublicationHistory,
  slug,
  name,
  canonicalUrl,
}: {
  isStorePublished: boolean | null | undefined;
  productId?: string | null;
  status: string | null | undefined;
  parentProductId?: string | null | undefined;
  hasPublicationHistory?: boolean | null | undefined;
  slug?: string | null | undefined;
  name: string | null | undefined;
  canonicalUrl: string | null | undefined;
}) {
  const hasConsolidatedParent =
    typeof parentProductId === 'string'
      ? parentProductId.trim().length > 0
      : Boolean(parentProductId);
  const hasNonBlankSlug = typeof slug === 'string' && slug.trim().length > 0;
  const isEverPublishedStandaloneArchived =
    status === 'archived' &&
    !OGABASSEY_ARCHIVE_EXCLUSIONS.has(productId ?? '') &&
    !hasConsolidatedParent &&
    hasNonBlankSlug &&
    hasPublicationHistory === true;

  return {
    isStorePublished: isStorePublished === true,
    isActive: status === 'active' || isEverPublishedStandaloneArchived,
    name: name?.trim() || null,
    canonicalUrl: canonicalUrl?.trim() || null,
  };
}
