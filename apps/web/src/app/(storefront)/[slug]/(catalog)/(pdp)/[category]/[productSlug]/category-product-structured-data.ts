import { buildOgabasseyProductSpecData } from '@/components/storefront/ogabassey/product-spec-data';
import type { CachedMerchant } from '@/lib/cached-data';
import { generateStorefrontProductSchema } from '@/lib/generate-storefront-product-schema';
import type { ProductSchemaShippingDetails } from '@/lib/product-schema-shipping';
import type { Product } from '@/lib/products';
import {
  generateBreadcrumbSchema,
  generateSlug,
  getValidatedProductUrl,
} from '@/lib/seo-utils';
import type { ProductSchemaReviewSignals } from '@/lib/storefront-product/get-cached-product-schema-reviews';
import type { MerchantTrustProfile } from '@/lib/storefront-trust/merchant-trust-profile-types';

type StructuredDataMerchant = Pick<
  CachedMerchant,
  'business_name' | 'slug' | 'country' | 'logo_url'
>;

export interface CategoryProductPageFactsInput {
  product: Product;
  merchant: Pick<StructuredDataMerchant, 'business_name' | 'slug'>;
  baseUrl: string;
}

export type DerivedProductSpecData = ReturnType<
  typeof buildOgabasseyProductSpecData
>;

export interface CategoryProductJsonLdInput {
  product: Product;
  derivedSpecData: DerivedProductSpecData;
  productUrl: string;
  merchant: StructuredDataMerchant;
  baseUrl: string;
  currency: string;
  trustProfile: MerchantTrustProfile;
  acceptedPaymentMethods: readonly string[];
  shippingDetails?: ProductSchemaShippingDetails;
  reviewSignals?: ProductSchemaReviewSignals;
}

interface CategoryProductStructuredDataInput {
  product: Product;
  merchant: StructuredDataMerchant;
  baseUrl: string;
  currency: string;
  trustProfile: MerchantTrustProfile;
  acceptedPaymentMethods: readonly string[];
  shippingDetails?: ProductSchemaShippingDetails;
  reviewSignals?: ProductSchemaReviewSignals;
}

/**
 * Computes synchronous PDP spec and breadcrumb facts without building or
 * discarding a duplicate Product JSON-LD graph when shipping enrichment
 * streams inside `<DeferredProductSchemaJsonLd>`.
 */
export function buildCategoryProductPageFacts({
  product,
  merchant,
  baseUrl,
}: CategoryProductPageFactsInput) {
  const derivedSpecData = buildOgabasseyProductSpecData(product);
  const productUrl = getValidatedProductUrl(product, baseUrl, merchant.slug);
  const categorySlug =
    product.categories?.slug ||
    product.category_slug ||
    (product.category ? generateSlug(product.category) : null);
  const categoryUrl = categorySlug
    ? `${baseUrl}/${categorySlug}`
    : `${baseUrl}/products`;
  const breadcrumbSchema = generateBreadcrumbSchema([
    { name: merchant.business_name || 'Home', url: baseUrl },
    { name: product.category || 'All Products', url: categoryUrl },
    { name: product.name, url: productUrl },
  ]);

  return {
    derivedSpecData,
    productUrl,
    breadcrumbSchema,
  };
}

function applyVerifiedProductSchemaReviewSignals(
  product: Product,
  reviewSignals?: ProductSchemaReviewSignals
): Product {
  if (!reviewSignals) {
    return product;
  }

  let cleanedSchemaMarkup = product.schema_markup;
  if (
    cleanedSchemaMarkup &&
    typeof cleanedSchemaMarkup === 'object' &&
    !Array.isArray(cleanedSchemaMarkup) &&
    ('aggregateRating' in cleanedSchemaMarkup ||
      'review' in cleanedSchemaMarkup)
  ) {
    const {
      aggregateRating: _staleAggregateRating,
      review: _staleReview,
      ...restMarkup
    } = cleanedSchemaMarkup;
    cleanedSchemaMarkup = restMarkup as Product['schema_markup'];
  }

  if (
    reviewSignals.reviewCount > 0 &&
    reviewSignals.rating !== null &&
    reviewSignals.rating > 0
  ) {
    return {
      ...product,
      schema_markup: cleanedSchemaMarkup,
      rating: reviewSignals.rating,
      review_count: reviewSignals.reviewCount,
      reviews: reviewSignals.reviews,
    };
  }

  return {
    ...product,
    schema_markup: cleanedSchemaMarkup,
    rating: undefined,
    review_count: 0,
    reviews: [],
  };
}

/**
 * Builds the single Product/ProductGroup JSON-LD document with
 * `shippingDetails` nested directly inside Offer nodes and verified
 * `aggregateRating`/`review` signals attached before serialization.
 */
export function buildCategoryProductJsonLd({
  product,
  derivedSpecData,
  productUrl,
  merchant,
  baseUrl,
  currency,
  trustProfile,
  acceptedPaymentMethods,
  shippingDetails,
  reviewSignals,
}: CategoryProductJsonLdInput) {
  const productWithSpecs =
    derivedSpecData.detailedSpecs.length > 0
      ? { ...product, specifications: derivedSpecData.detailedSpecs }
      : product;
  const schemaProduct = applyVerifiedProductSchemaReviewSignals(
    productWithSpecs,
    reviewSignals
  );

  return generateStorefrontProductSchema(
    schemaProduct,
    merchant.business_name || 'Baci Store',
    currency,
    merchant.country || 'NG',
    merchant.logo_url,
    trustProfile,
    {
      acceptedPaymentMethods,
      merchantBaseUrl: baseUrl,
      productUrl,
      ...(shippingDetails ? { shippingDetails } : {}),
    }
  );
}

// Assemble server-rendered product and breadcrumb facts together so they use
// the same validated product URL, merchant identity and currency.
export function buildCategoryProductStructuredData({
  product,
  merchant,
  baseUrl,
  currency,
  trustProfile,
  acceptedPaymentMethods,
  shippingDetails,
  reviewSignals,
}: CategoryProductStructuredDataInput) {
  const { derivedSpecData, productUrl, breadcrumbSchema } =
    buildCategoryProductPageFacts({
      product,
      merchant,
      baseUrl,
    });
  const productSchema = buildCategoryProductJsonLd({
    product,
    derivedSpecData,
    productUrl,
    merchant,
    baseUrl,
    currency,
    trustProfile,
    acceptedPaymentMethods,
    shippingDetails,
    reviewSignals,
  });

  return {
    derivedSpecData,
    productSchema,
    breadcrumbSchema,
    productUrl,
  };
}
