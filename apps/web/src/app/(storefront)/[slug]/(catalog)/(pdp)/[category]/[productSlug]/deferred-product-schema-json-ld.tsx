import { JsonLd } from '@/components/seo/json-ld';
import type { CachedMerchant } from '@/lib/cached-data';
import type { Product } from '@/lib/products';
import { productWeightToKg } from '@/lib/shipping/product-weight-to-kg';
import { getCachedProductSchemaShipping } from '@/lib/storefront-product/get-cached-product-schema-shipping';
import { runWithSchemaShippingAbortSignal } from '@/lib/storefront-product/schema-shipping-abort-context';
import { getProductPriceRange } from '@/lib/storefront-product-price-seo';
import type { MerchantTrustProfile } from '@/lib/storefront-trust/merchant-trust-profile-types';
import {
  buildCategoryProductJsonLd,
  type DerivedProductSpecData,
} from './category-product-structured-data';

export const DEFERRED_SCHEMA_ENRICHMENT_DEADLINE_MS = 900;

function withOverallSchemaDeadline<T>(
  factory: () => Promise<T>,
  deadlineMs = DEFERRED_SCHEMA_ENRICHMENT_DEADLINE_MS
): Promise<T | undefined> {
  const controller = new AbortController();
  const promise = runWithSchemaShippingAbortSignal(controller.signal, factory);
  void promise.catch(() => undefined);
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const deadlinePromise = new Promise<undefined>((resolve) => {
    timeoutId = setTimeout(() => {
      controller.abort(new Error('Deferred product schema deadline exceeded'));
      resolve(undefined);
    }, deadlineMs);
  });

  return Promise.race([promise, deadlinePromise]).finally(() => {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  });
}

export interface DeferredProductSchemaJsonLdProps {
  acceptedPaymentMethods: readonly string[];
  baseUrl: string;
  currency: string;
  derivedSpecData: DerivedProductSpecData;
  merchant: CachedMerchant;
  product: Product;
  productUrl: string;
  trustProfile: MerchantTrustProfile;
}

export async function DeferredProductSchemaJsonLd({
  acceptedPaymentMethods,
  baseUrl,
  currency,
  derivedSpecData,
  merchant,
  product,
  productUrl,
  trustProfile,
}: DeferredProductSchemaJsonLdProps) {
  const priceRange = getProductPriceRange(product);
  let resolvedSchemaShipping: Awaited<
    ReturnType<typeof getCachedProductSchemaShipping>
  >;
  try {
    resolvedSchemaShipping = await withOverallSchemaDeadline(() =>
      getCachedProductSchemaShipping({
        merchantId: merchant.id,
        country: merchant.country || 'NG',
        currency,
        merchantBusinessAddress: merchant.business_address,
        merchantBusinessName: merchant.business_name,
        merchantPhone: merchant.phone,
        merchantRegisteredAddress:
          merchant.registered_address ?? trustProfile.registeredAddress ?? null,
        merchantStateCode:
          (merchant as CachedMerchant & { state_code?: string | null })
            .state_code ?? null,
        productPrice: priceRange?.min ?? product.price,
        minProductPrice: priceRange?.min ?? product.price,
        maxProductPrice: priceRange?.max ?? product.price,
        weightKg: productWeightToKg(product.weight_value, product.weight_unit),
        trustProfile,
      })
    );
  } catch {
    resolvedSchemaShipping = undefined;
  }

  const productSchema = buildCategoryProductJsonLd({
    product,
    derivedSpecData,
    productUrl,
    merchant,
    baseUrl,
    currency,
    trustProfile,
    acceptedPaymentMethods,
    shippingDetails: resolvedSchemaShipping,
  });

  return <JsonLd data={productSchema} />;
}
