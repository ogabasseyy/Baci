import { JsonLd } from '@/components/seo/json-ld';
import type { CachedMerchant } from '@/lib/cached-data';
import { isKorapayConfigured } from '@/lib/korapay';
import { isPaystackConfigured } from '@/lib/paystack';
import type { Product } from '@/lib/products';
import { buildStorefrontAcceptedPaymentMethods } from '@/lib/seo-utils';
import { productWeightToKg } from '@/lib/shipping/product-weight-to-kg';
import { getCachedProductSchemaShipping } from '@/lib/storefront-product/get-cached-product-schema-shipping';
import { getProductPriceRange } from '@/lib/storefront-product-price-seo';
import type { MerchantTrustProfile } from '@/lib/storefront-trust/merchant-trust-profile-types';
import { buildCategoryProductStructuredData } from './category-product-structured-data';

const DEFAULT_SHIPPING_SSR_BUDGET_MS = 250;

function withShippingLookupBudget<T>(
  promise: Promise<T>,
  budgetMs: number
): Promise<T | undefined> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const budgetPromise = new Promise<undefined>((resolve) => {
    timeoutId = setTimeout(() => resolve(undefined), budgetMs);
  });

  return Promise.race([promise, budgetPromise]).finally(() => {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  });
}

export interface DeferredProductSchemaJsonLdProps {
  baseUrl: string;
  currency: string;
  merchant: CachedMerchant;
  product: Product;
  shippingLookupBudgetMs?: number;
  trustProfile: MerchantTrustProfile;
}

export async function DeferredProductSchemaJsonLd({
  baseUrl,
  currency,
  merchant,
  product,
  shippingLookupBudgetMs = DEFAULT_SHIPPING_SSR_BUDGET_MS,
  trustProfile,
}: DeferredProductSchemaJsonLdProps) {
  const priceRange = getProductPriceRange(product);
  const shippingPromise = getCachedProductSchemaShipping({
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
  void shippingPromise.catch(() => undefined);
  const resolvedSchemaShipping = await withShippingLookupBudget(
    shippingPromise,
    shippingLookupBudgetMs
  );
  const { productSchema } = buildCategoryProductStructuredData({
    product,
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

  return <JsonLd data={productSchema} />;
}
