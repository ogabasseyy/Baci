import { preloadOgabasseyPdpProductResources } from '@/app/(storefront)/ogabassey/ogabassey-pdp-product-resource-hints';
import { OgabasseyPdpCriticalQuerySync } from '@/components/storefront/ogabassey/pdp/critical-commerce.client';
import type { InitialCriticalVariantSelection } from '@/components/storefront/ogabassey/pdp/critical-commerce-selection';
import type { Product } from '@/lib/products';
import { redirectInvalidCategoryProductVariantParams } from './category-product-variant-redirect';
import {
  resolveCriticalRouteOffer,
  seedCriticalRouteOfferCondition,
} from './critical-route-offer';
import {
  type CategoryProductRouteSearchParams,
  getInitialCriticalVariantSelection,
  getInitialCriticalVariantSelectionPrimaryImage,
} from './critical-variant-selection';
import { hasExplicitVariantOrOfferQuery } from './has-explicit-variant-or-offer-query';

export interface CategoryProductQuerySynchronizerProps {
  basePreloadImage: string | null;
  canonicalSelection: InitialCriticalVariantSelection | undefined;
  commerceProduct: Product;
  searchParams: Promise<CategoryProductRouteSearchParams>;
  slug: string;
}

/**
 * Resolves request-scoped variant/offer query params inside a streaming
 * Suspense boundary so canonical static shells stay free of unawaited params.
 */
export async function CategoryProductQuerySynchronizer({
  basePreloadImage,
  canonicalSelection,
  commerceProduct,
  searchParams,
  slug,
}: CategoryProductQuerySynchronizerProps) {
  const resolvedSearchParams = await searchParams;
  redirectInvalidCategoryProductVariantParams(
    slug,
    commerceProduct,
    resolvedSearchParams
  );

  const queryRouteOffer = resolveCriticalRouteOffer({
    offers: commerceProduct.offers,
    searchParams: resolvedSearchParams,
  });
  const queryVariantSelection = seedCriticalRouteOfferCondition(
    getInitialCriticalVariantSelection(commerceProduct, resolvedSearchParams),
    queryRouteOffer
  );
  const queryVariantImage = getInitialCriticalVariantSelectionPrimaryImage(
    commerceProduct,
    queryVariantSelection
  );

  if (queryVariantImage && queryVariantImage !== basePreloadImage) {
    preloadOgabasseyPdpProductResources({ src: queryVariantImage });
  }

  if (
    !hasExplicitVariantOrOfferQuery(
      queryRouteOffer,
      queryVariantSelection,
      canonicalSelection
    )
  ) {
    return (
      <OgabasseyPdpCriticalQuerySync
        canonicalReset
        initialVariantSelection={canonicalSelection}
      />
    );
  }

  return (
    <OgabasseyPdpCriticalQuerySync
      initialOfferId={queryRouteOffer.offerId}
      initialVariantSelection={queryVariantSelection}
      routeOfferMissing={queryRouteOffer.missing}
    />
  );
}
