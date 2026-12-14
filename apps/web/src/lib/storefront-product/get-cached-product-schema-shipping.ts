import { normalizeCountryCode } from '@/lib/normalize-country-code';
import {
  buildOfferShippingDetailsFromRates,
  type ProductSchemaShippingDetails,
} from '@/lib/product-schema-shipping';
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
  merchantCity?: string | null;
  merchantState?: string | null;
  productPrice?: number | null;
  weightKg?: number | null;
  trustProfile?: MerchantTrustProfile;
}

/**
 * Resolves concrete `OfferShippingDetails` for product structured data using:
 * 1. Merchant-configured zone rates (resolved with `matchShippingZone`), then
 * 2. Cached daily GIGL API benchmark quotes for calculated NG/NGN shipping when
 *    GIGL is explicitly enabled in the merchant's carrier allowlist.
 *
 * Returns `undefined` for `free` policies (handled synchronously by
 * `buildOfferShippingDetails`) or whenever no verified rate is available.
 */
export async function getCachedProductSchemaShipping({
  merchantId,
  country,
  currency,
  merchantCity,
  merchantState,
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
      const giglRates = await fetchCachedGiglNigeriaBenchmarkRates({
        originCity: merchantCity?.trim() || 'Lagos',
        originState: merchantState?.trim() || 'Lagos',
        weightBucketKg: bucketWeightKg(weightKg),
        valueBucketNgn: bucketItemValueNgn(productPrice),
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
