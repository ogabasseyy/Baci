/**
 * Normalizes product indexing facts for storefront PDPs and sitemaps.
 *
 * Approved scope: all resolved standalone `status = 'archived'` PDPs on
 * published storefronts remain indexable (`isActive: true`) so discontinued
 * product URLs retain 200 OK `OutOfStock` search equity rather than 404ing
 * (while `draft` rows, unpublished stores, and `parent_product_id IS NOT NULL`
 * redirect children remain excluded by upstream snapshot resolution).
 */
export function toProductIndexingFacts({
  isStorePublished,
  status,
  name,
  canonicalUrl,
}: {
  isStorePublished: boolean | null | undefined;
  status: string | null | undefined;
  name: string | null | undefined;
  canonicalUrl: string | null | undefined;
}) {
  return {
    isStorePublished: isStorePublished === true,
    isActive: status === 'active' || status === 'archived',
    name: name?.trim() || null,
    canonicalUrl: canonicalUrl?.trim() || null,
  };
}
