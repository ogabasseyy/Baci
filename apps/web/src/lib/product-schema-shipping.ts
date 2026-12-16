import type { OfferShippingDetails } from 'schema-dts';
import { normalizeCountryCode } from './normalize-country-code';
import type { MerchantTrustProfile } from './storefront-trust/merchant-trust-profile-types';

export type ProductSchemaShippingDetails =
  | OfferShippingDetails
  | OfferShippingDetails[];

/**
 * Google Search / Merchant Center supports `DefinedRegion.addressRegion`
 * (ISO 3166-2 subdivision suffix) in `OfferShippingDetails` strictly for
 * US, AU, and JP (`https://support.google.com/merchants/answer/6386198`).
 * Other countries must emit country-level `DefinedRegion` destinations only.
 */
const GOOGLE_REGIONAL_SHIPPING_COUNTRIES = new Set(['US', 'AU', 'JP']);

export function supportsGoogleRegionalShippingSchema(
  countryCode: string
): boolean {
  return GOOGLE_REGIONAL_SHIPPING_COUNTRIES.has(
    countryCode.trim().toUpperCase()
  );
}

export type ProductSchemaShippingRateType = 'exact' | 'upper_bound';

export interface ProductSchemaShippingRate {
  addressCountry: string;
  addressRegion?: string;
  price: number;
  /**
   * `'exact'` (default) emits `MonetaryAmount.value` for uniform rates.
   * `'upper_bound'` emits `MonetaryAmount.maxValue` (without `value`, per
   * Google Merchant Listing structured data rules) when a rate represents a
   * verified national or multi-variant ceiling.
   */
  rateType?: ProductSchemaShippingRateType;
  currency: string;
  handlingDaysMin?: number;
  handlingDaysMax?: number;
  transitDaysMin?: number;
  transitDaysMax?: number;
}

function isValidShippingDayRange(
  min: number | undefined,
  max: number | undefined
): min is number {
  return (
    min !== undefined &&
    max !== undefined &&
    Number.isInteger(min) &&
    Number.isInteger(max) &&
    min >= 0 &&
    min <= max
  );
}

export function buildOfferShippingDetails(
  country: string,
  currency: string,
  trustProfile?: MerchantTrustProfile
): OfferShippingDetails | undefined {
  const normalizedCountry = normalizeCountryCode(country);
  const normalizedCurrency = currency.trim().toUpperCase();
  if (!normalizedCountry || !/^[A-Z]{3}$/.test(normalizedCurrency)) {
    return undefined;
  }

  // Google Merchant Listing structured data requires `shippingRate` whenever
  // `OfferShippingDetails` is emitted; omit shippingDetails for calculated or
  // flat_rate policies until a concrete monetary rate can be expressed.
  const shippingPolicy = trustProfile?.shippingPolicy;
  if (
    shippingPolicy?.shippingFeeType !== 'free' ||
    !shippingPolicy.regions.some(
      (region) => normalizeCountryCode(region) === normalizedCountry
    )
  ) {
    return undefined;
  }

  const handlingMin = shippingPolicy.handlingDaysMin;
  const handlingMax = shippingPolicy.handlingDaysMax;
  const transitMin = shippingPolicy.transitDaysMin;
  const transitMax = shippingPolicy.transitDaysMax;

  if (
    handlingMax === undefined ||
    transitMax === undefined ||
    !isValidShippingDayRange(handlingMin, handlingMax) ||
    !isValidShippingDayRange(transitMin, transitMax)
  ) {
    return undefined;
  }

  return {
    '@type': 'OfferShippingDetails',
    shippingRate: {
      '@type': 'MonetaryAmount',
      value: 0,
      currency: normalizedCurrency,
    },
    shippingDestination: {
      '@type': 'DefinedRegion',
      addressCountry: normalizedCountry,
    },
    deliveryTime: {
      '@type': 'ShippingDeliveryTime',
      handlingTime: {
        '@type': 'QuantitativeValue',
        minValue: handlingMin,
        maxValue: handlingMax,
        unitCode: 'DAY',
      },
      transitTime: {
        '@type': 'QuantitativeValue',
        minValue: transitMin,
        maxValue: transitMax,
        unitCode: 'DAY',
      },
    },
  };
}

/**
 * Builds valid Schema.org `OfferShippingDetails` from concrete shipping rates
 * (merchant-configured zone rates or cached carrier API quotes).
 * Never fabricates a rate: entries missing a valid monetary amount, ISO country,
 * ISO currency, or integer delivery day window are dropped.
 */
export function buildOfferShippingDetailsFromRates(
  rates: readonly ProductSchemaShippingRate[],
  trustProfile?: MerchantTrustProfile
): ProductSchemaShippingDetails | undefined {
  const shippingPolicy = trustProfile?.shippingPolicy;
  const details: OfferShippingDetails[] = [];
  const seenDetailKeys = new Set<string>();

  for (const rate of rates) {
    const normalizedCountry = normalizeCountryCode(rate.addressCountry);
    const normalizedCurrency = rate.currency.trim().toUpperCase();
    if (
      !normalizedCountry ||
      !/^[A-Z]{3}$/.test(normalizedCurrency) ||
      !Number.isFinite(rate.price) ||
      rate.price < 0
    ) {
      continue;
    }

    const handlingMin = rate.handlingDaysMin ?? shippingPolicy?.handlingDaysMin;
    const handlingMax = rate.handlingDaysMax ?? shippingPolicy?.handlingDaysMax;
    const transitMin = rate.transitDaysMin ?? shippingPolicy?.transitDaysMin;
    const transitMax = rate.transitDaysMax ?? shippingPolicy?.transitDaysMax;

    const hasDeliveryTime =
      isValidShippingDayRange(handlingMin, handlingMax) &&
      isValidShippingDayRange(transitMin, transitMax);
    if (!hasDeliveryTime) {
      continue;
    }

    const normalizedRegion = rate.addressRegion?.trim().toUpperCase();
    if (
      normalizedRegion &&
      !supportsGoogleRegionalShippingSchema(normalizedCountry)
    ) {
      continue;
    }
    const roundedPrice = Math.round(rate.price * 100) / 100;
    const normalizedPrice = Object.is(roundedPrice, -0) ? 0 : roundedPrice;
    const isUpperBoundRate =
      rate.rateType === 'upper_bound' && normalizedPrice > 0;
    const dedupeKey = `${normalizedCountry}|${normalizedRegion ?? ''}|${isUpperBoundRate ? 'max' : 'val'}:${normalizedPrice}|${normalizedCurrency}|${handlingMin}-${handlingMax}|${transitMin}-${transitMax}`;
    if (seenDetailKeys.has(dedupeKey)) {
      continue;
    }
    seenDetailKeys.add(dedupeKey);

    details.push({
      '@type': 'OfferShippingDetails',
      shippingRate: isUpperBoundRate
        ? {
            '@type': 'MonetaryAmount',
            maxValue: normalizedPrice,
            currency: normalizedCurrency,
          }
        : {
            '@type': 'MonetaryAmount',
            value: normalizedPrice,
            currency: normalizedCurrency,
          },
      shippingDestination: {
        '@type': 'DefinedRegion',
        addressCountry: normalizedCountry,
        ...(normalizedRegion ? { addressRegion: normalizedRegion } : {}),
      },
      deliveryTime: {
        '@type': 'ShippingDeliveryTime',
        handlingTime: {
          '@type': 'QuantitativeValue',
          minValue: handlingMin,
          maxValue: handlingMax,
          unitCode: 'DAY',
        },
        transitTime: {
          '@type': 'QuantitativeValue',
          minValue: transitMin,
          maxValue: transitMax,
          unitCode: 'DAY',
        },
      },
    });
  }

  if (details.length === 0) {
    return undefined;
  }

  return details.length === 1 ? details[0] : details;
}
