// Globally unique Ogabassey product IDs archived for identity conflicts
// or retired online play. Remove a verified record when restoring it.
const excludedArchiveIds = new Set([
  '671be51d-5bc8-4bf8-9db1-442f53ca5cfa', // playerunknown-s-battlegrounds
  'dacf3c13-360c-4f77-b01d-c7a284a3c93c', // linkco-la-121uj-27w-fast-wall-charger-set-with-type-c-cable
  'edb93048-b84a-42c7-926b-8863590f5e20', // samsung-sound-bar-hw-ta450
  '17c3718f-d56a-40ce-8ab0-eb153e55493a', // obsbot-tail-air-2-ndi-combo
  '314b033e-8338-4b01-8ed4-c0054ab721d7', // ao-tennis
  '57bc250a-ffc2-4193-afc1-c6682e35c514', // trials-rising
  '29f0e888-f64f-4c14-97b9-d4f08f9a4580', // linkco-la-181u-18w-fast-charger-header-dual-usb-a
  '2d7c5d1b-a6af-40cc-839f-4e77b583598a', // dahua-4gb-microsdhc-class-4-memory-card-with-sd-adapter
  'c7734975-b580-468a-a7e3-b2487eb3d6df', // samsung-t7-shield-2tb-rugged-portable-ssd-titan-gray
  '7d87c536-54ce-41ff-b211-3baa963bbbca', // acer-nitro-16-anv16
  '91c5141c-f533-4502-8f82-20a6514dc251', // lenovo-ideapad-slim-5-14ahp9
  'e2c6ff68-9c1e-45f3-a4bf-25c5e0a8ca54', // dell-alienware-m16-r3-rtx-5070-ti
]);

/**
 * Normalizes product indexing facts for storefront PDPs and sitemaps.
 *
 * Approved scope: previously published standalone `status = 'archived'` PDPs
 * (`parentProductId` absent/null, non-blank `slug`, and verified
 * `hasPublicationHistory === true` from `public.product_publication_history`)
 * on published storefronts outside the exclusions above remain indexable (`isActive: true`) so discontinued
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
    !excludedArchiveIds.has(productId ?? '') &&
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
