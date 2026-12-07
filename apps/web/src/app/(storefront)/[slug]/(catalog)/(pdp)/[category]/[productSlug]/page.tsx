import '@/app/(storefront)/storefront-pdp-critical.css';
import '@/app/(storefront)/storefront-pdp-critical-summary.css';
import '@/app/(storefront)/storefront-pdp-critical-summary-dark.css';
import '@/app/(storefront)/storefront-pdp-description-critical.css';
import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { type ReactNode, Suspense } from 'react';
import { StorefrontRouteNotFoundContent } from '@/app/(storefront)/[slug]/storefront-route-not-found-content';
import { getStorefrontShellSnapshotBase } from '@/app/(storefront)/[slug]/storefront-shell-snapshot';
import { hasStaticOgabasseyPdpCdnPreconnect } from '@/app/(storefront)/ogabassey/ogabassey-pdp-edge-link-header';
import { OgabasseyPdpProductLcpSkeleton } from '@/app/(storefront)/ogabassey/ogabassey-pdp-product-lcp-skeleton';
import { preloadOgabasseyPdpProductResources } from '@/app/(storefront)/ogabassey/ogabassey-pdp-product-resource-hints';
import { StorefrontPdpSemanticStyle } from '@/app/(storefront)/storefront-pdp-semantic-style';
import { JsonLd } from '@/components/seo/json-ld';
import { ExperienceServerBoundary } from '@/components/storefront/experience/experience-server-boundary';
import { OgabasseyPdpBelowFoldIsland } from '@/components/storefront/ogabassey/pdp/client-islands';
import { createCriticalCartProduct } from '@/components/storefront/ogabassey/pdp/critical-cart-product';
import { OgabasseyPdpCriticalCommerce } from '@/components/storefront/ogabassey/pdp/critical-commerce';
import {
  OgabasseyPdpCriticalCommerceProvider,
  OgabasseyPdpCriticalCommerceSummary,
} from '@/components/storefront/ogabassey/pdp/critical-commerce.client';
import { buildOgabasseyPdpCriticalProduct } from '@/components/storefront/ogabassey/pdp/critical-product';
import { OgabasseyPdpCriticalShell } from '@/components/storefront/ogabassey/pdp/critical-shell';
import { GenericProductRouteSummary } from '@/components/storefront/ogabassey/pdp/generic-product-route-summary';
import { OgabasseyPdpServerPrimaryDetails } from '@/components/storefront/ogabassey/pdp/server-primary-details';
import { SemanticSectionsErrorBoundary } from '@/components/storefront/ogabassey/seo/semantic-sections-error-boundary';
import type { VariantAttributeSource } from '@/components/storefront/ogabassey/variant-attributes';
import {
  getRenderableVariantAxes,
  mergeVariantAxisOptions,
} from '@/components/storefront/ogabassey/variant-attributes';
import { OGABASSEY_DOMAIN } from '@/config/ogabassey';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import type { MerchantData } from '@/hooks/merchant/types';
import {
  type CachedProductLcpHint,
  getCachedProductLcpHint,
  getRequestScopedMerchant,
  sanitizeLookupLogValue,
} from '@/lib/cached-data';
import type { CurrencyConfig } from '@/lib/currency';
import { experienceOwnsProductRoute } from '@/lib/experience/product-route-ownership';
import { loadPublishedExperience } from '@/lib/experience/published-manifest';
import { getExperienceStorefrontRuntime } from '@/lib/experience/storefront-runtime';
import { formatDisplayCurrency } from '@/lib/format-display-currency';
import { isKorapayConfigured } from '@/lib/korapay';
import { toTemplateMerchantData } from '@/lib/merchant-template-data';
import { getKnownOgaBasseyMerchantId } from '@/lib/ogabassey-route-identity';
import { isPaystackConfigured } from '@/lib/paystack';
import type { Product } from '@/lib/products';
import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import {
  buildStorefrontAcceptedPaymentMethods,
  generateSlug,
  getProductUrl,
} from '@/lib/seo-utils';
import { buildStoreUrl } from '@/lib/store-url';
import { stripVolatileProductPriceSentences } from '@/lib/storefront-product-description';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { evaluateStorefrontSlugSafety } from '@/lib/storefront-slug-safety';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';
import {
  isDomainIdentifier,
  isValidMerchantIdentifier,
} from '@/lib/validation';
import type { CategoryProductResult } from './category-product-detail-resolution';
import {
  buildCriticalCommerceRouteProduct,
  getCachedProductRoutePrimaryImage,
} from './category-product-lcp-projection';
import { CategoryProductQuerySynchronizer } from './category-product-query-synchronizer';
import { getCategoryProductRedirectTargetPath } from './category-product-redirect-path';
import {
  type CategoryProductRouteControl,
  getProductRouteControl,
} from './category-product-route-control';
import { buildCategoryProductStructuredData } from './category-product-structured-data';
import { redirectInvalidCategoryProductVariantParams } from './category-product-variant-redirect';
import { resolveCriticalRouteOffer } from './critical-route-offer';
import {
  getInitialCriticalVariantSelection,
  getInitialCriticalVariantSelectionPrimaryImage,
} from './critical-variant-selection';
import { OgabasseyPdpRequestScopedSemanticSections } from './ogabassey-pdp-request-scoped-semantic-sections';
import { toOgabasseyProduct } from './ogabassey-product';
import {
  PRERENDER_PLACEHOLDER_PRODUCT_SLUG,
  resolveProductStaticParams,
} from './product-static-params';
import { resolveCategoryProductPageMetadata } from './resolve-category-product-page-metadata';

function renderCategoryProductNotFoundContent(slug: string) {
  // generateMetadata keeps missing PDPs noindex/hard-not-found before render.
  // This stable body only covers render-time races after the storefront shell
  // is already streaming.
  return (
    <StorefrontRouteNotFoundContent
      backHref={isDomainIdentifier(slug) ? '/' : `/${slug}`}
      message="This product is unavailable or has moved."
      title="Product not found"
    />
  );
}

function getFirstViewportVariantAxes(
  variants: Product['variants'],
  variantAttributes: VariantAttributeSource,
  condition?: Product['condition']
) {
  return getRenderableVariantAxes(variants, variantAttributes, condition);
}

type TemplateProductRenderMode = 'full' | 'belowFold';

/**
 * Template-aware product page component
 * Renders the correct template's product page based on merchant's template_id
 */
async function renderTemplateProductPage({
  currency,
  merchant,
  product,
  serverPrimaryDetails,
  semanticSections,
  storeSlug,
  templateId,
}: {
  currency: CurrencyConfig;
  merchant?: MerchantData;
  product: Product;
  renderMode?: TemplateProductRenderMode;
  serverPrimaryDetails: ReactNode;
  semanticSections: ReactNode;
  storeSlug: string;
  templateId?: string;
}) {
  // Ogabassey template
  if (templateId === OGABASSEY_TEMPLATE_ID) {
    const ogabasseyProduct = toOgabasseyProduct(product, currency);

    return (
      <OgabasseyPdpBelowFoldIsland
        product={ogabasseyProduct}
        semanticSections={semanticSections}
        serverPrimaryDetails={serverPrimaryDetails}
        storeSlug={storeSlug}
      />
    );
  }

  const { DefaultProductPageRenderer } = await import(
    './default-product-page-renderer'
  );

  return (
    <DefaultProductPageRenderer
      merchant={merchant}
      product={product}
      routingMode={isDomainIdentifier(storeSlug) ? 'domain' : 'path'}
      semanticSections={semanticSections}
      storeSlug={storeSlug}
    />
  );
}

interface PageProps {
  params: Promise<{
    slug: string; // Store slug (merchant)
    category: string; // Category slug
    productSlug: string; // Product slug
  }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

function getCategoryProductBasePath(slug: string): '' | `/${string}` {
  return isDomainIdentifier(slug) ? '' : `/${slug}`;
}

interface StartedKnownOgaBasseyPdpProductPreload {
  isKnownOgaBasseyCustomDomain: boolean;
  knownOgaBasseyImageLcpHintPromise: Promise<CachedProductLcpHint | null> | null;
  productSlug: string;
}

function getDirectProductPreloadKey(src: string): string {
  return `direct:${src}`;
}

function startKnownOgaBasseyPdpProductPreload(
  storeSlug: string,
  productSlug: string
): StartedKnownOgaBasseyPdpProductPreload {
  const knownOgaBasseyMerchantId = getKnownOgaBasseyMerchantId(storeSlug);
  const isKnownOgaBasseyCustomDomain =
    storeSlug.trim().toLowerCase() === OGABASSEY_DOMAIN.toLowerCase();
  // The prewarm runs before route control, so it needs its own unsafe-slug
  // gate to keep unbounded bot keys out of the `'use cache'` pipeline.
  const knownOgaBasseyImageLcpHintPromise =
    knownOgaBasseyMerchantId &&
    isKnownOgaBasseyCustomDomain &&
    evaluateStorefrontSlugSafety(productSlug).safe
      ? getCachedProductLcpHint(knownOgaBasseyMerchantId, productSlug, {
          includeVariants: isKnownOgaBasseyCustomDomain,
        })
      : null;

  if (knownOgaBasseyImageLcpHintPromise) {
    void knownOgaBasseyImageLcpHintPromise.catch((error) => {
      console.warn(
        'Unable to prewarm OgaBassey PDP LCP hint:',
        sanitizeLookupLogValue(productSlug),
        error
      );
    });
  }

  return {
    isKnownOgaBasseyCustomDomain,
    knownOgaBasseyImageLcpHintPromise,
    productSlug,
  };
}

const EMPTY_SEARCH_PARAMS: Record<string, string | string[] | undefined> = {};

async function resolveKnownOgaBasseyPdpProductPreload(
  preload: StartedKnownOgaBasseyPdpProductPreload,
  routeControlPromise: Promise<CategoryProductRouteControl | null>
): Promise<string | null> {
  const { isKnownOgaBasseyCustomDomain, knownOgaBasseyImageLcpHintPromise } =
    preload;

  if (!knownOgaBasseyImageLcpHintPromise || !isKnownOgaBasseyCustomDomain) {
    return null;
  }

  const earlyPreloadResult = await Promise.race([
    knownOgaBasseyImageLcpHintPromise
      .then((cachedProduct) => ({
        cachedProduct,
        kind: 'lcp-hint' as const,
        primaryImage: getCachedProductRoutePrimaryImage(cachedProduct),
      }))
      .catch(() => ({
        cachedProduct: null,
        kind: 'lcp-hint' as const,
        primaryImage: null,
      })),
    routeControlPromise.then(
      () => ({ kind: 'route-ready' as const }),
      () => ({ kind: 'route-ready' as const })
    ),
  ]);

  if (
    earlyPreloadResult.kind === 'lcp-hint' &&
    earlyPreloadResult.primaryImage &&
    earlyPreloadResult.cachedProduct
  ) {
    try {
      const omitCdnPreconnect = hasStaticOgabasseyPdpCdnPreconnect({
        slug: OGABASSEY_DOMAIN,
        productSlug: preload.productSlug,
      });
      preloadOgabasseyPdpProductResources({
        src: earlyPreloadResult.primaryImage,
        ...(omitCdnPreconnect ? { omitCdnPreconnect: true } : {}),
      });
      return getDirectProductPreloadKey(earlyPreloadResult.primaryImage);
    } catch (error) {
      console.warn(
        'Unable to preload OgaBassey PDP resources early:',
        sanitizeLookupLogValue(preload.productSlug),
        error
      );
    }
  }

  return null;
}

export function generateStaticParams(): Promise<
  Array<{ slug: string; category: string; productSlug: string }>
> {
  return resolveProductStaticParams();
}

export function generateMetadata(props: PageProps): Promise<Metadata> {
  return resolveCategoryProductPageMetadata(props);
}

interface CategoryProductPageContentProps {
  renderMode?: 'full' | 'belowFold';
  slug: string;
  searchParams: PageProps['searchParams'];
  productResultPromise: Promise<CategoryProductResult>;
}

async function getRenderableCategoryProductResult({
  slug,
  searchParams,
  productResultPromise,
}: Omit<CategoryProductPageContentProps, 'renderMode'>) {
  const result = await productResultPromise;

  if (!result) {
    notFound();
  }

  const resolvedSearchParams = await searchParams;
  if (!('product' in result)) {
    permanentRedirect(
      getCategoryProductRedirectTargetPath(
        slug,
        result.legacyRedirectTarget,
        resolvedSearchParams
      )
    );
  }

  const { product, merchant, categoryMismatch, needsValuesRedirect } = result;

  // Strict Canonical URL Enforcement:
  // 1. If we found via case-insensitive fallback -> Redirect to lowercase canonical
  // 2. If the URL category doesn't match the product's actual category -> Redirect
  if (categoryMismatch || needsValuesRedirect) {
    permanentRedirect(
      getCategoryProductRedirectTargetPath(slug, product, resolvedSearchParams)
    );
  }

  redirectInvalidCategoryProductVariantParams(
    slug,
    product,
    resolvedSearchParams
  );

  return { merchant, product, resolvedSearchParams };
}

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

async function CategoryProductPageContent({
  renderMode = 'full',
  slug,
  searchParams,
  productResultPromise,
}: CategoryProductPageContentProps) {
  const { merchant, product } = await getRenderableCategoryProductResult({
    slug,
    searchParams,
    productResultPromise,
  });

  if (isStorefrontUnpublished(merchant)) {
    return null;
  }

  const baseUrl = buildStoreUrl(merchant);
  const renderableProduct: Product = {
    ...product,
    description: stripVolatileProductPriceSentences(product.description),
    ...(product.meta_description && {
      meta_description: stripVolatileProductPriceSentences(
        product.meta_description
      ),
    }),
  };
  const resolvedCategorySlug =
    renderableProduct.category_slug ||
    (renderableProduct.category
      ? generateSlug(renderableProduct.category)
      : 'products');
  const trustProfile = buildMerchantTrustProfile(merchant, baseUrl);
  const currencyConfig = resolveMerchantCurrencyConfig(merchant);
  // SEO copy / JSON-LD / payment methods all take the bare ISO code.
  const currency = currencyConfig.code;
  const genericRouteSummary =
    merchant.template_id !== OGABASSEY_TEMPLATE_ID ? (
      <GenericProductRouteSummary
        currency={currency}
        merchant={merchant}
        product={renderableProduct}
      />
    ) : null;
  const semanticSections = (
    // The async server component catches strict SEO-data cold-cache failures
    // before SSR can bubble to the route error boundary. This client boundary is
    // still kept for downstream hydration/render failures.
    <SemanticSectionsErrorBoundary fallback={null}>
      <Suspense fallback={null}>
        <OgabasseyPdpRequestScopedSemanticSections
          categoryName={renderableProduct.category || 'All Products'}
          categorySlug={resolvedCategorySlug}
          merchant={merchant}
          product={renderableProduct}
          storeSlug={slug}
          storeUrl={baseUrl}
        />
      </Suspense>
    </SemanticSectionsErrorBoundary>
  );
  const { derivedSpecData, productSchema, breadcrumbSchema } =
    buildCategoryProductStructuredData({
      product: renderableProduct,
      merchant,
      baseUrl,
      currency,
      trustProfile,
      acceptedPaymentMethods: buildStorefrontAcceptedPaymentMethods(merchant, {
        korapayConfigured: isKorapayConfigured(),
        paystackConfigured: isPaystackConfigured(),
        currency,
      }),
    });
  const productPage = await renderTemplateProductPage({
    currency: currencyConfig,
    merchant: toTemplateMerchantData(merchant),
    product: renderableProduct,
    renderMode,
    serverPrimaryDetails: (
      <OgabasseyPdpServerPrimaryDetails
        detailedSpecs={derivedSpecData.detailedSpecs}
        productName={renderableProduct.name}
      />
    ),
    semanticSections,
    storeSlug: slug,
    templateId: merchant?.template_id,
  });

  return (
    <>
      <StorefrontPdpSemanticStyle />
      <JsonLd data={productSchema} />
      <JsonLd data={breadcrumbSchema} />
      {genericRouteSummary}

      {productPage}
    </>
  );
}

export default async function CategoryProductPage({
  params,
  searchParams,
}: PageProps) {
  const { slug, category, productSlug } = await params;
  if (!isValidMerchantIdentifier(slug)) {
    notFound();
  }

  if (productSlug === PRERENDER_PLACEHOLDER_PRODUCT_SLUG) {
    return renderCategoryProductNotFoundContent(slug);
  }

  // Gate only productSlug (the crash vector — it reaches `'use cache'`/Supabase
  // lookups): skip the LCP prewarm and getProductRouteControl for an unsafe
  // product slug, keeping the bounded merchant existence check so a nonexistent
  // tenant hard-404s. The category segment is NOT gated: it only feeds an
  // in-memory string comparison (hasCategoryMismatch), never a cache/DB key, so
  // a valid product under an over-long category must still reach
  // getProductRouteControl to emit the canonical-category 308 redirect.
  if (!evaluateStorefrontSlugSafety(productSlug).safe) {
    const merchant = await getRequestScopedMerchant(slug);

    if (!merchant) {
      notFound();
    }

    if (isStorefrontUnpublished(merchant)) {
      return null;
    }

    return renderCategoryProductNotFoundContent(slug);
  }

  const knownOgaBasseyProductPreload = startKnownOgaBasseyPdpProductPreload(
    slug,
    productSlug
  );
  const routeControlPromise = getProductRouteControl(
    slug,
    category,
    productSlug
  );
  const preloadedProductResourceKeyPromise =
    resolveKnownOgaBasseyPdpProductPreload(
      knownOgaBasseyProductPreload,
      routeControlPromise
    );
  const routeControl = await routeControlPromise;

  if (!routeControl) {
    const merchant = await getRequestScopedMerchant(slug);

    if (!merchant) {
      notFound();
    }

    if (isStorefrontUnpublished(merchant)) {
      return null;
    }

    return renderCategoryProductNotFoundContent(slug);
  }

  const { result: productResult, loadProductResult } = routeControl;

  if (isStorefrontUnpublished(productResult.merchant)) {
    return null;
  }

  if (!('product' in productResult)) {
    const resolvedSearchParams = await searchParams;
    permanentRedirect(
      getCategoryProductRedirectTargetPath(
        slug,
        productResult.legacyRedirectTarget,
        resolvedSearchParams
      )
    );
  }

  const { product, merchant, categoryMismatch, needsValuesRedirect } =
    productResult;

  if (categoryMismatch || needsValuesRedirect) {
    const resolvedSearchParams = await searchParams;
    permanentRedirect(
      getCategoryProductRedirectTargetPath(slug, product, resolvedSearchParams)
    );
  }

  const experience = getExperienceStorefrontRuntime()
    ? await loadPublishedExperience(merchant)
    : null;
  if (
    experience &&
    (await experienceOwnsProductRoute(
      experience.routes,
      getProductUrl(product),
      product.slug ?? productSlug
    ))
  )
    return (
      <ExperienceServerBoundary
        merchant={merchant}
        path={getProductUrl(product)}
        fallback={
          <main>
            <h1>{product.name}</h1>
            <p>
              {product.price == null
                ? 'Contact for price'
                : formatDisplayCurrency(
                    product.price,
                    resolveMerchantCurrencyConfig(merchant).code
                  )}
            </p>
          </main>
        }
      />
    );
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
  const pagePreloadResourceKey =
    pagePreloadProductImage !== null
      ? getDirectProductPreloadKey(pagePreloadProductImage)
      : null;
  const preloadedProductResourceKey = await preloadedProductResourceKeyPromise;
  const shouldPreloadProductImage =
    pagePreloadResourceKey !== null &&
    pagePreloadResourceKey !== preloadedProductResourceKey;

  const hasEdgeCdnPreconnect = hasStaticOgabasseyPdpCdnPreconnect({
    slug,
    productSlug,
  });

  try {
    if (shouldPreloadProductImage && pagePreloadProductImage) {
      preloadOgabasseyPdpProductResources({
        src: pagePreloadProductImage,
        ...(hasEdgeCdnPreconnect ? { omitCdnPreconnect: true } : {}),
      });
    }
  } catch (error) {
    console.warn(
      'Unable to preload OgaBassey PDP resources early:',
      sanitizeLookupLogValue(productSlug),
      error
    );
  }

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

        return {
          cartProduct: createCriticalCartProduct(commerceProduct),
          initialVariantSelection: criticalInitialVariantSelection,
          product: {
            ...criticalProduct,
            variantCount,
          },
          variantAxes: getFirstViewportVariantAxes(
            commerceProduct.variants,
            rawVariantAttributes,
            commerceProduct.condition
          ),
          variantAxisOptions,
          variantCount,
        };
      })()
    : null;

  return (
    <>
      {criticalCommerceContext ? (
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
            currency={criticalCurrency ?? undefined}
            fallbackImage={criticalFallbackProductImage}
            initialImage={pagePreloadProductImage}
            product={criticalCommerceContext.product}
            summaryCommerce={<OgabasseyPdpCriticalCommerceSummary />}
          >
            <OgabasseyPdpCriticalCommerce
              cartBasePathPromise={criticalBasePathPromise}
              product={criticalCommerceContext.product}
            />
          </OgabasseyPdpCriticalShell>
          <Suspense fallback={null}>
            <CategoryProductPageContent
              renderMode="belowFold"
              slug={slug}
              searchParams={searchParams}
              productResultPromise={productResultPromise}
            />
          </Suspense>
        </OgabasseyPdpCriticalCommerceProvider>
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
            renderMode="full"
            slug={slug}
            searchParams={searchParams}
            productResultPromise={productResultPromise}
          />
        </Suspense>
      )}
    </>
  );
}
