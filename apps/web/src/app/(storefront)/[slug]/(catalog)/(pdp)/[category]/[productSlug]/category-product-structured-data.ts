import { buildOgabasseyProductSpecData } from '@/components/storefront/ogabassey/product-spec-data';
import type { CachedMerchant } from '@/lib/cached-data';
import { generateStorefrontProductSchema } from '@/lib/generate-storefront-product-schema';
import type { JsonLdGraphData } from '@/lib/json-ld-types';
import type { ProductSchemaShippingDetails } from '@/lib/product-schema-shipping';
import type { Product } from '@/lib/products';
import {
  generateBreadcrumbSchema,
  generateSlug,
  getValidatedProductUrl,
} from '@/lib/seo-utils';
import type { MerchantTrustProfile } from '@/lib/storefront-trust/merchant-trust-profile-types';

interface CategoryProductStructuredDataInput {
  product: Product;
  merchant: Pick<
    CachedMerchant,
    'business_name' | 'slug' | 'country' | 'logo_url'
  >;
  baseUrl: string;
  currency: string;
  trustProfile: MerchantTrustProfile;
  acceptedPaymentMethods: readonly string[];
  shippingDetails?: ProductSchemaShippingDetails;
}

function resolveOfferNodeId(
  offerRecord: Record<string, unknown>,
  fallbackId: string
): string {
  const existingId = offerRecord['@id'];
  return typeof existingId === 'string' && existingId.trim().length > 0
    ? existingId.trim()
    : fallbackId;
}

function attachDeterministicOfferIds(
  productSchema: Record<string, unknown>,
  productUrl: string
): string[] {
  const cleanUrl = productUrl.trim().replace(/\/+$/, '');
  if (!cleanUrl) {
    return [];
  }

  if (
    productSchema['@type'] === 'ProductGroup' &&
    Array.isArray(productSchema.hasVariant)
  ) {
    const offerIds: string[] = [];
    productSchema.hasVariant = productSchema.hasVariant.map(
      (variantNode, index) => {
        if (
          !variantNode ||
          typeof variantNode !== 'object' ||
          Array.isArray(variantNode)
        ) {
          return variantNode;
        }
        const record = variantNode as Record<string, unknown>;
        if (
          !record.offers ||
          typeof record.offers !== 'object' ||
          Array.isArray(record.offers)
        ) {
          return variantNode;
        }
        const offerRecord = record.offers as Record<string, unknown>;
        const offerId = resolveOfferNodeId(
          offerRecord,
          `${cleanUrl}#variant-offer-${index + 1}`
        );
        offerIds.push(offerId);
        return {
          ...record,
          offers: {
            ...offerRecord,
            '@id': offerId,
          },
        };
      }
    );
    return offerIds;
  }

  if (Array.isArray(productSchema.offers)) {
    const offerIds: string[] = [];
    productSchema.offers = productSchema.offers.map((offerNode, index) => {
      if (
        !offerNode ||
        typeof offerNode !== 'object' ||
        Array.isArray(offerNode)
      ) {
        return offerNode;
      }
      const offerRecord = offerNode as Record<string, unknown>;
      const offerId = resolveOfferNodeId(
        offerRecord,
        `${cleanUrl}#offer-${index + 1}`
      );
      offerIds.push(offerId);
      return {
        ...offerRecord,
        '@id': offerId,
      };
    });
    return offerIds;
  }

  if (productSchema.offers && typeof productSchema.offers === 'object') {
    const offerRecord = productSchema.offers as Record<string, unknown>;
    const offerId = resolveOfferNodeId(offerRecord, `${cleanUrl}#offer`);
    productSchema.offers = {
      ...offerRecord,
      '@id': offerId,
    };
    return [offerId];
  }

  return [];
}

export function buildDeferredOfferShippingJsonLdPatch({
  offerIds,
  productUrl,
  shippingDetails,
}: {
  offerIds: readonly string[];
  productUrl: string;
  shippingDetails?: ProductSchemaShippingDetails;
}): JsonLdGraphData | null {
  const hasShipping = Array.isArray(shippingDetails)
    ? shippingDetails.length > 0
    : Boolean(shippingDetails);
  const firstOfferId = offerIds[0];
  if (!hasShipping || !shippingDetails || !firstOfferId) {
    return null;
  }

  if (offerIds.length === 1) {
    return {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@id': firstOfferId,
          shippingDetails,
        },
      ],
    };
  }

  const cleanUrl = productUrl.trim().replace(/\/+$/, '');
  const shippingPolicyBaseId = `${cleanUrl}#shipping-policy`;
  const definitions = Array.isArray(shippingDetails)
    ? shippingDetails.map((detail, index) => ({
        ...detail,
        '@id':
          shippingDetails.length === 1
            ? shippingPolicyBaseId
            : `${shippingPolicyBaseId}-${index + 1}`,
      }))
    : { ...shippingDetails, '@id': shippingPolicyBaseId };
  const references = Array.isArray(shippingDetails)
    ? shippingDetails.map((_, index) => ({
        '@id':
          shippingDetails.length === 1
            ? shippingPolicyBaseId
            : `${shippingPolicyBaseId}-${index + 1}`,
      }))
    : { '@id': shippingPolicyBaseId };

  return {
    '@context': 'https://schema.org',
    '@graph': offerIds.map((offerId, index) => ({
      '@id': offerId,
      shippingDetails: index === 0 ? definitions : references,
    })),
  };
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
}: CategoryProductStructuredDataInput) {
  const derivedSpecData = buildOgabasseyProductSpecData(product);
  const schemaProduct =
    derivedSpecData.detailedSpecs.length > 0
      ? { ...product, specifications: derivedSpecData.detailedSpecs }
      : product;
  const productUrl = getValidatedProductUrl(product, baseUrl, merchant.slug);
  const productSchema = generateStorefrontProductSchema(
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
  const offerIds = attachDeterministicOfferIds(productSchema, productUrl);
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
    productSchema,
    breadcrumbSchema,
    productUrl,
    offerIds,
  };
}
