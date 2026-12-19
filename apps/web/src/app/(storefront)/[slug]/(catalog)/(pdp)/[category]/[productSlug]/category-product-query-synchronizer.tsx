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
  exactRouteVariantId,
  getInitialCriticalVariantSelection,
  getInitialCriticalVariantSelectionPrimaryImage,
  resolveServerPdpRouteSelectionStatus,
} from './critical-variant-selection';
import { hasExplicitPdpSelectionQueryParams } from './has-explicit-pdp-selection-query-params';
import { hasExplicitVariantOrOfferQuery } from './has-explicit-variant-or-offer-query';
import { verifiedFeedVariantId } from './verified-feed-variant-id';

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
  // Exact deep links cannot select a sibling SKU. Keep all normalization,
  // condition and stock rules in the shared resolver, but only feed it the
  // matching row. Feed links must also agree on every supplied attribute.
  const id = resolvedSearchParams.variantId;
  const matches =
    typeof id === 'string' && id
      ? commerceProduct.variants?.filter((variant) => variant.id === id)
      : undefined;
  const exactId =
    matches?.length === 1
      ? (exactRouteVariantId(resolvedSearchParams) ??
        verifiedFeedVariantId(resolvedSearchParams, matches[0]))
      : undefined;
  const selectionProduct =
    exactId && matches
      ? { ...commerceProduct, variants: matches }
      : commerceProduct;
  redirectInvalidCategoryProductVariantParams(
    slug,
    selectionProduct,
    resolvedSearchParams
  );

  const queryRouteOffer = resolveCriticalRouteOffer({
    offers: commerceProduct.offers,
    searchParams: resolvedSearchParams,
  });
  const queryVariantSelection = seedCriticalRouteOfferCondition(
    getInitialCriticalVariantSelection(selectionProduct, resolvedSearchParams),
    queryRouteOffer
  );
  const queryVariantImage = getInitialCriticalVariantSelectionPrimaryImage(
    selectionProduct,
    queryVariantSelection
  );

  if (queryVariantImage && queryVariantImage !== basePreloadImage) {
    const omitCdnPreconnect = hasStaticOgabasseyPdpCdnPreconnect({
      slug,
      productSlug: commerceProduct.slug,
    });
    preloadOgabasseyPdpProductResources({
      productId: commerceProduct.id,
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
    (hasExplicitPdpSelectionQueryParams(
      commerceProduct,
      resolvedSearchParams
    ) ||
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
      <meta
        content="noindex, follow"
        name="robots"
        data-baci-variant={
          matches?.length === 1 && queryVariantSelection?.variantId === exactId
            ? exactId
            : undefined
        }
      />
      {syncElement}
    </>
  );
}
