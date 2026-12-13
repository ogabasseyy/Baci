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
  generateFAQSchema,
  generateSlug,
} from '@/lib/seo-utils';
import { buildStoreUrl } from '@/lib/store-url';
import { buildProductPdpFaqContent } from '@/lib/storefront-product/build-product-pdp-faqs';
import { getCachedProductSchemaShipping } from '@/lib/storefront-product/get-cached-product-schema-shipping';
import { stripVolatileProductPriceSentences } from '@/lib/storefront-product-description';
import { isStorefrontUnpublished } from '@/lib/storefront-published';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';
import { isDomainIdentifier } from '@/lib/validation';
import type { CategoryProductResult } from './category-product-detail-resolution';
import { getCategoryProductRedirectTargetPath } from './category-product-redirect-path';
import { buildCategoryProductStructuredData } from './category-product-structured-data';
import { redirectInvalidCategoryProductVariantParams } from './category-product-variant-redirect';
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
    typeof buildCategoryProductStructuredData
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
  const productWeightKg =
    renderableProduct.weight_value && renderableProduct.weight_value > 0
      ? renderableProduct.weight_unit === 'g'
        ? renderableProduct.weight_value / 1000
        : renderableProduct.weight_unit === 'lb'
          ? renderableProduct.weight_value * 0.453592
          : renderableProduct.weight_unit === 'oz'
            ? renderableProduct.weight_value * 0.0283495
            : renderableProduct.weight_value
      : undefined;
  const resolvedSchemaShipping = await getCachedProductSchemaShipping({
    merchantId: merchant.id,
    country: merchant.country || 'NG',
    currency,
    merchantCity: merchant.registered_address?.city,
    merchantState: merchant.registered_address?.state,
    productPrice: renderableProduct.price,
    weightKg: productWeightKg,
    trustProfile,
  });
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
      shippingDetails: resolvedSchemaShipping,
    });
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

  const pdpFaqSchema =
    merchant.template_id === OGABASSEY_TEMPLATE_ID
      ? (() => {
          const { faqs } = buildProductPdpFaqContent({
            product: renderableProduct,
            merchantDisplayName: merchant.business_name || 'Baci Store',
            categoryName: renderableProduct.category || 'All Products',
            currency,
            country: merchant.country,
            trustProfile,
          });
          return faqs.length > 0 ? generateFAQSchema(faqs) : null;
        })()
      : null;

  return (
    <>
      <StorefrontPdpSemanticStyle />
      <JsonLd data={productSchema} />
      <JsonLd data={breadcrumbSchema} />
      {pdpFaqSchema ? <JsonLd data={pdpFaqSchema} /> : null}
      {genericRouteSummary}

      {productPage}
    </>
  );
}
