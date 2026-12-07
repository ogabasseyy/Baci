import { toSchemaItemConditionUri } from '@baci/shared/lib/product-condition';
import {
  getEffectiveProductStock,
  getProductStockBucket,
} from '@baci/shared/lib/product-inventory';
import type { Route } from 'next';
import type { BreadcrumbList, WithContext } from 'schema-dts';
import { PRODUCT_SCHEMA_DESCRIPTION_MAX_LENGTH } from '@/config/product-schema';
import { filterBrandMatchedSocialProfiles } from '@/lib/brand-matched-social-profiles';
import type { JsonLdStructuredData } from '@/lib/json-ld-types';
import { buildStorefrontProductPath } from './build-storefront-product-path';
import {
  type CheckoutPaymentMerchant,
  isBankTransferCheckoutAvailable,
  isKorapayCheckoutAvailable,
  isPayOnDeliveryCheckoutAvailable,
  isPaystackCheckoutAvailable,
} from './checkout/payment-gateway-availability';
import { collectProductSchemaSpecProperties } from './collect-product-schema-spec-properties';

import {
  type CollectionPageData,
  type CollectionPageJsonLdSchema,
  type CollectionPageProduct,
  generateCollectionPageSchema,
  toAbsoluteSchemaUrl,
} from './collection-page-schema';
import { generateStorefrontSlug } from './generate-storefront-slug';
import { generateMetaDescription } from './meta-description';
import { normalizeCountryCode } from './normalize-country-code';
import { getVariantSchemaColor } from './product-schema-color';
import { isValidMerchantIdentifier } from './product-schema-identifier';
import { buildVariantSchemaName } from './product-schema-name';
import { buildMerchantReturnPolicyFromTrustProfile } from './product-schema-returns';
import { buildSharedOfferPolicies } from './product-schema-shared-offer-policies';
import { buildSharedVariantOfferSeller } from './product-schema-shared-variant-seller';
import { buildOfferShippingDetails } from './product-schema-shipping';
import { getVariantSchemaSize } from './product-schema-size';
import { getProductSchemaSpecKeyForPropertyId } from './product-schema-spec-vocabulary';
import { shouldIncludeProductSchemaSpec } from './product-schema-specs';
import { getVariantSchemaVariesBy } from './product-schema-varies-by';
import type {
  Product,
  ProductSchemaMarkup,
  ProductVariant,
  Review,
} from './products';
import { resolveVariantSeoImages } from './resolve-variant-seo-images';
// Import from sanitize-core to avoid loading jsdom on server components
import { escapeHtml, stripHtmlTags } from './sanitize-core';
import { sanitizeSchemaMarkup } from './sanitize-json-ld';
import { normalizeSocialUrl } from './social';
import {
  applyOfferSellerEntity,
  buildOfferSellerEntity,
  buildProductSchemaEntityIdentity,
  tryParseUrl,
} from './storefront-entity-id';
import {
  parseBusinessAddress,
  resolveStructuredStoreAddress,
} from './storefront-postal-address';
import { resolveStorefrontProductCategoryName } from './storefront-product-category-name';
import { normalizeSeoCurrencyPrice } from './storefront-product-price-seo';
import { getValidatedProductUrl as getSerializedValidatedProductUrl } from './storefront-product-url-serialization';
import { isUnsupportedSpecValue } from './storefront-specs/is-unsupported-spec-value';
import type { MerchantTrustProfile } from './storefront-trust/merchant-trust-profile-types';
import { productManufacturerIdentifiers } from './variant-product-identifiers';

const { normalizeParentProductIdentifiers, resolveVariantProductIdentifiers } =
  productManufacturerIdentifiers;

export { generateStorefrontSlug as generateSlug } from './generate-storefront-slug';
// Re-export escapeHtml for use in other modules
export { escapeHtml, generateMetaDescription, getEffectiveProductStock };

function getSchemaItemCondition(condition?: string | null) {
  if (!condition || condition.trim() === '') {
    return 'https://schema.org/NewCondition';
  }

  return toSchemaItemConditionUri(condition);
}

function getSchemaAvailability(product: {
  manage_stock?: boolean | null;
  stock?: number | string | null;
  stock_quantity?: number | string | null;
  low_stock_threshold?: number | string | null;
}) {
  return getProductStockBucket(product) === 'out_of_stock'
    ? 'https://schema.org/OutOfStock'
    : 'https://schema.org/InStock';
}

/**
 * Generates a full product slug including condition
 * Examples:
 *   - "iPhone 12" (new) → "iphone-12-new"
 *   - "iPhone 12" (used) → "iphone-12-used"
 *   - "iPhone 12" (refurbished) → "iphone-12-refurbished"
 *   - "iPhone 12" (no condition) → "iphone-12"
 */
export function generateProductSlug(
  name: string,
  _condition?: 'new' | 'used' | string,
  _conditionDetail?: string
): string {
  // Phase 7: Condition Deduplication
  // We no longer inject condition into the slug. Slugs should be unique to the PRODUCT FAMILY (e.g. "iphone-12")
  // The condition is handled via query params or internal product logic.
  // We strip common condition suffixes from the name if they exist, to ensure clean slugs.
  let cleanName = name;
  const lowerName = name.toLowerCase();

  // Basic cleanup of condition terms if they are part of the name
  if (lowerName.endsWith(' (new)')) cleanName = name.slice(0, -6);
  else if (lowerName.endsWith(' (used)')) cleanName = name.slice(0, -7);
  else if (lowerName.endsWith(' new')) cleanName = name.slice(0, -4);
  else if (lowerName.endsWith(' used')) cleanName = name.slice(0, -5);

  return generateStorefrontSlug(cleanName);
}

/**
 * Builds the product URL path based on available data
 * Priority:
 *   1. /{category}/{product-slug} (if category exists)
 *   2. /products/{product-slug} (fallback)
 *
 * Examples:
 *   - smartphones, "iphone-12-used" → "/smartphones/iphone-12-used"
 *   - null, "generic-item" → "/products/generic-item"
 *
 * @param productSlug The product slug
 * @param category Category object with name/slug, or legacy TEXT category string
 * @param categorySlug Category slug (for backward compatibility)
 */
export function buildProductUrl(
  productSlug: string,
  category?: string | null | { name?: string; slug?: string },
  categorySlug?: string | null
): Route {
  return buildStorefrontProductPath(productSlug, category, categorySlug);
}

/**
 * Generates the full product URL path from product data.
 * Sourced from the dependency-free `product-url` module so hot client paths
 * can import it without pulling the sanitize toolchain.
 */
import { getProductUrl } from './product-url';

export { getProductUrl };

export function getValidatedProductUrl(
  product: Parameters<typeof getProductUrl>[0],
  baseUrl: string,
  merchantSlug?: string | null
): string {
  return getSerializedValidatedProductUrl(product, baseUrl, merchantSlug);
}

/**
 * Weight unit mapping to schema.org unit codes
 */
const WEIGHT_UNIT_CODES: Record<string, string> = {
  kg: 'KGM',
  lb: 'LBR',
  g: 'GRM',
  oz: 'ONZ',
};

/**
 * Dimension unit mapping to schema.org unit codes
 */
const DIMENSION_UNIT_CODES: Record<string, string> = {
  in: 'INH',
  m: 'MTR',
  cm: 'CMT',
};

function buildSameAsUrls(
  data: OrganizationData,
  trustProfile?: MerchantTrustProfile
): string[] {
  const sameAs = new Set<string>();

  for (const url of Object.values(trustProfile?.socialLinks ?? {})) {
    const normalized = url.trim();
    if (normalized) {
      sameAs.add(normalized);
    }
  }

  if (data.socialMedia) {
    const socialMediaEntries = [
      ['facebook', data.socialMedia.facebook],
      ['instagram', data.socialMedia.instagram],
      ['twitter', data.socialMedia.twitter],
      ['linkedin', data.socialMedia.linkedin],
      ['youtube', data.socialMedia.youtube],
    ] as const;

    for (const [platform, handle] of socialMediaEntries) {
      const normalized = normalizeSocialUrl(handle, platform);
      if (normalized) {
        sameAs.add(normalized);
      }
    }
  }

  return filterBrandMatchedSocialProfiles(data.name, sameAs).map((url) =>
    escapeHtml(url)
  );
}

function buildContactPoint(
  data: OrganizationData,
  trustProfile?: MerchantTrustProfile
): Record<string, unknown> | undefined {
  const email = trustProfile?.supportEmail ?? data.email;
  const telephone = trustProfile?.supportPhone ?? data.telephone;

  if (!email && !telephone) {
    return undefined;
  }

  return {
    '@type': 'ContactPoint',
    contactType: 'customer service',
    ...(email && { email: escapeHtml(email) }),
    ...(telephone && { telephone: escapeHtml(telephone) }),
    availableLanguage: 'English',
  };
}

function buildVerifiedMerchantAggregateRating(
  rating: { ratingValue: number; reviewCount: number } | undefined,
  trustProfile: MerchantTrustProfile | undefined
): Record<string, unknown> | undefined {
  const ratingValue =
    rating?.ratingValue ?? trustProfile?.merchantReviewAuthority?.rating;
  const reviewCount =
    rating?.reviewCount ?? trustProfile?.merchantReviewAuthority?.totalReviews;

  if (
    typeof ratingValue !== 'number' ||
    !Number.isFinite(ratingValue) ||
    ratingValue < 1 ||
    ratingValue > 5 ||
    typeof reviewCount !== 'number' ||
    !Number.isInteger(reviewCount) ||
    reviewCount <= 0
  ) {
    return undefined;
  }

  return {
    '@type': 'AggregateRating',
    ratingValue: Math.round(ratingValue * 10) / 10,
    reviewCount,
    bestRating: 5,
    worstRating: 1,
  };
}

export interface ProductSchemaOptions {
  acceptedPaymentMethods?: readonly string[];
  description?: string;
  merchantBaseUrl?: string;
  productUrl?: string;
}

interface StorefrontPaymentGatewayConfig {
  korapayConfigured: boolean;
  paystackConfigured: boolean;
  currency?: string | null;
}

function isPaystackStructuredDataCurrencyAvailable(
  currency: string | null | undefined
): boolean {
  return currency?.trim().toUpperCase() === 'NGN';
}

export function buildStorefrontAcceptedPaymentMethods(
  merchant: CheckoutPaymentMerchant | null | undefined,
  gatewayConfig: StorefrontPaymentGatewayConfig
): string[] {
  const methods = new Set<string>();
  const paystackStructuredDataAvailable =
    gatewayConfig.paystackConfigured &&
    isPaystackStructuredDataCurrencyAvailable(gatewayConfig.currency);

  if (
    paystackStructuredDataAvailable &&
    isPaystackCheckoutAvailable(merchant)
  ) {
    methods.add('Debit and credit card');
    methods.add('USSD');
  }

  if (
    paystackStructuredDataAvailable &&
    isBankTransferCheckoutAvailable(merchant)
  ) {
    methods.add('Bank transfer');
  }

  if (
    gatewayConfig.korapayConfigured &&
    isKorapayCheckoutAvailable(merchant, gatewayConfig.currency)
  ) {
    methods.add('Debit and credit card');
  }

  if (isPayOnDeliveryCheckoutAvailable(merchant)) {
    methods.add('Pay on delivery');
  }

  return [...methods];
}

function normalizeAcceptedPaymentMethods(
  acceptedPaymentMethods: readonly string[] | undefined
): string[] | undefined {
  if (!acceptedPaymentMethods) {
    return undefined;
  }

  const methods = [
    ...new Set(
      acceptedPaymentMethods
        .map((method) => {
          const normalized = method.trim().toLowerCase();
          if (normalized.includes('bank transfer')) {
            return 'https://schema.org/ByBankTransferInAdvance';
          }
          if (
            normalized.includes('cash on delivery') ||
            normalized.includes('pay on delivery')
          ) {
            return 'https://schema.org/COD';
          }
          if (
            normalized.includes('debit') ||
            normalized.includes('credit') ||
            normalized.includes('card')
          ) {
            return 'https://schema.org/CreditCard';
          }
          if (normalized.includes('delivery')) {
            return 'https://schema.org/Cash';
          }
          if (normalized === 'ussd') {
            return 'USSD';
          }
          return '';
        })
        .filter((method) => method.length > 0)
    ),
  ];

  return methods.length > 0 ? methods : undefined;
}

export { tryParseUrl };

function buildStructuredDataVariantUrl(
  productUrl: URL | undefined,
  variant: ProductVariant
): string | undefined {
  if (!productUrl) {
    return undefined;
  }

  const url = new URL(productUrl);
  url.searchParams.set('variantId', variant.id);

  return url.toString();
}

function parseSchemaNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string') {
    const parsed = Number(value.replace(/,/g, '').trim());
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  return undefined;
}

function hasValidAggregateRatingSchema(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }

  const aggregateRating = value as {
    bestRating?: unknown;
    ratingCount?: unknown;
    ratingValue?: unknown;
    reviewCount?: unknown;
    worstRating?: unknown;
  };

  const ratingValue = parseSchemaNumber(aggregateRating.ratingValue);
  const bestRating =
    aggregateRating.bestRating === undefined ||
    aggregateRating.bestRating === null
      ? 5
      : parseSchemaNumber(aggregateRating.bestRating);
  const worstRating =
    aggregateRating.worstRating === undefined ||
    aggregateRating.worstRating === null
      ? 1
      : parseSchemaNumber(aggregateRating.worstRating);
  const reviewCount = parseSchemaNumber(aggregateRating.reviewCount) ?? 0;
  const ratingCount = parseSchemaNumber(aggregateRating.ratingCount) ?? 0;

  if (
    ratingValue === undefined ||
    bestRating === undefined ||
    worstRating === undefined ||
    worstRating !== 1 ||
    bestRating !== 5
  ) {
    return false;
  }

  return (
    ratingValue >= worstRating &&
    ratingValue <= bestRating &&
    (reviewCount > 0 || ratingCount > 0)
  );
}

function sanitizeCustomProductSchemaMarkup(
  schemaMarkup: Product['schema_markup']
): Record<string, unknown> {
  const sanitized = sanitizeSchemaMarkup(schemaMarkup);
  if (!sanitized || typeof sanitized !== 'object' || Array.isArray(sanitized)) {
    return {};
  }

  const sanitizedSchema = { ...sanitized } as Record<string, unknown>;

  if (
    'aggregateRating' in sanitizedSchema &&
    !hasValidAggregateRatingSchema(sanitizedSchema.aggregateRating)
  ) {
    delete sanitizedSchema.aggregateRating;
  }

  return sanitizedSchema;
}

/**
 * Generates JSON-LD structured data for a product (2025 Google best practices)
 * For products with variants, outputs @type ProductGroup with hasVariant (each variant has its own Offer).
 * All user-controlled string values are sanitized to prevent XSS attacks.
 * @see https://developers.google.com/search/docs/appearance/structured-data/product
 */
export function generateProductSchema(
  product: Product,
  merchantName: string = 'Baci Store',
  currency: string = 'USD',
  country: string = 'NG', // Default to Nigeria
  merchantLogo?: string,
  trustProfile?: MerchantTrustProfile,
  options: ProductSchemaOptions = {}
): ProductSchemaMarkup & Record<string, unknown> {
  // Keep schema values as data. safeJsonLdStringify handles script-context escaping
  // at serialization time so structured-data parsers receive unmodified values.
  const safeName = product.name;

  // Preserve the generic schema contract for non-storefront callers. PDPs use
  // generateStorefrontProductSchema to supply price-free durable copy.
  const productDescription = product.description
    ? generateMetaDescription(
        product.description,
        PRODUCT_SCHEMA_DESCRIPTION_MAX_LENGTH
      )
    : '';
  const metaDescription = product.meta_description
    ? generateMetaDescription(
        product.meta_description,
        PRODUCT_SCHEMA_DESCRIPTION_MAX_LENGTH
      )
    : '';
  const visibleDescriptionSupported =
    Boolean(productDescription) && !isUnsupportedSpecValue(productDescription);
  const metaDescriptionSupported =
    Boolean(metaDescription) && !isUnsupportedSpecValue(metaDescription);
  const safeDescription =
    options.description ??
    (visibleDescriptionSupported
      ? productDescription
      : metaDescriptionSupported
        ? metaDescription
        : generateMetaDescription(
            `Buy ${safeName} from ${merchantName}. Best prices, fast delivery, and secure payments.`,
            PRODUCT_SCHEMA_DESCRIPTION_MAX_LENGTH
          ));

  const safeBrand = product.brand || merchantName;
  const safeMerchantName = merchantName;
  const productIdentifiers = normalizeParentProductIdentifiers(product);
  const structuredDataProductUrl = tryParseUrl(options.productUrl);
  const seller = buildOfferSellerEntity(
    safeMerchantName,
    options.merchantBaseUrl
  );
  const acceptedPaymentMethod = normalizeAcceptedPaymentMethods(
    options.acceptedPaymentMethods
  );
  const shippingDetails = buildOfferShippingDetails(
    country,
    currency,
    trustProfile
  );
  const hasMerchantReturnPolicy = buildMerchantReturnPolicyFromTrustProfile(
    country,
    trustProfile
  );

  // Extract images — handle both {url: string} objects and plain string entries defensively
  let safeImages: string[] = [];
  if (product.images && product.images.length > 0) {
    safeImages = product.images
      .map((img) => {
        const raw = typeof img === 'string' ? img : img?.url;
        return raw || '';
      })
      .filter(Boolean);
  } else if (product.imageLarge) {
    safeImages = [product.imageLarge];
  } else if (product.image) {
    safeImages = [product.image];
  }

  // Filter out any empty strings
  safeImages = safeImages.filter((img) => img.trim() !== '');

  // If no product images exist, use merchant logo as absolute fallback to satisfy Google Merchant requirements
  const finalImages =
    safeImages.length > 0
      ? safeImages
      : merchantLogo
        ? [merchantLogo]
        : undefined;

  const schema: ProductSchemaMarkup & Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: safeName,
    description: safeDescription,
    ...buildProductSchemaEntityIdentity(structuredDataProductUrl),
    ...(finalImages && { image: finalImages }),
    brand: {
      '@type': 'Brand',
      name: safeBrand,
    },
    offers:
      product.offers && product.offers.length > 0
        ? product.offers.map((offer) => ({
            '@type': 'Offer',
            price: normalizeSeoCurrencyPrice(offer.price, currency),
            priceCurrency: currency,
            ...(structuredDataProductUrl && {
              url: structuredDataProductUrl.toString(),
            }),
            availability: getSchemaAvailability({
              manage_stock: product.manage_stock,
              stock_quantity: offer.stock_quantity,
            }),
            itemCondition: getSchemaItemCondition(offer.condition),
            seller,
            ...(acceptedPaymentMethod && { acceptedPaymentMethod }),
            ...(shippingDetails && { shippingDetails }),
            ...(hasMerchantReturnPolicy && { hasMerchantReturnPolicy }),
          }))
        : {
            '@type': 'Offer',
            price: normalizeSeoCurrencyPrice(product.price, currency),
            priceCurrency: currency,
            ...(structuredDataProductUrl && {
              url: structuredDataProductUrl.toString(),
            }),
            availability: getSchemaAvailability(product),
            itemCondition: getSchemaItemCondition(product.condition),
            seller,
            ...(acceptedPaymentMethod && { acceptedPaymentMethod }),
            ...(shippingDetails && { shippingDetails }),
            ...(hasMerchantReturnPolicy && { hasMerchantReturnPolicy }),
          },
  };

  // Product identifiers are important for Google Merchant Center.
  if (isValidMerchantIdentifier(product.sku)) {
    schema.sku = product.sku;
  } else if (product.sku && isValidMerchantIdentifier(product.id)) {
    schema.sku = product.id;
  }

  // Group-level identifiers describe the parent product listing itself and are
  // kept even when hasVariant entries carry distinct identifiers: the group
  // node and each variant node describe different entities, so no suppression.
  if (productIdentifiers.gtin) {
    schema.gtin = productIdentifiers.gtin;
    if (productIdentifiers.gtin.length === 13) {
      schema.gtin13 = productIdentifiers.gtin;
    }
    if (productIdentifiers.gtin.length === 14) {
      schema.gtin14 = productIdentifiers.gtin;
    }
  }

  if (productIdentifiers.mpn) {
    schema.mpn = productIdentifiers.mpn;
  }

  // Relation-backed category metadata outranks the deprecated text column.
  const categoryName = resolveStorefrontProductCategoryName(product);
  if (categoryName) {
    schema.category = categoryName;
  }

  // Physical attributes
  if (product.weight_value && product.weight_unit) {
    schema.weight = {
      '@type': 'QuantitativeValue',
      value: product.weight_value,
      unitCode: WEIGHT_UNIT_CODES[product.weight_unit] || 'KGM',
    };
  }

  // Detailed specifications for AI/Crawlers (additionalProperty)
  // This enables rich snippets and voice assistants to answer spec queries.
  const additionalPropertyCollector =
    collectProductSchemaSpecProperties(product);

  // Dimensions
  if (product.dimensions) {
    const dimUnit = DIMENSION_UNIT_CODES[product.dimensions.unit] || 'CMT';
    // Use product.dimensions.depth if available; fallback to length for backwards compatibility.
    // NOTE: Depth and length may represent the same physical dimension depending on historical data models.
    // This fallback ensures older product definitions using 'length' for depth still populate the schema.
    // Consider standardizing on 'depth' in future and updating legacy data accordingly.
    if (product.dimensions.depth) {
      schema.depth = {
        '@type': 'QuantitativeValue',
        value: product.dimensions.depth,
        unitCode: dimUnit,
      };
    } else if (product.dimensions.length) {
      schema.depth = {
        '@type': 'QuantitativeValue',
        value: product.dimensions.length,
        unitCode: dimUnit,
      };
    }
    if (product.dimensions.width) {
      schema.width = {
        '@type': 'QuantitativeValue',
        value: product.dimensions.width,
        unitCode: dimUnit,
      };
    }
    if (product.dimensions.height) {
      schema.height = {
        '@type': 'QuantitativeValue',
        value: product.dimensions.height,
        unitCode: dimUnit,
      };
    }
  }

  // Color (useful for apparel).
  if (product.color) {
    schema.color = product.color;
  }

  // Compare at price (for sales)
  if (
    product.compare_at_price &&
    product.compare_at_price > product.price &&
    schema.offers &&
    !Array.isArray(schema.offers)
  ) {
    schema.offers.priceSpecification = {
      '@type': 'PriceSpecification',
      price: normalizeSeoCurrencyPrice(product.price, currency),
      priceCurrency: currency,
      valueAddedTaxIncluded: product.taxable !== false,
    };
  }

  // Add aggregateRating if product has reviews (improves Google rich results)
  // Only add if we have valid rating data to avoid empty/invalid schema
  if (
    product.rating !== undefined &&
    product.rating > 0 &&
    product.review_count !== undefined &&
    product.review_count > 0
  ) {
    schema.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: product.rating,
      reviewCount: product.review_count,
      bestRating: 5,
      worstRating: 1,
    };
  }

  // Add individual reviews if available - [NEW 2025]
  if (product.reviews && product.reviews.length > 0) {
    // Sort reviews: 5 stars, then 4 stars, etc. (Descending order)
    const sortedReviews = [...product.reviews].sort(
      (a, b) => b.reviewRating - a.reviewRating
    );

    schema.review = sortedReviews.map((review) => ({
      '@type': 'Review',
      author: {
        '@type': 'Person',
        name: review.author,
      },
      datePublished: review.datePublished,
      reviewBody: review.reviewBody,
      reviewRating: {
        '@type': 'Rating',
        ratingValue: review.reviewRating,
        bestRating: '5',
        worstRating: '1',
      },
    }));
  }

  // Merge custom schema markup if provided (e.g. aggregateRating)
  // This allows merchants to extend the auto-generated schema with their own data
  if (product.schema_markup) {
    const sanitizedCustomSchema = sanitizeCustomProductSchemaMarkup(
      product.schema_markup
    );
    const customAdditionalProperty = sanitizedCustomSchema.additionalProperty;
    const customSchemaFields = Object.fromEntries(
      Object.entries(sanitizedCustomSchema).filter(
        ([key, value]) =>
          key !== 'additionalProperty' &&
          key !== 'description' &&
          (key !== 'sku' ||
            (typeof value === 'string' && isValidMerchantIdentifier(value)))
      )
    );
    Object.assign(schema, customSchemaFields);
    Object.assign(
      schema,
      buildProductSchemaEntityIdentity(structuredDataProductUrl)
    );
    if ('offers' in schema && schema.offers !== undefined) {
      schema.offers = applyOfferSellerEntity(
        schema.offers,
        seller
      ) as typeof schema.offers;
    }

    const customProperties = Array.isArray(customAdditionalProperty)
      ? customAdditionalProperty
      : [customAdditionalProperty];
    for (const property of customProperties) {
      if (
        !property ||
        typeof property !== 'object' ||
        Array.isArray(property)
      ) {
        continue;
      }

      const candidate = property as {
        name?: unknown;
        propertyID?: unknown;
        value?: unknown;
        minValue?: unknown;
        maxValue?: unknown;
      };
      const candidateValue =
        candidate.value ??
        (candidate.minValue !== undefined && candidate.maxValue !== undefined
          ? `${candidate.minValue} to ${candidate.maxValue}`
          : (candidate.minValue ?? candidate.maxValue));
      const propertyId =
        typeof candidate.propertyID === 'string'
          ? candidate.propertyID.trim()
          : undefined;
      const mappedPropertySpecKey = propertyId
        ? getProductSchemaSpecKeyForPropertyId(propertyId)
        : undefined;
      const candidateName =
        typeof candidate.name === 'string' ? candidate.name.trim() : undefined;
      const isPropertyIdOnlyMerchantNegative =
        propertyId &&
        !mappedPropertySpecKey &&
        !candidateName &&
        candidate.value === false;
      if (
        !isPropertyIdOnlyMerchantNegative &&
        !shouldIncludeProductSchemaSpec(product, {
          key: mappedPropertySpecKey,
          label: candidateName,
          value: candidateValue,
        })
      ) {
        continue;
      }

      additionalPropertyCollector.addCustomProperty(property);
    }
  }

  const additionalProperties = additionalPropertyCollector.getProperties();
  if (additionalProperties.length > 0) {
    schema.additionalProperty = additionalProperties;
  } else {
    delete schema.additionalProperty;
  }

  // ProductGroup transformation for products with variants
  // @see https://schema.org/ProductGroup
  if (product.variants && product.variants.length > 0) {
    schema['@type'] = 'ProductGroup';
    const fallbackGroupId = `group-${
      Array.from(String(product.id || 'item').replace(/[/\\?#\s\p{C}]/gu, '-'))
        .slice(0, 44)
        .join('') || 'item'
    }`;
    schema.productGroupID = isValidMerchantIdentifier(product.slug)
      ? product.slug
      : isValidMerchantIdentifier(product.id)
        ? product.id
        : fallbackGroupId;

    const variesBy = getVariantSchemaVariesBy(product.variants);
    if (variesBy.length > 0) schema.variesBy = variesBy;
    else delete schema.variesBy;

    // Shared seller + payment methods + shipping/return policy for all variant
    // Offers, defined once and referenced by @id.
    const variantOfferPolicies = buildSharedOfferPolicies(
      structuredDataProductUrl,
      String(schema.productGroupID),
      shippingDetails,
      hasMerchantReturnPolicy
    );
    const variantOfferSeller = buildSharedVariantOfferSeller(
      structuredDataProductUrl,
      String(schema.productGroupID),
      product.variants.length,
      seller,
      acceptedPaymentMethod
    );
    const variantFallbackImages = finalImages?.slice(0, 1);

    // Build hasVariant array — each variant becomes a @type Product.
    // Description and brand live on the parent ProductGroup to avoid
    // duplicating ~500 chars per variant across HTML and RSC payloads.
    schema.hasVariant = product.variants.map((variant, variantIndex) => {
      const identifiers = resolveVariantProductIdentifiers(variant.attributes);
      const variantPrice = variant.price_override ?? product.price;
      const variantUrl = buildStructuredDataVariantUrl(
        structuredDataProductUrl,
        variant
      );
      const variantCondition = getSchemaItemCondition(
        variant.condition ?? product.condition
      );
      const variantColor = getVariantSchemaColor(variant.attributes);
      const variantSize = getVariantSchemaSize(variant.attributes);
      const variantName = buildVariantSchemaName(safeName, variant.attributes);

      const variantImages = resolveVariantSeoImages(
        variant,
        variantFallbackImages
      );

      return {
        '@type': 'Product',
        name: variantName,
        ...(variantUrl && { url: variantUrl }),
        ...(variantImages && { image: variantImages }),
        inProductGroupWithID: schema.productGroupID,
        ...(variantColor && { color: variantColor }),
        ...(variantSize && { size: variantSize }),
        ...(isValidMerchantIdentifier(variant.sku)
          ? { sku: variant.sku }
          : isValidMerchantIdentifier(variant.id)
            ? { sku: variant.id }
            : {}),
        ...(identifiers.gtin && { gtin: identifiers.gtin }),
        ...(identifiers.mpn && { mpn: identifiers.mpn }),
        offers: {
          '@type': 'Offer',
          price: normalizeSeoCurrencyPrice(variantPrice, currency),
          priceCurrency: currency,
          ...(variantUrl && { url: variantUrl }),
          availability: getSchemaAvailability({
            manage_stock: product.manage_stock,
            stock_quantity: variant.stock_quantity,
          }),
          itemCondition: variantCondition,
          seller: variantOfferSeller(variantIndex),
          ...variantOfferPolicies(variantIndex),
        },
      };
    });

    // Per Google guidelines (2026): Do NOT use AggregateOffer for product variants.
    // Offers belong on each individual variant Product in hasVariant, not on ProductGroup.
    // Remove the parent-level Offer since variants carry their own.
    delete schema.offers;
  }

  return schema;
}

/**
 * Generates breadcrumb JSON-LD schema (2025 best practices)
 * All user-controlled string values are sanitized to prevent XSS attacks.
 * @see https://developers.google.com/search/docs/appearance/structured-data/breadcrumb
 */
export interface BreadcrumbItem {
  name: string;
  url: string;
}

export type BreadcrumbJsonLdSchema = WithContext<BreadcrumbList> &
  Record<string, unknown>;

export function generateBreadcrumbSchema(
  items: BreadcrumbItem[]
): BreadcrumbJsonLdSchema {
  const schema: BreadcrumbJsonLdSchema = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => {
      const normalizedUrl =
        toAbsoluteSchemaUrl(item.url, item.url) || item.url.trim() || '/';

      return {
        '@type': 'ListItem',
        position: index + 1,
        name: escapeHtml(item.name),
        item: escapeHtml(normalizedUrl),
      };
    }),
  };

  return schema;
}

/**
 * Generates FAQ schema for product pages with Q&A
 * All user-controlled string values are sanitized to prevent XSS attacks.
 * @see https://developers.google.com/search/docs/appearance/structured-data/faqpage
 */
export interface FAQItem {
  question: string;
  answer: string;
}

/**
 * Generates FAQ schema for products or pages.
 * @see https://developers.google.com/search/docs/appearance/structured-data/faqpage
 */
export function generateFAQSchema(faqs: FAQItem[]): JsonLdStructuredData {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map((faq) => ({
      '@type': 'Question',
      name: escapeHtml(faq.question),
      acceptedAnswer: {
        '@type': 'Answer',
        text: escapeHtml(faq.answer),
      },
    })),
  };
}

/**
 * Generates LocalBusiness schema for merchant storefronts
 * All user-controlled string values are sanitized to prevent XSS attacks.
 * @see https://developers.google.com/search/docs/appearance/structured-data/local-business
 */
export interface LocalBusinessData {
  name: string;
  description?: string;
  url: string;
  logo?: string;
  telephone?: string;
  email?: string;
  address?: {
    street?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    country?: string;
  };
  geo?: {
    latitude: number;
    longitude: number;
    // ...
  };
  openingHours?: string[]; // e.g., ["Mo-Fr 09:00-17:00", "Sa 10:00-14:00"]
  priceRange?: string; // e.g., "$$" or "₦₦"
  socialMedia?: Record<string, string>;
  rating?: {
    ratingValue: number;
    reviewCount: number;
  };
  reviews?: Review[];
  trustProfile?: MerchantTrustProfile;
}

/**
 * Generates LocalBusiness schema for merchant storefronts.
 * All user-controlled string values are sanitized to prevent XSS attacks.
 * @see https://developers.google.com/search/docs/appearance/structured-data/local-business
 */
export function generateLocalBusinessSchema(
  business: LocalBusinessData
): JsonLdStructuredData {
  const schema: JsonLdStructuredData = {
    '@context': 'https://schema.org',
    '@type': 'Store',
    name: escapeHtml(business.name),
    url: escapeHtml(business.url),
  };

  if (business.description) {
    // Keep JSON-LD description values as plain text (stripped of HTML tags).
    // safeJsonLdStringify handles script-context escaping without emitting &amp;.
    const cleanDescription = stripHtmlTags(business.description).trim();
    if (cleanDescription) {
      schema.description = cleanDescription;
    }
  }

  if (business.logo) {
    const safeLogo = escapeHtml(business.logo);
    schema.logo = safeLogo;
    schema.image = safeLogo;
  }

  const telephone = business.trustProfile?.supportPhone || business.telephone;
  if (telephone) {
    schema.telephone = escapeHtml(telephone);
  }

  const email = business.trustProfile?.supportEmail || business.email;
  if (email) {
    schema.email = escapeHtml(email);
  }

  const resolvedAddress = business.address
    ? !business.address.city &&
      !business.address.state &&
      !business.address.postalCode &&
      business.address.street
      ? (parseBusinessAddress(
          business.address.street,
          business.address.country
        ) ?? business.address)
      : business.address
    : resolveStructuredStoreAddress({
        registeredAddress: business.trustProfile?.registeredAddress,
        businessAddress: business.trustProfile?.businessAddress,
      });

  if (resolvedAddress) {
    const normalizedCountry =
      normalizeCountryCode(resolvedAddress.country) ||
      resolvedAddress.country?.trim() ||
      'NG';
    schema.address = {
      '@type': 'PostalAddress',
      ...(resolvedAddress.street && {
        streetAddress: escapeHtml(resolvedAddress.street),
      }),
      ...(resolvedAddress.city && {
        addressLocality: escapeHtml(resolvedAddress.city),
      }),
      ...(resolvedAddress.state && {
        addressRegion: escapeHtml(resolvedAddress.state),
      }),
      ...(resolvedAddress.postalCode && {
        postalCode: escapeHtml(resolvedAddress.postalCode),
      }),
      addressCountry: escapeHtml(normalizedCountry),
    };
  }

  if (business.geo) {
    schema.geo = {
      '@type': 'GeoCoordinates',
      latitude: business.geo.latitude,
      longitude: business.geo.longitude,
    };
  }

  if (business.openingHours) {
    schema.openingHours = business.openingHours.map((h) => escapeHtml(h));
  }

  if (business.priceRange) {
    schema.priceRange = escapeHtml(business.priceRange);
  }

  if (business.socialMedia) {
    const sameAs = filterBrandMatchedSocialProfiles(
      business.name,
      Object.values(business.socialMedia).filter(Boolean)
    ).map((url) => escapeHtml(url));
    if (sameAs.length > 0) {
      schema.sameAs = sameAs;
    }
  }

  const aggregateRating = buildVerifiedMerchantAggregateRating(
    business.rating,
    business.trustProfile
  );
  if (aggregateRating) {
    schema.aggregateRating = aggregateRating;
  }

  // Add Reviews if provided
  if (business.reviews && business.reviews.length > 0) {
    // Sort reviews: 5 stars, then 4 stars, etc. (Descending order)
    const sortedReviews = [...business.reviews].sort(
      (a, b) => b.reviewRating - a.reviewRating
    );

    schema.review = sortedReviews.map((review) => ({
      '@type': 'Review',
      author: {
        '@type': 'Person',
        name: escapeHtml(review.author),
      },
      datePublished: escapeHtml(review.datePublished),
      reviewBody: escapeHtml(review.reviewBody),
      reviewRating: {
        '@type': 'Rating',
        ratingValue: review.reviewRating,
        bestRating: '5',
        worstRating: '1',
      },
    }));
  }

  return schema;
}

/**
 * Ellipsis string and length for meta description truncation
 */
const ELLIPSIS = '...';
const ELLIPSIS_LENGTH = ELLIPSIS.length;
const DEFAULT_MAX_LENGTH = 160;
const DEFAULT_TITLE_MAX_LENGTH = 70;

export {
  getCanonicalStorefrontFilterSearchParams,
  getIndexableRobotsMetadata,
  hasFilterableQueryParams,
  type StorefrontFilterMetadataOptions,
  type StorefrontRobotsSearchParams,
} from './storefront-filter-metadata-policy';

/**
 * Validates and returns a proper maxLength value for meta description truncation.
 */
function validateMaxLength(value: number): number {
  if (
    typeof value !== 'number' ||
    Number.isNaN(value) ||
    value <= ELLIPSIS_LENGTH
  ) {
    return DEFAULT_MAX_LENGTH;
  }
  return value;
}

function normalizePlainText(value: string): string {
  return stripHtmlTags(value).replace(/\s+/g, ' ').trim();
}

// Unambiguous meta-title separators. A bare hyphen (`-`) is intentionally
// excluded because product names regularly contain internal hyphens
// (e.g. `MacBook-Pro`, `iPhone-256GB`) and treating them as separators
// causes `removeTrailingDuplicateSuffix` to strip legitimate name segments.
// The spaced hyphen ` - ` is handled explicitly below as a separate branch.
const META_TITLE_SEPARATORS = ['|', '–', '—', ':'] as const;
const META_TITLE_SPACED_HYPHEN = ' - ';

function stringsMatchCaseInsensitive(left: string, right: string): boolean {
  return left.localeCompare(right, undefined, { sensitivity: 'base' }) === 0;
}

function getTrailingSeparatedSegment(
  value: string
): { base: string; suffix: string } | null {
  const trimmedValue = value.trim();

  let bestIndex = -1;
  let separatorLength = 0;

  for (const separator of META_TITLE_SEPARATORS) {
    const index = trimmedValue.lastIndexOf(separator);
    if (index > bestIndex) {
      bestIndex = index;
      separatorLength = separator.length;
    }
  }

  // Spaced hyphen (` - `) is treated as a separator too, but bare hyphens
  // are ignored so product names with internal hyphens aren't mangled.
  const spacedHyphenIndex = trimmedValue.lastIndexOf(META_TITLE_SPACED_HYPHEN);
  if (spacedHyphenIndex > bestIndex) {
    bestIndex = spacedHyphenIndex;
    separatorLength = META_TITLE_SPACED_HYPHEN.length;
  }

  if (bestIndex === -1) {
    return null;
  }

  const base = trimmedValue.slice(0, bestIndex).trim();
  const suffix = trimmedValue.slice(bestIndex + separatorLength).trim();

  if (!base || !suffix) {
    return null;
  }

  return { base, suffix };
}

function removeTrailingDuplicateSuffix(value: string, suffix: string): string {
  const normalizedSuffix = normalizePlainText(suffix);
  if (!normalizedSuffix) {
    return value;
  }

  let normalizedValue = normalizePlainText(value);

  while (true) {
    const trailingSegment = getTrailingSeparatedSegment(normalizedValue);
    if (
      !trailingSegment ||
      !stringsMatchCaseInsensitive(trailingSegment.suffix, normalizedSuffix)
    ) {
      break;
    }

    const nextValue = trailingSegment.base;
    if (!nextValue || nextValue === normalizedValue) {
      break;
    }
    normalizedValue = nextValue;
  }

  return normalizedValue;
}

export {
  isRedundantPlatformListParenthetical,
  PLATFORM_ID_BY_ALIAS,
  stripRedundantPlatformParentheticals,
} from './seo-meta-title-platform-compaction';

import { stripRedundantPlatformParentheticals } from './seo-meta-title-platform-compaction';
import { truncateMetaTitle } from './truncate-meta-title';

/**
 * Generates a normalized SEO title with optional suffix and length cap.
 */
export function generateMetaTitle(
  title: string,
  options?: {
    maxLength?: number;
    suffix?: string;
    separator?: string;
    fallback?: string;
    dropSuffixWhenTooLong?: boolean;
  }
): string {
  const maxLength = validateMaxLength(
    options?.maxLength ?? DEFAULT_TITLE_MAX_LENGTH
  );
  const fallback = normalizePlainText(options?.fallback || '');
  let normalizedTitle = normalizePlainText(title) || fallback;
  const suffix = normalizePlainText(options?.suffix || '');
  const separator = options?.separator?.trim() || '|';

  if (!normalizedTitle) {
    normalizedTitle = suffix;
  }

  if (!normalizedTitle) {
    return '';
  }

  if (suffix) {
    const baseTitle = removeTrailingDuplicateSuffix(normalizedTitle, suffix);
    const trailingSegment = getTrailingSeparatedSegment(baseTitle);
    const hasSuffix =
      stringsMatchCaseInsensitive(baseTitle, suffix) ||
      (trailingSegment
        ? stringsMatchCaseInsensitive(trailingSegment.suffix, suffix)
        : false);
    normalizedTitle = hasSuffix
      ? baseTitle
      : `${baseTitle} ${separator} ${suffix}`;
  }

  if (normalizedTitle.length <= maxLength) {
    return normalizedTitle;
  }

  if (suffix) {
    const normalizedSuffix = normalizePlainText(suffix);
    const suffixFragment = ` ${separator} ${normalizedSuffix}`;
    if (normalizedTitle.endsWith(suffixFragment)) {
      const baseTitle = normalizedTitle
        .slice(0, normalizedTitle.length - suffixFragment.length)
        .trim();
      const compactBaseTitle = stripRedundantPlatformParentheticals(baseTitle);
      const isCompacted = compactBaseTitle !== baseTitle;

      if (isCompacted) {
        if (!compactBaseTitle) {
          return normalizedSuffix.length <= maxLength
            ? normalizedSuffix
            : truncateMetaTitle(normalizedSuffix, undefined, maxLength);
        }
        if (compactBaseTitle.length + suffixFragment.length <= maxLength) {
          return `${compactBaseTitle}${suffixFragment}`;
        }
      }

      const effectiveBaseTitle = isCompacted ? compactBaseTitle : baseTitle;
      const effectiveTitle = `${effectiveBaseTitle}${suffixFragment}`;

      return truncateMetaTitle(effectiveTitle, suffix, maxLength, {
        dropSuffixWhenTooLong: options?.dropSuffixWhenTooLong,
        separator,
      });
    }
  }

  if (!suffix) {
    const compactTitle = stripRedundantPlatformParentheticals(normalizedTitle);
    const isCompacted = compactTitle !== normalizedTitle;

    if (isCompacted) {
      if (!compactTitle) {
        return '';
      }
      if (compactTitle.length <= maxLength) {
        return compactTitle;
      }
    }

    const effectiveTitle = isCompacted ? compactTitle : normalizedTitle;
    return truncateMetaTitle(effectiveTitle, undefined, maxLength, {
      dropSuffixWhenTooLong: options?.dropSuffixWhenTooLong,
    });
  }

  return truncateMetaTitle(normalizedTitle, suffix, maxLength, {
    dropSuffixWhenTooLong: options?.dropSuffixWhenTooLong,
  });
}

export {
  type CollectionPageData,
  type CollectionPageJsonLdSchema,
  type CollectionPageProduct,
  generateCollectionPageSchema,
};

/**
 * Generates OnlineStore schema for platform and merchant storefront entities
 * @see https://schema.org/OnlineStore
 */
export interface OrganizationData {
  name: string;
  url: string;
  country?: string;
  logo?: string;
  description?: string;
  email?: string;
  telephone?: string;
  socialMedia?: {
    facebook?: string;
    instagram?: string;
    twitter?: string;
    linkedin?: string;
    youtube?: string;
  };
  foundingDate?: string;
  rating?: {
    ratingValue: number;
    reviewCount: number;
  };
  trustProfile?: MerchantTrustProfile;
}

/**
 * Generates Organization schema for merchant branding and trust.
 * @see https://schema.org/Organization
 */
export function generateOrganizationSchema(
  data: OrganizationData & { trustProfile?: MerchantTrustProfile }
): JsonLdStructuredData {
  const schema: JsonLdStructuredData = {
    '@context': 'https://schema.org',
    '@type': 'OnlineStore',
    name: escapeHtml(data.name),
    url: escapeHtml(data.url),
  };

  if (data.logo) {
    const safeLogo = escapeHtml(data.logo);
    schema.logo = {
      '@type': 'ImageObject',
      url: safeLogo,
      width: 600,
      height: 60,
    };
    schema.image = safeLogo;
  }

  if (data.description) {
    // Keep JSON-LD description values as plain text (stripped of HTML tags).
    // safeJsonLdStringify handles script-context escaping without emitting &amp;.
    const cleanDescription = stripHtmlTags(data.description).trim();
    if (cleanDescription) {
      schema.description = cleanDescription;
    }
  }

  const email = data.trustProfile?.supportEmail || data.email;
  if (email) {
    schema.email = escapeHtml(email);
  }

  const telephone = data.trustProfile?.supportPhone || data.telephone;
  if (telephone) {
    schema.telephone = escapeHtml(telephone);
  }

  const foundingDate =
    data.foundingDate ?? data.trustProfile?.foundedYear?.toString();
  if (foundingDate) {
    schema.foundingDate = escapeHtml(foundingDate);
  }

  const sameAs = buildSameAsUrls(data, data.trustProfile);
  if (sameAs.length > 0) {
    schema.sameAs = sameAs;
  }

  const contactPoint = buildContactPoint(data, data.trustProfile);
  if (contactPoint) {
    schema.contactPoint = contactPoint;
  }

  const aggregateRating = buildVerifiedMerchantAggregateRating(
    data.rating,
    data.trustProfile
  );
  if (aggregateRating) {
    schema.aggregateRating = aggregateRating;
  }

  const hasMerchantReturnPolicy = buildMerchantReturnPolicyFromTrustProfile(
    data.country ?? 'NG',
    data.trustProfile
  );

  if (hasMerchantReturnPolicy) {
    schema.hasMerchantReturnPolicy = hasMerchantReturnPolicy;
  }

  return schema;
}

/**
 * Generates WebSite schema with SearchAction for sitelinks search box
 * @see https://developers.google.com/search/docs/appearance/structured-data/sitelinks-searchbox
 */
export function generateWebSiteSchema(
  name: string,
  url: string,
  searchUrlTemplate?: string
): JsonLdStructuredData {
  const schema: JsonLdStructuredData = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: escapeHtml(name),
    url: escapeHtml(url),
  };

  // Add search action for sitelinks search box
  if (searchUrlTemplate) {
    schema.potentialAction = {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: escapeHtml(searchUrlTemplate),
      },
      'query-input': 'required name=search_term_string',
    };
  }

  return schema;
}

/**
 * Generates AggregateRating schema for products with reviews
 * Returns the aggregateRating object to be merged into Product schema
 * @see https://schema.org/AggregateRating
 */
export interface ReviewStats {
  averageRating: number;
  reviewCount: number;
}

export interface AggregateRatingSchema {
  '@type': 'AggregateRating';
  ratingValue: number;
  reviewCount: number;
  bestRating?: number;
  worstRating?: number;
}

/**
 * Generates AggregateRating schema for products with reviews.
 * Returns the aggregateRating object to be merged into Product schema.
 * @see https://schema.org/AggregateRating
 */
export function generateAggregateRating(
  stats: ReviewStats
): AggregateRatingSchema | null {
  if (!stats.reviewCount || stats.reviewCount === 0) {
    return null;
  }

  return {
    '@type': 'AggregateRating',
    ratingValue: Math.round(stats.averageRating * 10) / 10, // Round to 1 decimal
    reviewCount: stats.reviewCount,
    bestRating: 5,
    worstRating: 1,
  };
}

/**
 * Constructs a clean canonical URL by removing noisy query parameters.
 * Best practice for 2025: Point to the "clean" version of the URL (without tracking/sorting).
 *
 * @param baseUrl - The absolute base URL (e.g., "https://store.com/products")
 * @param searchParams - The current search parameters object
 * @param allowedParams - List of parameters to KEEP (e.g., ['page', 'q']). All others are stripped.
 */
export function constructCanonicalUrl(
  baseUrl: string,
  searchParams:
    | URLSearchParams
    | { entries(): IterableIterator<[string, string]> }
    | Record<string, string | string[] | undefined>,
  allowedParams: string[] = ['page']
): string {
  // Normalize searchParams to URLSearchParams
  const params = new URLSearchParams();

  if (searchParams) {
    const entries =
      searchParams instanceof URLSearchParams
        ? searchParams.entries()
        : Object.entries(searchParams);

    for (const [key, value] of entries) {
      // Only keep allowed parameters
      if (allowedParams.includes(key)) {
        if (Array.isArray(value)) {
          for (const v of value) {
            params.append(key, v);
          }
        } else if (value !== undefined) {
          params.append(key, value as string);
        }
      }
    }
  }

  const queryString = params.toString();
  return queryString ? `${baseUrl}?${queryString}` : baseUrl;
}

export {
  type BlogPostSchemaData,
  generateBlogPostSchema,
} from '@/lib/blog-post-schema';
