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
  isGiglTimeoutOrAbortError,
} from './gigl-schema-quote-scheduler';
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
  minWeightKg?: number | null;
  maxWeightKg?: number | null;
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
 *    product's exact price and weight across all 37 Nigerian subdivisions and
 *    6 remote non-station GPS probes.
 *
 * Chains the GIGL discovery directly off the detached merchant-zone promise
 * and registers the combined pipeline with `after()` synchronously before
 * applying the caller's 150ms render deadline, so a single cold request warms
 * both layers even when the zone lookup itself outlives 150ms.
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
  minWeightKg,
  maxWeightKg,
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
    const detachedZonePromise = merchantZoneSchemaWarming.startDetached(
      zoneKey,
      () =>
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

    const detachedPipelinePromise = detachedZonePromise.then(
      async ({
        rates: merchantRates,
        enabledProviderCodes,
        hasConfiguredMerchantRates,
      }) => {
        const merchantDetails =
          merchantRates.length > 0
            ? buildOfferShippingDetailsFromRates(merchantRates, trustProfile)
            : undefined;
        if (merchantDetails || hasConfiguredMerchantRates) {
          return merchantDetails;
        }

        // `enabledProviderCodes` is backed strictly by the merchant's explicit
        // `merchant_feature_settings.shipping_providers` opt-in in
        // `get_storefront_shipping_rates` (`[]` when unconfigured — never a
        // platform default). Only coarse `(originCity, originState)` is passed
        // to GIGL benchmark discovery; street addresses, merchant business
        // names, and merchant phones are never sent to GIGL on public crawls.
        const isGiglEnabledForMerchant =
          Array.isArray(enabledProviderCodes) &&
          enabledProviderCodes.includes('GIGL');

        if (
          !isGiglEnabledForMerchant ||
          shippingPolicy.shippingFeeType !== 'calculated' ||
          normalizedCountry !== 'NG' ||
          normalizedCurrency !== 'NGN'
        ) {
          return undefined;
        }

        const resolvedMin = minProductPrice ?? productPrice;
        const resolvedMax = maxProductPrice ?? productPrice;
        if (resolvedMin !== resolvedMax) {
          return undefined;
        }
        const resolvedMinWeight = minWeightKg ?? weightKg;
        const resolvedMaxWeight = maxWeightKg ?? weightKg;
        if (resolvedMinWeight !== resolvedMaxWeight) {
          return undefined;
        }

        const sender = buildMerchantSenderInfo({
          businessAddress: merchantBusinessAddress ?? null,
          businessName: merchantBusinessName ?? null,
          phone: merchantPhone ?? null,
          registeredAddress:
            merchantRegisteredAddress ??
            trustProfile?.registeredAddress ??
            null,
          stateCode: merchantStateCode ?? null,
        });
        const exactWeightKg = resolveExactGiglWeightKg(resolvedMaxWeight);
        const exactValueNgn = resolveExactGiglItemValueNgn(resolvedMax);

        if (
          !sender?.city.trim() ||
          !sender.state.trim() ||
          exactWeightKg === null ||
          exactValueNgn === null
        ) {
          return undefined;
        }

        const benchmarkInput = {
          merchantId,
          originCity: sender.city.trim(),
          originState: sender.state.trim(),
          weightKg: exactWeightKg,
          itemValueNgn: exactValueNgn,
        };
        const giglRates = await runGiglBenchmarkDiscovery(
          `${merchantId}|${buildGiglBenchmarkKey(benchmarkInput)}`,
          undefined,
          () => fetchCachedGiglNigeriaBenchmarkRates(benchmarkInput),
          {
            merchantId,
            fallbackWhenBudgetExhausted: [],
            registerAfter: false,
          }
        );
        return giglRates.length > 0
          ? buildOfferShippingDetailsFromRates(giglRates, trustProfile)
          : undefined;
      }
    );
    void detachedPipelinePromise.catch(() => undefined);
    merchantZoneSchemaWarming.registerDetachedZoneWarming(
      detachedPipelinePromise
    );

    return await merchantZoneSchemaWarming.awaitCallerBudget(
      detachedPipelinePromise,
      signal
    );
  } catch (error) {
    if (
      !merchantZoneSchemaWarming.isCallerBudgetError(error) &&
      !isGiglTimeoutOrAbortError(error)
    ) {
      console.warn('Failed to resolve cached product schema shipping rates', {
        merchantId,
        country: normalizedCountry,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return undefined;
}
