import { JsonLd } from '@/components/seo/json-ld';
import type { CachedMerchant } from '@/lib/cached-data';
import { productSchemaOfferShippingEligibility } from '@/lib/product-schema-offer-shipping-eligibility';
import type { Product } from '@/lib/products';
import type { fetchCachedMerchantZoneSchemaRates } from '@/lib/storefront-product/fetch-cached-merchant-zone-schema-rates';
import { getCachedProductSchemaReviews } from '@/lib/storefront-product/get-cached-product-schema-reviews';
import { getCachedProductSchemaShipping } from '@/lib/storefront-product/get-cached-product-schema-shipping';
import { resolveProductSchemaWeightBoundsKg } from '@/lib/storefront-product/resolve-uniform-product-schema-weight-kg';
import type { MerchantTrustProfile } from '@/lib/storefront-trust/merchant-trust-profile-types';
import {
  buildCategoryProductJsonLd,
  type DerivedProductSpecData,
} from './category-product-structured-data';

export const DEFERRED_SCHEMA_ENRICHMENT_DEADLINE_MS = 900;
/**
 * Deferred `<Suspense>` deadline for PDP schema shipping enrichment: initial
 * PDP HTML shell flushes immediately `onShellReady` without waiting on this
 * boundary, while two sequential remote Vercel `'use cache'` reads in `dub1`
 * (`loadCachedMerchantShippingRatesPayload` + `fetchCachedGiglNigeriaBenchmarkRates`,
 * ~160–280ms across cold Lambda containers) resolve deterministically within
 * 600ms and slower cold multi-second GIGL carrier discoveries detach into `after()`.
 */
export const SYNCHRONOUS_PDP_SCHEMA_SHIPPING_BUDGET_MS = 600;

function withOverallSchemaDeadline<T>(
  factory: (signal: AbortSignal) => Promise<T>,
  deadlineMs = DEFERRED_SCHEMA_ENRICHMENT_DEADLINE_MS
): Promise<T | undefined> {
  const controller = new AbortController();
  const promise = factory(controller.signal);
  void promise.catch(() => undefined);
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

function resolveEmittedSchemaPriceBounds(product: Product): {
  hasEligibleOffer: boolean;
  min: number | null;
  max: number | null;
} {
  const candidates: number[] = [];
  const pushValidPrice = (value: unknown) => {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      candidates.push(value);
    }
  };

  if (Array.isArray(product.variants) && product.variants.length > 0) {
    for (const variant of product.variants) {
      if (
        productSchemaOfferShippingEligibility.isVariantOfferEligible(
          product,
          variant
        )
      ) {
        pushValidPrice(
          variant.price_override ??
            (variant as { price?: number | null }).price ??
            product.price
        );
      }
    }
  } else if (Array.isArray(product.offers) && product.offers.length > 0) {
    for (const offer of product.offers) {
      if (
        productSchemaOfferShippingEligibility.isConditionOfferEligible(
          product,
          offer
        )
      ) {
        pushValidPrice(offer.price);
      }
    }
  } else if (
    productSchemaOfferShippingEligibility.isBaseProductOfferEligible(product)
  ) {
    pushValidPrice(product.price);
  }

  if (candidates.length === 0) {
    return { hasEligibleOffer: false, min: null, max: null };
  }
  return {
    hasEligibleOffer: true,
    min: Math.min(...candidates),
    max: Math.max(...candidates),
  };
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
  const emittedPriceBounds = resolveEmittedSchemaPriceBounds(product);
  const resolveShippingPromise = async () => {
    if (!emittedPriceBounds.hasEligibleOffer) {
      return undefined;
    }
    const weightBounds = resolveProductSchemaWeightBoundsKg(product);
    const hasWeightSpan =
      weightBounds !== null &&
      Math.round(weightBounds.minWeightKg * 10_000) !==
        Math.round(weightBounds.maxWeightKg * 10_000);
    try {
      return await withOverallSchemaDeadline(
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
            productPrice: emittedPriceBounds.min ?? product.price,
            minProductPrice: emittedPriceBounds.min,
            maxProductPrice: emittedPriceBounds.max,
            weightKg: weightBounds?.maxWeightKg ?? null,
            ...(hasWeightSpan && weightBounds
              ? {
                  minWeightKg: weightBounds.minWeightKg,
                  maxWeightKg: weightBounds.maxWeightKg,
                }
              : {}),
            trustProfile,
            signal,
            ...(precheckedZoneRatesPromise
              ? { precheckedZoneRatesPromise }
              : {}),
          }),
        deadlineMs
      );
    } catch {
      return undefined;
    }
  };
  const resolveReviewsPromise = async () => {
    try {
      return await withOverallSchemaDeadline(
        (signal) =>
          getCachedProductSchemaReviews({
            merchantId: merchant.id,
            productId: product.id,
            signal,
          }),
        deadlineMs
      );
    } catch {
      return undefined;
    }
  };

  const [resolvedSchemaShipping, resolvedReviewSignals] = await Promise.all([
    resolveShippingPromise(),
    resolveReviewsPromise(),
  ]);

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
    reviewSignals: resolvedReviewSignals,
  });

  return <JsonLd data={productSchema} />;
}
