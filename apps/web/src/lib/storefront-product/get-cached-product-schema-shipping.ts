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
import { buildGiglBenchmarkKey } from './gigl-schema-quote-scheduler';
import { runGiglBenchmarkDiscovery } from './run-gigl-benchmark-discovery';
import { merchantZoneSchemaWarming } from './run-merchant-zone-schema-lookup';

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
  precheckedZoneRatesPromise?: Promise<
    Awaited<ReturnType<typeof fetchCachedMerchantZoneSchemaRates>>
  >;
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
  precheckedZoneRatesPromise,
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
    const zoneKey = [
      merchantId,
      normalizedCountry,
      normalizedCurrency,
      productPrice ?? '',
      minProductPrice ?? '',
      maxProductPrice ?? '',
    ].join('|');
    const {
      rates: merchantRates,
      enabledProviderCodes,
      hasConfiguredMerchantRates,
    } = await merchantZoneSchemaWarming.run(zoneKey, signal, () =>
      precheckedZoneRatesPromise
        ? precheckedZoneRatesPromise
        : fetchCachedMerchantZoneSchemaRates({
            merchantId,
            country: normalizedCountry,
            currency: normalizedCurrency,
            subtotal: productPrice,
            minSubtotal: minProductPrice,
            maxSubtotal: maxProductPrice,
          })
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

      if (signal?.aborted) {
        return undefined;
      }
      const benchmarkInput = {
        originAddress: sender.address,
        originCity: sender.city,
        originState: sender.state,
        weightKg: exactWeightKg,
        itemValueNgn: exactValueNgn,
      };
      const giglRates = await runGiglBenchmarkDiscovery(
        buildGiglBenchmarkKey(benchmarkInput),
        signal,
        () => fetchCachedGiglNigeriaBenchmarkRates(benchmarkInput),
        {
          merchantId,
          fallbackWhenBudgetExhausted: [],
        }
      );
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
