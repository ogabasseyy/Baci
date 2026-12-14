/**
 * Normalizes product indexing facts for storefront PDPs and sitemaps.
 *
 * Approved scope: standalone `status = 'archived'` PDPs (`parentProductId`
 * absent/null) on published storefronts remain indexable (`isActive: true`)
 * so discontinued product URLs retain 200 OK `OutOfStock` search equity rather
 * than 404ing, while `draft` rows, unpublished stores, and consolidated
 * archived children (`parentProductId` present) remain non-indexable.
 */
export function toProductIndexingFacts({
  isStorePublished,
  status,
  parentProductId,
  name,
  canonicalUrl,
}: {
  isStorePublished: boolean | null | undefined;
  status: string | null | undefined;
  parentProductId?: string | null | undefined;
  name: string | null | undefined;
  canonicalUrl: string | null | undefined;
}) {
  const hasConsolidatedParent =
    typeof parentProductId === 'string'
      ? parentProductId.trim().length > 0
      : Boolean(parentProductId);
  const isStandaloneArchived = status === 'archived' && !hasConsolidatedParent;

  return {
    isStorePublished: isStorePublished === true,
    isActive: status === 'active' || isStandaloneArchived,
    name: name?.trim() || null,
    canonicalUrl: canonicalUrl?.trim() || null,
  };
}
