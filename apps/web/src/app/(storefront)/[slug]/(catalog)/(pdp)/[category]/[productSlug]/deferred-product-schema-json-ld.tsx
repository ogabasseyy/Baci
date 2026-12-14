import { JsonLd } from '@/components/seo/json-ld';
import type { CachedMerchant } from '@/lib/cached-data';
import type { Product } from '@/lib/products';
import { productWeightToKg } from '@/lib/shipping/product-weight-to-kg';
import { getCachedProductSchemaShipping } from '@/lib/storefront-product/get-cached-product-schema-shipping';
import { getProductPriceRange } from '@/lib/storefront-product-price-seo';
import type { MerchantTrustProfile } from '@/lib/storefront-trust/merchant-trust-profile-types';
import { buildDeferredOfferShippingJsonLdPatch } from './category-product-structured-data';

export interface DeferredProductSchemaJsonLdProps {
  currency: string;
  merchant: CachedMerchant;
  offerIds: readonly string[];
  product: Product;
  productUrl: string;
  trustProfile: MerchantTrustProfile;
}

export async function DeferredProductSchemaJsonLd({
  currency,
  merchant,
  offerIds,
  product,
  productUrl,
  trustProfile,
}: DeferredProductSchemaJsonLdProps) {
  const priceRange = getProductPriceRange(product);
  const resolvedSchemaShipping = await getCachedProductSchemaShipping({
    merchantId: merchant.id,
    country: merchant.country || 'NG',
    currency,
    merchantBusinessAddress: merchant.business_address,
    merchantBusinessName: merchant.business_name,
    merchantPhone: merchant.phone,
    productPrice: priceRange?.min ?? product.price,
    minProductPrice: priceRange?.min ?? product.price,
    maxProductPrice: priceRange?.max ?? product.price,
    weightKg: productWeightToKg(product.weight_value, product.weight_unit),
    trustProfile,
  });
  const shippingPatch = buildDeferredOfferShippingJsonLdPatch({
    offerIds,
    productUrl,
    shippingDetails: resolvedSchemaShipping,
  });
  if (!shippingPatch) {
    return null;
  }

  return <JsonLd data={shippingPatch} />;
}
