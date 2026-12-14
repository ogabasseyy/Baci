import type { CachedMerchant } from '@/lib/cached-data';
import { normalizeCountryCode } from '@/lib/normalize-country-code';
import {
  buildOfferShippingDetailsFromRates,
  type ProductSchemaShippingDetails,
} from '@/lib/product-schema-shipping';
import type { Product } from '@/lib/products';
import { buildMerchantSenderInfo } from '@/lib/shipping/merchant-sender-location';
import { productWeightToKg } from '@/lib/shipping/product-weight-to-kg';
import { isGiglRuntimeConfigured } from '@/lib/shipping/providers/gigl.constants';
import {
  resolveExactGiglItemValueNgn,
  resolveExactGiglWeightKg,
} from '@/lib/storefront-product/fetch-cached-gigl-schema-benchmark-rates';
import { fetchCachedMerchantZoneSchemaRates } from '@/lib/storefront-product/fetch-cached-merchant-zone-schema-rates';
import { getProductPriceRange } from '@/lib/storefront-product-price-seo';
import type { MerchantTrustProfile } from '@/lib/storefront-trust/merchant-trust-profile-types';

const SYNCHRONOUS_MERCHANT_ZONE_PRECHECK_TIMEOUT_MS = 60;

class SynchronousMerchantZonePrecheckTimeoutError extends Error {
  constructor() {
    super('Synchronous merchant zone precheck timeout');
    this.name = 'SynchronousMerchantZonePrecheckTimeoutError';
  }
}

export type CategoryProductSchemaMode =
  | {
      mode: 'synchronous';
      shippingDetails: ProductSchemaShippingDetails | undefined;
    }
  | {
      mode: 'deferred';
      precheckedZoneRatesPromise?: Promise<
        Awaited<ReturnType<typeof fetchCachedMerchantZoneSchemaRates>>
      >;
    };

function withFastZoneTimeout<T>(promise: Promise<T>): Promise<T> {
  void promise.catch(() => undefined);
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(
      () => reject(new SynchronousMerchantZonePrecheckTimeoutError()),
      SYNCHRONOUS_MERCHANT_ZONE_PRECHECK_TIMEOUT_MS
    );
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  });
}

/**
 * Keeps `Product` / `ProductGroup` JSON-LD synchronous in the initial HTML
 * whenever shipping is free, warm merchant zone rates resolve quickly, or
 * neither merchant zone rates nor GIGL benchmark quotes can resolve for the
 * product. If a cold merchant-zone cache miss exceeds the fast precheck budget
 * (60ms) or live GIGL benchmark quotes are resolvable, defers behind
 * `<Suspense>` (`DeferredProductSchemaJsonLd`, 900ms deadline) so PDP TTFB is
 * never blocked while `OfferShippingDetails` is still preserved.
 */
export async function resolveCategoryProductSchemaMode({
  currency,
  merchant,
  product,
  trustProfile,
}: {
  currency: string;
  merchant: CachedMerchant;
  product: Product;
  trustProfile: MerchantTrustProfile;
}): Promise<CategoryProductSchemaMode> {
  const shippingPolicy = trustProfile.shippingPolicy;
  if (!shippingPolicy || shippingPolicy.shippingFeeType === 'free') {
    return { mode: 'synchronous', shippingDetails: undefined };
  }

  const normalizedCountry = normalizeCountryCode(merchant.country || 'NG');
  const normalizedCurrency = currency.trim().toUpperCase();
  if (!normalizedCountry || !/^[A-Z]{3}$/.test(normalizedCurrency)) {
    return { mode: 'synchronous', shippingDetails: undefined };
  }

  const priceRange = getProductPriceRange(product);
  const minProductPrice = priceRange?.min ?? product.price;
  const maxProductPrice = priceRange?.max ?? product.price;

  const zoneRatesPromise = fetchCachedMerchantZoneSchemaRates({
    merchantId: merchant.id,
    country: normalizedCountry,
    currency: normalizedCurrency,
    subtotal: minProductPrice,
    minSubtotal: minProductPrice,
    maxSubtotal: maxProductPrice,
  });

  try {
    const {
      rates: merchantRates,
      enabledProviderCodes,
      hasConfiguredMerchantRates,
    } = await withFastZoneTimeout(zoneRatesPromise);

    if (merchantRates.length > 0) {
      return {
        mode: 'synchronous',
        shippingDetails: buildOfferShippingDetailsFromRates(
          merchantRates,
          trustProfile
        ),
      };
    }

    if (hasConfiguredMerchantRates) {
      return { mode: 'synchronous', shippingDetails: undefined };
    }

    const canResolveGiglForProduct =
      Array.isArray(enabledProviderCodes) &&
      enabledProviderCodes.includes('GIGL') &&
      isGiglRuntimeConfigured() &&
      shippingPolicy.shippingFeeType === 'calculated' &&
      normalizedCountry === 'NG' &&
      normalizedCurrency === 'NGN' &&
      minProductPrice === maxProductPrice;

    if (!canResolveGiglForProduct) {
      return { mode: 'synchronous', shippingDetails: undefined };
    }

    const weightKg = productWeightToKg(
      product.weight_value,
      product.weight_unit
    );
    const sender = buildMerchantSenderInfo({
      businessAddress: merchant.business_address ?? null,
      businessName: merchant.business_name ?? null,
      phone: merchant.phone ?? null,
      registeredAddress:
        merchant.registered_address ?? trustProfile.registeredAddress ?? null,
      stateCode:
        (merchant as CachedMerchant & { state_code?: string | null })
          .state_code ?? null,
    });

    if (
      resolveExactGiglWeightKg(weightKg) === null ||
      resolveExactGiglItemValueNgn(maxProductPrice) === null ||
      !sender?.city.trim() ||
      !sender.state.trim()
    ) {
      return { mode: 'synchronous', shippingDetails: undefined };
    }

    return { mode: 'deferred', precheckedZoneRatesPromise: zoneRatesPromise };
  } catch (error) {
    if (error instanceof SynchronousMerchantZonePrecheckTimeoutError) {
      return { mode: 'deferred', precheckedZoneRatesPromise: zoneRatesPromise };
    }
    return { mode: 'synchronous', shippingDetails: undefined };
  }
}
