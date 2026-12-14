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
  minProductPrice?: number | null;
  maxProductPrice?: number | null;
  weightKg?: number | null;
  trustProfile?: MerchantTrustProfile;
}

/**
 * Resolves concrete `OfferShippingDetails` for product structured data using:
 * 1. Merchant-configured zone rates (resolved with `matchShippingZone` and
 *    `computeMerchantRates` across the product's purchasable offer subtotal
 *    interval, emitting `addressRegion` only for Google-supported regional
 *    countries US/AU/JP and collapsing nationwide + subdivision overrides into
 *    a conservative country-level upper-bound rate elsewhere), falling through
 *    if no valid delivery-window details build, then
 * 2. Cached hourly GIGL API benchmark quotes across all six Nigerian
 *    geopolitical zones collapsed into a single conservative country-level `NG`
 *    upper-bound rate when GIGL is enabled in the merchant's carrier allowlist
 *    and checkout shipping origin resolves via `buildMerchantSenderInfo`.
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
  minProductPrice,
  maxProductPrice,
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
        minSubtotal: minProductPrice,
        maxSubtotal: maxProductPrice,
      });
    const merchantDetails =
      merchantRates.length > 0
        ? buildOfferShippingDetailsFromRates(merchantRates, trustProfile)
        : undefined;
    if (merchantDetails) {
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
      const sender = buildMerchantSenderInfo({
        businessAddress: merchantBusinessAddress ?? null,
        businessName: merchantBusinessName ?? null,
        phone: merchantPhone ?? null,
        registeredAddress: null,
        stateCode: merchantStateCode ?? null,
      });
      const weightBucketKg = bucketWeightKg(weightKg);
      const valueBucketNgn = bucketItemValueNgn(
        maxProductPrice ?? productPrice
      );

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
