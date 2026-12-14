import { normalizeCountryCode } from '@/lib/normalize-country-code';
import {
  buildOfferShippingDetailsFromRates,
  type ProductSchemaShippingDetails,
} from '@/lib/product-schema-shipping';
import { buildMerchantSenderInfo } from '@/lib/shipping/merchant-sender-location';
import type { MerchantTrustProfile } from '@/lib/storefront-trust/merchant-trust-profile-types';
import {
  bucketItemValueNgn,
  bucketWeightKg,
  fetchCachedGiglNigeriaBenchmarkRates,
} from './fetch-cached-gigl-schema-benchmark-rates';
import { fetchCachedMerchantZoneSchemaRates } from './fetch-cached-merchant-zone-schema-rates';

export interface ResolveProductSchemaShippingInput {
  merchantId: string;
  country: string;
  currency: string;
  merchantBusinessAddress?: string | null;
  merchantBusinessName?: string | null;
  merchantPhone?: string | null;
  merchantStateCode?: string | null;
  productPrice?: number | null;
  weightKg?: number | null;
  trustProfile?: MerchantTrustProfile;
}

/**
 * Resolves concrete `OfferShippingDetails` for product structured data using:
 * 1. Merchant-configured zone rates (resolved with `matchShippingZone` and
 *    `computeMerchantRates` for subtotal tiers and `freeOverAmount`), then
 * 2. Cached daily GIGL API benchmark quotes scoped to explicit Nigerian
 *    subdivisions when GIGL is enabled in the merchant's carrier allowlist and
 *    the merchant's checkout shipping origin can be resolved from
 *    `business_address` via `buildMerchantSenderInfo`.
 *
 * Returns `undefined` for `free` policies (handled synchronously by
 * `buildOfferShippingDetails`) or whenever no verified rate is available.
 */
export async function getCachedProductSchemaShipping({
  merchantId,
  country,
  currency,
  merchantBusinessAddress,
  merchantBusinessName,
  merchantPhone,
  merchantStateCode,
  productPrice,
  weightKg,
  trustProfile,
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

  try {
    const { rates: merchantRates, enabledProviderCodes } =
      await fetchCachedMerchantZoneSchemaRates({
        merchantId,
        country: normalizedCountry,
        currency: normalizedCurrency,
        subtotal: productPrice,
      });
    if (merchantRates.length > 0) {
      return buildOfferShippingDetailsFromRates(merchantRates, trustProfile);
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
      const sender = buildMerchantSenderInfo({
        businessAddress: merchantBusinessAddress ?? null,
        businessName: merchantBusinessName ?? null,
        phone: merchantPhone ?? null,
        registeredAddress: null,
        stateCode: merchantStateCode ?? null,
      });
      const weightBucketKg = bucketWeightKg(weightKg);
      const valueBucketNgn = bucketItemValueNgn(productPrice);

      if (
        !sender?.city.trim() ||
        !sender.state.trim() ||
        weightBucketKg === null ||
        valueBucketNgn === null
      ) {
        return undefined;
      }

      const giglRates = await fetchCachedGiglNigeriaBenchmarkRates({
        originAddress: sender.address,
        originCity: sender.city,
        originState: sender.state,
        weightBucketKg,
        valueBucketNgn,
      });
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
