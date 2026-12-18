import { Suspense } from 'react';
import { getStorefrontShellSnapshotBase } from '@/app/(storefront)/[slug]/storefront-shell-snapshot';
import { OgabasseyPdpProductLcpSkeleton } from '@/app/(storefront)/ogabassey/ogabassey-pdp-product-lcp-skeleton';
import { createCriticalCartProduct } from '@/components/storefront/ogabassey/pdp/critical-cart-product';
import { OgabasseyPdpCriticalCommerce } from '@/components/storefront/ogabassey/pdp/critical-commerce';
import {
  OgabasseyPdpCriticalCommerceProvider,
  OgabasseyPdpCriticalCommerceSummary,
} from '@/components/storefront/ogabassey/pdp/critical-commerce-entry.client';
import { buildOgabasseyPdpCriticalProduct } from '@/components/storefront/ogabassey/pdp/critical-product';
import { OgabasseyPdpCriticalShell } from '@/components/storefront/ogabassey/pdp/critical-shell';
import type { VariantAttributeSource } from '@/components/storefront/ogabassey/variant-attributes';
import { mergeVariantAxisOptions } from '@/components/storefront/ogabassey/variant-attributes';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import type { CachedMerchant } from '@/lib/cached-data';
import { COMPACT_OPTIONS, formatCurrencyWithConfig } from '@/lib/currency';
import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import { resolveStorefrontConditionLabelPreset } from '@/lib/storefront-brand-settings';
import { getRenderableAxesFromOptions } from '@/lib/storefront-specs/variant-attributes';
import { isDomainIdentifier } from '@/lib/validation';
import type { LcpRouteProduct } from './category-product-lcp-projection';
import { buildCriticalCommerceRouteProduct } from './category-product-lcp-projection';
import { CategoryProductPageContent } from './category-product-page-content';
import { CategoryProductQuerySynchronizer } from './category-product-query-synchronizer';
import type { CategoryProductRouteControl } from './category-product-route-control';
import { resolveCriticalRouteOffer } from './critical-route-offer';
import {
  getInitialCriticalVariantSelection,
  getInitialCriticalVariantSelectionPrimaryImage,
} from './critical-variant-selection';
import { preloadOgabasseyPdpPageImage } from './preload-ogabassey-pdp-page-image';

function getCategoryProductBasePath(slug: string): '' | `/${string}` {
  return isDomainIdentifier(slug) ? '' : `/${slug}`;
}

const EMPTY_SEARCH_PARAMS: Record<string, string | string[] | undefined> = {};

async function getRequestScopedCategoryProductBasePath(
  slug: string
): Promise<'' | `/${string}`> {
  const shellSnapshotBase = await getStorefrontShellSnapshotBase(slug);

  if (!shellSnapshotBase) {
    return getCategoryProductBasePath(slug);
  }

  const { basePath } = shellSnapshotBase;

  if (typeof basePath !== 'string') {
    return getCategoryProductBasePath(slug);
  }

  if (basePath === '') {
    return '';
  }

  return basePath.startsWith('/')
    ? (basePath as `/${string}`)
    : getCategoryProductBasePath(slug);
}

export async function renderCategoryProductShell({
  merchant,
  product,
  slug,
  productSlug,
  loadProductResult,
  searchParams,
  preloadedProductResourceKeyPromise,
}: {
  merchant: CachedMerchant;
  product: LcpRouteProduct;
  slug: string;
  productSlug: string;
  loadProductResult: CategoryProductRouteControl['loadProductResult'];
  searchParams: Promise<Record<string, string | string[] | undefined>>;
  preloadedProductResourceKeyPromise: Promise<string | null>;
}) {
  const primaryProductImage = product.imageLarge || product.image || null;
  const criticalFallbackProductImage =
    (product as { baseImage?: string | null }).baseImage || primaryProductImage;
  const criticalProduct =
    merchant.template_id === OGABASSEY_TEMPLATE_ID
      ? buildOgabasseyPdpCriticalProduct(product)
      : null;
  // Resolved once and threaded into both the LCP critical shell's static
  // price fallback and the client commerce provider (whose live price reads
  // it back out of context) so the two price surfaces never diverge.
  const criticalCurrency = criticalProduct
    ? resolveMerchantCurrencyConfig(merchant)
    : null;
  const commerceProduct = buildCriticalCommerceRouteProduct(product);
  const criticalRouteOffer = resolveCriticalRouteOffer({
    offers: commerceProduct.offers,
    searchParams: EMPTY_SEARCH_PARAMS,
  });
  const criticalInitialVariantSelection = criticalProduct
    ? getInitialCriticalVariantSelection(commerceProduct, EMPTY_SEARCH_PARAMS)
    : undefined;
  const selectedVariantProductImage = criticalProduct
    ? getInitialCriticalVariantSelectionPrimaryImage(
        commerceProduct,
        criticalInitialVariantSelection
      )
    : null;
  const pageOwnsProductPreload = merchant.template_id === OGABASSEY_TEMPLATE_ID;
  const pagePreloadProductImage = pageOwnsProductPreload
    ? selectedVariantProductImage || primaryProductImage
    : null;
  const preloadedProductResourceKey = await preloadedProductResourceKeyPromise;

  preloadOgabasseyPdpPageImage({
    preloadedProductResourceKey,
    productImage: pagePreloadProductImage,
    productId: criticalProduct?.id,
    productSlug,
    slug,
  });

  const criticalBasePathPromise = criticalProduct
    ? getRequestScopedCategoryProductBasePath(slug)
    : Promise.resolve<'' | `/${string}`>('');
  const productResultPromise = loadProductResult();

  const criticalCommerceContext = criticalProduct
    ? (() => {
        const rawVariantAttributes = (
          commerceProduct as { variant_attributes?: unknown }
        ).variant_attributes as VariantAttributeSource;
        const variantCount = commerceProduct.variants?.length ?? 0;
        const variantAxisOptions = mergeVariantAxisOptions(
          commerceProduct.variants,
          rawVariantAttributes,
          commerceProduct.condition
        );

        const initialPrice =
          commerceProduct.variants?.find(
            (variant) =>
              variant.id === criticalInitialVariantSelection?.variantId
          )?.price_override ?? criticalProduct.price;

        return {
          initialPrice: criticalCurrency
            ? {
                amount: initialPrice,
                label: formatCurrencyWithConfig(
                  initialPrice,
                  criticalCurrency,
                  COMPACT_OPTIONS
                ),
              }
            : undefined,
          cartProduct: createCriticalCartProduct(commerceProduct),
          initialVariantSelection: criticalInitialVariantSelection,
          product: {
            ...criticalProduct,
            variantCount,
          },
          variantAxes: getRenderableAxesFromOptions(variantAxisOptions),
          variantAxisOptions,
          variantCount,
        };
      })()
    : null;

  return (
    <>
      {/* Keep the hero and streamed details in one measurable scroll target.
          The hero's theme wrapper uses display: contents. */}
      {criticalCommerceContext ? (
        <div>
          <OgabasseyPdpCriticalCommerceProvider
            awaitingQuerySelectionSync
            cartProduct={criticalCommerceContext.cartProduct}
            currency={criticalCurrency ?? undefined}
            initialVariantSelection={
              criticalCommerceContext.initialVariantSelection
            }
            initialOfferId={criticalRouteOffer.offerId}
            routeOfferMissing={criticalRouteOffer.missing}
            variantAxes={criticalCommerceContext.variantAxes}
            variantAxisOptions={criticalCommerceContext.variantAxisOptions}
            variantCount={criticalCommerceContext.variantCount}
          >
            <Suspense fallback={null}>
              <CategoryProductQuerySynchronizer
                basePreloadImage={pagePreloadProductImage}
                canonicalSelection={criticalInitialVariantSelection}
                commerceProduct={commerceProduct}
                searchParams={searchParams}
                slug={slug}
              />
            </Suspense>
            <OgabasseyPdpCriticalShell
              basePath={getCategoryProductBasePath(slug)}
              basePathPromise={criticalBasePathPromise}
              conditionPreset={resolveStorefrontConditionLabelPreset(merchant)}
              currency={criticalCurrency ?? undefined}
              fallbackImage={criticalFallbackProductImage}
              initialImage={pagePreloadProductImage}
              product={criticalCommerceContext.product}
              summaryCommerce={
                <OgabasseyPdpCriticalCommerceSummary
                  initialPrice={criticalCommerceContext.initialPrice}
                />
              }
            >
              <OgabasseyPdpCriticalCommerce
                cartBasePathPromise={criticalBasePathPromise}
                conditionPreset={resolveStorefrontConditionLabelPreset(
                  merchant
                )}
                product={criticalCommerceContext.product}
              />
            </OgabasseyPdpCriticalShell>
          </OgabasseyPdpCriticalCommerceProvider>
          <Suspense fallback={null}>
            <CategoryProductPageContent
              slug={slug}
              searchParams={searchParams}
              productResultPromise={productResultPromise}
            />
          </Suspense>
        </div>
      ) : (
        <Suspense
          fallback={
            <OgabasseyPdpProductLcpSkeleton
              merchant={merchant}
              primaryProductImage={
                merchant.template_id === OGABASSEY_TEMPLATE_ID
                  ? primaryProductImage
                  : null
              }
              productName={product.name}
            />
          }
        >
          <CategoryProductPageContent
            slug={slug}
            searchParams={searchParams}
            productResultPromise={productResultPromise}
          />
        </Suspense>
      )}
    </>
  );
}
