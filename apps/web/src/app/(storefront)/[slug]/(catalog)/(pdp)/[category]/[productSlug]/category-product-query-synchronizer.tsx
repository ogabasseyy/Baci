import { isOgabasseyStaticTenant } from '@/app/(storefront)/[slug]/ogabassey-static-params';
import { hasStaticOgabasseyPdpCdnPreconnect } from '@/app/(storefront)/ogabassey/ogabassey-pdp-edge-link-header';
import { preloadOgabasseyPdpProductResources } from '@/app/(storefront)/ogabassey/ogabassey-pdp-product-resource-hints';
import { OgabasseyPdpCriticalQuerySync } from '@/components/storefront/ogabassey/pdp/critical-commerce-entry.client';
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
  resolveServerPdpRouteSelectionStatus,
} from './critical-variant-selection';
import { hasExplicitVariantOrOfferQuery } from './has-explicit-variant-or-offer-query';

export interface CategoryProductQuerySynchronizerProps {
  basePreloadImage: string | null;
  canonicalSelection: InitialCriticalVariantSelection | undefined;
  commerceProduct: Product;
  searchParams: Promise<CategoryProductRouteSearchParams>;
  slug: string;
}

function hasExplicitSelectionParamValue(
  value: string | string[] | undefined
): boolean {
  if (Array.isArray(value)) {
    return value.some((item) => item.trim().length > 0);
  }
  return typeof value === 'string' && value.trim().length > 0;
}

function hasExplicitVariantOrOfferQueryParam(
  searchParams: CategoryProductRouteSearchParams
): boolean {
  return (
    hasExplicitSelectionParamValue(searchParams.variantId) ||
    hasExplicitSelectionParamValue(searchParams.variant_id) ||
    hasExplicitSelectionParamValue(searchParams.offer_id)
  );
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
  // The shell has already resolved the price, selection and preload for
  // this exact URL. Still reset a previous deep link on SPA navigation.
  if (Object.keys(resolvedSearchParams).length === 0) {
    return (
      <OgabasseyPdpCriticalQuerySync
        canonicalReset
        initialVariantSelection={canonicalSelection}
      />
    );
  }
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
    const omitCdnPreconnect = hasStaticOgabasseyPdpCdnPreconnect({
      slug,
      productSlug: commerceProduct.slug,
    });
    preloadOgabasseyPdpProductResources({
      src: queryVariantImage,
      ...(omitCdnPreconnect ? { omitCdnPreconnect: true } : {}),
    });
  }

  // Static OgaBassey tenants keep generateMetadata searchParams-free so
  // <meta name="description"> prerenders into <head>. Emit `noindex, follow`
  // inside Suspense for ANY explicit variant/offer query URL (`?variantId=`,
  // `?variant_id=`, `?offer_id=`) as well as stale selections so Google Search
  // consolidates all organic indexing onto the clean canonical PDP URL instead
  // of indexing duplicate UUID variant URLs (Google Shopping / Storebot-Google
  // still crawls noindex URLs). React 19 hoists <meta> into <head> during SSR.
  const shouldEmitSelectionNoindex =
    isOgabasseyStaticTenant(slug) &&
    (hasExplicitVariantOrOfferQueryParam(resolvedSearchParams) ||
      resolveServerPdpRouteSelectionStatus({
        product: commerceProduct,
        offers: commerceProduct.offers,
        searchParams: resolvedSearchParams,
      }).hasMissingRouteSelection);

  const syncElement = !hasExplicitVariantOrOfferQuery(
    queryRouteOffer,
    queryVariantSelection,
    canonicalSelection
  ) ? (
    <OgabasseyPdpCriticalQuerySync
      canonicalReset
      initialVariantSelection={canonicalSelection}
    />
  ) : (
    <OgabasseyPdpCriticalQuerySync
      initialOfferId={queryRouteOffer.offerId}
      initialVariantSelection={queryVariantSelection}
      routeOfferMissing={queryRouteOffer.missing}
    />
  );

  if (!shouldEmitSelectionNoindex) {
    return syncElement;
  }

  return (
    <>
      <meta content="noindex, follow" name="robots" />
      {syncElement}
    </>
  );
}
