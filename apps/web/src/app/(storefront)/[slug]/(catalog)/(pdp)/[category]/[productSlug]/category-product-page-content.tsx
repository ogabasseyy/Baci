import { notFound, permanentRedirect } from 'next/navigation';
import { type ReactNode, Suspense } from 'react';
import { StorefrontPdpSemanticStyle } from '@/app/(storefront)/storefront-pdp-semantic-style';
import { JsonLd } from '@/components/seo/json-ld';
import { OgabasseyPdpBelowFoldIsland } from '@/components/storefront/ogabassey/pdp/client-islands';
import { GenericProductRouteSummary } from '@/components/storefront/ogabassey/pdp/generic-product-route-summary';
import { OgabasseyPdpServerPrimaryDetails } from '@/components/storefront/ogabassey/pdp/server-primary-details';
import { SemanticSectionsErrorBoundary } from '@/components/storefront/ogabassey/seo/semantic-sections-error-boundary';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import type { MerchantData } from '@/hooks/merchant/types';
import type { CurrencyConfig } from '@/lib/currency';
import { isKorapayConfigured } from '@/lib/korapay';
import { toTemplateMerchantData } from '@/lib/merchant-template-data';
import { isPaystackConfigured } from '@/lib/paystack';
import type { Product } from '@/lib/products';
import { resolveMerchantCurrencyConfig } from '@/lib/resolve-merchant-currency';
import {
  buildStorefrontAcceptedPaymentMethods,
  generateSlug,
} from '@/lib/seo-utils';
import { buildStoreUrl } from '@/lib/store-url';
import { stripVolatileProductPriceSentences } from '@/lib/storefront-product-description';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';
import { isDomainIdentifier } from '@/lib/validation';
import type { CategoryProductResult } from './category-product-detail-resolution';
import { getCategoryProductRedirectTargetPath } from './category-product-redirect-path';
import { buildCategoryProductPageFacts } from './category-product-structured-data';
import { redirectInvalidCategoryProductVariantParams } from './category-product-variant-redirect';
import {
  DeferredProductSchemaJsonLd,
  SYNCHRONOUS_PDP_SCHEMA_SHIPPING_BUDGET_MS,
} from './deferred-product-schema-json-ld';
import { OgabasseyPdpRequestScopedSemanticSections } from './ogabassey-pdp-request-scoped-semantic-sections';
import { toOgabasseyProduct } from './ogabassey-product';

/**
 * Template-aware product page component
 * Renders the correct template's product page based on merchant's template_id
 */
async function renderTemplateProductPage({
  currency,
  derivedSpecData,
  merchant,
  product,
  serverPrimaryDetails,
  semanticSections,
  storeSlug,
  templateId,
}: {
  currency: CurrencyConfig;
  derivedSpecData: ReturnType<
    typeof buildCategoryProductPageFacts
  >['derivedSpecData'];
  merchant?: MerchantData;
  product: Product;
  serverPrimaryDetails: ReactNode;
  semanticSections: ReactNode;
  storeSlug: string;
  templateId?: string;
}) {
  // Ogabassey template
  if (templateId === OGABASSEY_TEMPLATE_ID) {
    const ogabasseyProduct = toOgabasseyProduct(
      product,
      currency,
      derivedSpecData
    );

    return (
      <OgabasseyPdpBelowFoldIsland
        currency={currency.code}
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

interface CategoryProductPageContentProps {
  slug: string;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
  productResultPromise: Promise<CategoryProductResult>;
}

async function getRenderableCategoryProductResult({
  slug,
  searchParams,
  productResultPromise,
}: CategoryProductPageContentProps) {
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

export async function CategoryProductPageContent({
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
          trustProfile={trustProfile}
        />
      </Suspense>
    </SemanticSectionsErrorBoundary>
  );
  const { derivedSpecData, breadcrumbSchema, productUrl } =
    buildCategoryProductPageFacts({
      product: renderableProduct,
      merchant,
      baseUrl,
    });
  const acceptedPaymentMethods = buildStorefrontAcceptedPaymentMethods(
    merchant,
    {
      korapayConfigured: isKorapayConfigured(),
      paystackConfigured: isPaystackConfigured(),
      currency,
    }
  );
  // Product/ProductGroup JSON-LD streams behind its own `<Suspense>` boundary
  // so initial PDP HTML/TTFB never waits on shipping rate lookups across any
  // merchant or template. Within the streamed chunk, `'use cache'` hits and
  // fast merchant-zone DB lookups (<150ms) attach `OfferShippingDetails`, while
  // slower cold discoveries detach into `after()` to warm the shared cache.
  const productPage = await renderTemplateProductPage({
    derivedSpecData,
    currency: currencyConfig,
    merchant: toTemplateMerchantData(merchant),
    product: renderableProduct,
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
      <Suspense fallback={null}>
        <DeferredProductSchemaJsonLd
          acceptedPaymentMethods={acceptedPaymentMethods}
          baseUrl={baseUrl}
          currency={currency}
          deadlineMs={SYNCHRONOUS_PDP_SCHEMA_SHIPPING_BUDGET_MS}
          derivedSpecData={derivedSpecData}
          merchant={merchant}
          product={renderableProduct}
          productUrl={productUrl}
          trustProfile={trustProfile}
        />
      </Suspense>
      <JsonLd data={breadcrumbSchema} />
      {renderableProduct.status === 'archived' ? (
        <section
          aria-label="Product availability notice"
          className="mx-auto max-w-7xl px-4 pt-4 sm:px-6 lg:px-8"
          role="status"
        >
          <div className="rounded-xl border border-[var(--store-border,rgba(0,0,0,0.12))] bg-[var(--store-background,#fff)] p-4 text-sm text-[var(--store-background-text,#111)] shadow-xs">
            <p className="font-semibold">Currently Unavailable</p>
            <p className="mt-1 opacity-80">
              {renderableProduct.name} is currently out of stock.{' '}
              <a
                className="font-medium underline underline-offset-2"
                href={`${baseUrl}/${resolvedCategorySlug}`}
              >
                Browse available {renderableProduct.category || 'catalog'}{' '}
                options
              </a>
              .
            </p>
          </div>
        </section>
      ) : null}
      {genericRouteSummary}

      {productPage}
    </>
  );
}
