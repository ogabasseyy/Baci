import { areSelectionAttributesEqual } from '@/app/(storefront)/[slug]/(catalog)/(pdp)/products/[productSlug]/product-selection-attributes-equal';
import type { InitialCriticalVariantSelection } from '@/components/storefront/ogabassey/pdp/critical-commerce-selection';
import type { resolveCriticalRouteOffer } from './critical-route-offer';

/**
 * Returns whether resolved query selection or route-offer params diverge from
 * the canonical critical shell defaults using key-order-insensitive attribute
 * comparison.
 */
export function hasExplicitVariantOrOfferQuery(
  queryRouteOffer: Pick<
    ReturnType<typeof resolveCriticalRouteOffer>,
    'missing' | 'offerId'
  >,
  querySelection: InitialCriticalVariantSelection | undefined,
  canonicalSelection: InitialCriticalVariantSelection | undefined
): boolean {
  if (queryRouteOffer.offerId || queryRouteOffer.missing) {
    return true;
  }

  return (
    querySelection?.variantId !== canonicalSelection?.variantId ||
    querySelection?.condition !== canonicalSelection?.condition ||
    !areSelectionAttributesEqual(
      querySelection?.attributes ?? {},
      canonicalSelection?.attributes ?? {}
    )
  );
}
