import { OGABASSEY_HOME_SCHEMA_PRODUCT_LIMIT } from '@/components/storefront/ogabassey/config/products';
import type { CachedMerchant } from '@/lib/cached-data';
import type { Product } from '@/lib/products';
import {
  generateCollectionPageSchema,
  generateMetaDescription,
} from '@/lib/seo-utils';
import { buildMerchantTrustProfile } from '@/lib/storefront-trust/build-merchant-trust-profile';

export function buildStorefrontHomeCollectionSchema({
  baseUrl,
  currencyCode,
  isOgabasseyTemplate,
  merchant,
  merchantProducts,
}: {
  baseUrl: string;
  currencyCode: string;
  isOgabasseyTemplate: boolean;
  merchant: CachedMerchant;
  merchantProducts: Product[];
}): ReturnType<typeof generateCollectionPageSchema> | null {
  const schemaProducts = isOgabasseyTemplate
    ? merchantProducts.slice(0, OGABASSEY_HOME_SCHEMA_PRODUCT_LIMIT)
    : merchantProducts;

  if (schemaProducts.length === 0) {
    return null;
  }

  return generateCollectionPageSchema({
    name: `${merchant.business_name} featured products`,
    description: generateMetaDescription(
      merchant.site_description ||
        merchant.site_tagline ||
        `Featured products from ${merchant.business_name}.`
    ),
    url: baseUrl,
    products: schemaProducts,
    merchantName: merchant.business_name,
    country: merchant.country || 'NG',
    currency: currencyCode,
    trustProfile: buildMerchantTrustProfile(merchant, baseUrl),
  });
}
