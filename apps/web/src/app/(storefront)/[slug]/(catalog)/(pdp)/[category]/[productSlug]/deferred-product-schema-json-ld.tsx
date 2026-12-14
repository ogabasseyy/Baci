import { after } from 'next/server';
import { JsonLd } from '@/components/seo/json-ld';
import type { CachedMerchant } from '@/lib/cached-data';
import type { Product } from '@/lib/products';
import { productWeightToKg } from '@/lib/shipping/product-weight-to-kg';
import type { fetchCachedMerchantZoneSchemaRates } from '@/lib/storefront-product/fetch-cached-merchant-zone-schema-rates';
import { getCachedProductSchemaShipping } from '@/lib/storefront-product/get-cached-product-schema-shipping';
import { getProductPriceRange } from '@/lib/storefront-product-price-seo';
import type { MerchantTrustProfile } from '@/lib/storefront-trust/merchant-trust-profile-types';
import {
  buildCategoryProductJsonLd,
  type DerivedProductSpecData,
} from './category-product-structured-data';

export const DEFERRED_SCHEMA_ENRICHMENT_DEADLINE_MS = 900;
/**
 * Tight 150ms synchronous initial-HTML deadline for PDP renders: warm `'use cache'`
 * hits (<5ms) and normal merchant-zone DB lookups (<100ms) resolve in initial HTML,
 * while slow cold lookups detach at 150ms without blocking PDP TTFB and finish
 * warming `'use cache'` in the background via `after()`.
 */
export const SYNCHRONOUS_PDP_SCHEMA_SHIPPING_BUDGET_MS = 150;

function registerActiveRequestWarming(promise: Promise<unknown>): void {
  try {
    after(() => promise.catch(() => undefined));
  } catch {
    // Outside a Next.js request scope (e.g. unit tests); promise continues in-process.
  }
}

function withOverallSchemaDeadline<T>(
  factory: (signal: AbortSignal) => Promise<T>,
  deadlineMs = DEFERRED_SCHEMA_ENRICHMENT_DEADLINE_MS
): Promise<T | undefined> {
  const controller = new AbortController();
  const promise = factory(controller.signal);
  void promise.catch(() => undefined);
  // Register `after()` synchronously during active RSC render (never inside setTimeout).
  registerActiveRequestWarming(promise);
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const deadlinePromise = new Promise<undefined>((resolve) => {
    timeoutId = setTimeout(() => {
      controller.abort(new Error('Product schema shipping budget exceeded'));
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
  deadlineMs?: number;
  derivedSpecData: DerivedProductSpecData;
  merchant: CachedMerchant;
  precheckedZoneRatesPromise?: Promise<
    Awaited<ReturnType<typeof fetchCachedMerchantZoneSchemaRates>>
  >;
  product: Product;
  productUrl: string;
  trustProfile: MerchantTrustProfile;
}

export async function DeferredProductSchemaJsonLd({
  acceptedPaymentMethods,
  baseUrl,
  currency,
  deadlineMs = DEFERRED_SCHEMA_ENRICHMENT_DEADLINE_MS,
  derivedSpecData,
  merchant,
  precheckedZoneRatesPromise,
  product,
  productUrl,
  trustProfile,
}: DeferredProductSchemaJsonLdProps) {
  const priceRange = getProductPriceRange(product);
  let resolvedSchemaShipping: Awaited<
    ReturnType<typeof getCachedProductSchemaShipping>
  >;
  try {
    resolvedSchemaShipping = await withOverallSchemaDeadline(
      (signal) =>
        getCachedProductSchemaShipping({
          merchantId: merchant.id,
          country: merchant.country || 'NG',
          currency,
          merchantBusinessAddress: merchant.business_address,
          merchantBusinessName: merchant.business_name,
          merchantPhone: merchant.phone,
          merchantRegisteredAddress:
            merchant.registered_address ??
            trustProfile.registeredAddress ??
            null,
          merchantStateCode:
            (merchant as CachedMerchant & { state_code?: string | null })
              .state_code ?? null,
          productPrice: priceRange?.min ?? product.price,
          minProductPrice: priceRange?.min ?? product.price,
          maxProductPrice: priceRange?.max ?? product.price,
          weightKg: productWeightToKg(
            product.weight_value,
            product.weight_unit
          ),
          trustProfile,
          signal,
          ...(precheckedZoneRatesPromise ? { precheckedZoneRatesPromise } : {}),
        }),
      deadlineMs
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
