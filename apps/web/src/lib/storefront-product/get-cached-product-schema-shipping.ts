import type { RegisteredAddress } from '@baci/shared';
import { normalizeCountryCode } from '@/lib/normalize-country-code';
import {
  buildOfferShippingDetailsFromRates,
  type ProductSchemaShippingDetails,
} from '@/lib/product-schema-shipping';
import { buildMerchantSenderInfo } from '@/lib/shipping/merchant-sender-location';
import type { MerchantTrustProfile } from '@/lib/storefront-trust/merchant-trust-profile-types';
import {
  fetchCachedGiglNigeriaBenchmarkRates,
  resolveExactGiglItemValueNgn,
  resolveExactGiglWeightKg,
} from './fetch-cached-gigl-schema-benchmark-rates';
import { fetchCachedMerchantZoneSchemaRates } from './fetch-cached-merchant-zone-schema-rates';
import {
  buildGiglBenchmarkKey,
  registerGiglBenchmarkWaiter,
} from './gigl-schema-quote-scheduler';

const SCHEMA_MERCHANT_RATES_TIMEOUT_MS = 800;
const MAX_CONCURRENT_GIGL_BENCHMARK_DISCOVERIES = 2;
let activeGiglBenchmarkDiscoveries = 0;

function withMerchantRatesTimeout<T>(
  promise: Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) {
    void promise.catch(() => undefined);
    return Promise.reject(
      new Error('Merchant schema shipping rates lookup aborted')
    );
  }
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(
      () => reject(new Error('Merchant schema shipping rates lookup timeout')),
      SCHEMA_MERCHANT_RATES_TIMEOUT_MS
    );
    if (signal) {
      onAbort = () =>
        reject(new Error('Merchant schema shipping rates lookup aborted'));
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
    if (signal && onAbort) {
      signal.removeEventListener('abort', onAbort);
    }
  });
}

export interface ResolveProductSchemaShippingInput {
  merchantId: string;
  country: string;
  currency: string;
  merchantBusinessAddress?: string | null;
  merchantBusinessName?: string | null;
  merchantPhone?: string | null;
  merchantRegisteredAddress?: RegisteredAddress | null;
  merchantStateCode?: string | null;
  productPrice?: number | null;
  minProductPrice?: number | null;
  maxProductPrice?: number | null;
  weightKg?: number | null;
  trustProfile?: MerchantTrustProfile;
  signal?: AbortSignal;
}

/**
 * Resolves concrete `OfferShippingDetails` for product structured data using:
 * 1. Merchant-configured zone rates (resolved with `matchShippingZone` and
 *    `computeMerchantRates` across the product's purchasable offer subtotal
 *    interval, emitting `addressRegion` only for Google-supported regional
 *    countries US/AU/JP and emitting country-level rates only when every
 *    matched destination shares identical `(price, transitWindow)` options), or
 * 2. When NO custom merchant ship rates are configured (`!hasConfiguredMerchantRates`)
 *    and the product has a uniform offer price, cached GIGL API quotes at the
 *    product's exact price and weight across all six Nigerian geopolitical
 *    zones (with a 3-minute negative cache on provider outages).
 */
export async function getCachedProductSchemaShipping({
  merchantId,
  country,
  currency,
  merchantBusinessAddress,
  merchantBusinessName,
  merchantPhone,
  merchantRegisteredAddress,
  merchantStateCode,
  productPrice,
  minProductPrice,
  maxProductPrice,
  weightKg,
  trustProfile,
  signal,
}: ResolveProductSchemaShippingInput): Promise<
  ProductSchemaShippingDetails | undefined
> {
  const shippingPolicy = trustProfile?.shippingPolicy;
  if (!shippingPolicy || shippingPolicy.shippingFeeType === 'free') {
    return undefined;
  }

  const normalizedCountry = normalizeCountryCode(country);
  const normalizedCurrency = currency.trim().toUpperCase();
  if (!normalizedCountry || !/^[A-Z]{3}$/.test(normalizedCurrency)) {
    return undefined;
  }

  if (signal?.aborted) {
    return undefined;
  }

  try {
    const {
      rates: merchantRates,
      enabledProviderCodes,
      hasConfiguredMerchantRates,
    } = await withMerchantRatesTimeout(
      fetchCachedMerchantZoneSchemaRates({
        merchantId,
        country: normalizedCountry,
        currency: normalizedCurrency,
        subtotal: productPrice,
        minSubtotal: minProductPrice,
        maxSubtotal: maxProductPrice,
      }),
      signal
    );
    const merchantDetails =
      merchantRates.length > 0
        ? buildOfferShippingDetailsFromRates(merchantRates, trustProfile)
        : undefined;
    if (merchantDetails || hasConfiguredMerchantRates) {
      return merchantDetails;
    }

    const isGiglEnabledForMerchant =
      Array.isArray(enabledProviderCodes) &&
      enabledProviderCodes.includes('GIGL');

    if (
      isGiglEnabledForMerchant &&
      shippingPolicy.shippingFeeType === 'calculated' &&
      normalizedCountry === 'NG' &&
      normalizedCurrency === 'NGN'
    ) {
      const resolvedMin = minProductPrice ?? productPrice;
      const resolvedMax = maxProductPrice ?? productPrice;
      if (resolvedMin !== resolvedMax) {
        return undefined;
      }

      const sender = buildMerchantSenderInfo({
        businessAddress: merchantBusinessAddress ?? null,
        businessName: merchantBusinessName ?? null,
        phone: merchantPhone ?? null,
        registeredAddress:
          merchantRegisteredAddress ?? trustProfile?.registeredAddress ?? null,
        stateCode: merchantStateCode ?? null,
      });
      const exactWeightKg = resolveExactGiglWeightKg(weightKg);
      const exactValueNgn = resolveExactGiglItemValueNgn(resolvedMax);

      if (
        !sender?.city.trim() ||
        !sender.state.trim() ||
        exactWeightKg === null ||
        exactValueNgn === null
      ) {
        return undefined;
      }

      if (
        signal?.aborted ||
        activeGiglBenchmarkDiscoveries >=
          MAX_CONCURRENT_GIGL_BENCHMARK_DISCOVERIES
      ) {
        return undefined;
      }
      const benchmarkInput = {
        originAddress: sender.address,
        originCity: sender.city,
        originState: sender.state,
        weightKg: exactWeightKg,
        itemValueNgn: exactValueNgn,
      };
      const unregisterWaiter = registerGiglBenchmarkWaiter(
        buildGiglBenchmarkKey(benchmarkInput),
        signal
      );
      activeGiglBenchmarkDiscoveries += 1;
      let giglRates: Awaited<
        ReturnType<typeof fetchCachedGiglNigeriaBenchmarkRates>
      >;
      try {
        giglRates = await fetchCachedGiglNigeriaBenchmarkRates(benchmarkInput);
      } finally {
        activeGiglBenchmarkDiscoveries -= 1;
        unregisterWaiter();
      }
      if (giglRates.length > 0) {
        return buildOfferShippingDetailsFromRates(giglRates, trustProfile);
      }
    }
  } catch (error) {
    console.warn('Failed to resolve cached product schema shipping rates', {
      merchantId,
      country: normalizedCountry,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return undefined;
}
