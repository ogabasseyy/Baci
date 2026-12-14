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

/**
 * Single synchronous initial-HTML schema shipping deadline (900ms > the 800ms
 * merchant-zone DB timeout so cold merchant-zone rates resolve without flapping,
 * while multi-second cold GIGL probes detach cleanly and finish warming in the
 * background via `after()` registered synchronously inside the active RSC scope).
 */
export const DEFERRED_SCHEMA_ENRICHMENT_DEADLINE_MS = 900;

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
