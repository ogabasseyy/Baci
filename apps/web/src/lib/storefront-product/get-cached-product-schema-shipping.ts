import { cacheLife, cacheTag } from 'next/cache';
import { normalizeCountryCode } from '@/lib/normalize-country-code';
import {
  buildOfferShippingDetailsFromRates,
  type ProductSchemaShippingDetails,
  type ProductSchemaShippingRate,
} from '@/lib/product-schema-shipping';
import { getPublicSupabaseClient } from '@/lib/public-supabase-client';
import { shippingService } from '@/lib/shipping';
import { getMerchantShippingRates } from '@/lib/shipping/merchant-rates/get-merchant-shipping-rates';
import { isGiglRuntimeConfigured } from '@/lib/shipping/providers/gigl.constants';
import type { ShippingQuote } from '@/lib/shipping/types';
import type { MerchantTrustProfile } from '@/lib/storefront-trust/merchant-trust-profile-types';

const SCHEMA_SHIPPING_QUOTE_TIMEOUT_MS = 3500;
const VALUE_TIER_STEP_NGN = 100_000;
const MIN_VALUE_TIER_NGN = 50_000;
const MAX_VALUE_TIER_NGN = 5_000_000;
const MAX_SCHEMA_WEIGHT_KG = 30;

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

function bucketWeightKg(weightKg: number | null | undefined): number {
  if (
    typeof weightKg !== 'number' ||
    !Number.isFinite(weightKg) ||
    weightKg <= 0
  ) {
    return 1;
  }
  return Math.min(MAX_SCHEMA_WEIGHT_KG, Math.max(1, Math.ceil(weightKg)));
}

function bucketItemValueNgn(price: number | null | undefined): number {
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
    return MIN_VALUE_TIER_NGN;
  }
  const ceiled = Math.ceil(price / VALUE_TIER_STEP_NGN) * VALUE_TIER_STEP_NGN;
  return Math.min(MAX_VALUE_TIER_NGN, Math.max(MIN_VALUE_TIER_NGN, ceiled));
}

function selectConservativeDoorQuote(
  quotes: readonly ShippingQuote[]
): ShippingQuote | undefined {
  const doorQuotes = quotes.filter(
    (quote) =>
      !quote.isStationPickup &&
      Number.isFinite(quote.price) &&
      quote.price > 0 &&
      quote.currency.toUpperCase() === 'NGN'
  );
  if (doorQuotes.length === 0) {
    return undefined;
  }

  // Prefer standard door delivery so we do not inflate with express surcharges,
  // but pick the highest standard rate so Google Merchant Listings never sees a
  // schema rate lower than checkout.
  const standardQuotes = doorQuotes.filter(
    (quote) => !/gofaster|express/i.test(quote.serviceTier)
  );
  const pool = standardQuotes.length > 0 ? standardQuotes : doorQuotes;
  return pool.reduce((highest, current) =>
    current.price > highest.price ? current : highest
  );
}

async function fetchCachedMerchantZoneSchemaRates({
  merchantId,
  country,
  currency,
}: {
  merchantId: string;
  country: string;
  currency: string;
}): Promise<ProductSchemaShippingRate[]> {
  'use cache';
  cacheLife('hours');
  cacheTag('product-schema-shipping', `merchant-shipping-rates-${merchantId}`);

  const payload = await getMerchantShippingRates(
    getPublicSupabaseClient(),
    merchantId
  );
  if (!payload.rates.length || !payload.zones.length) {
    return [];
  }

  const activeZoneIds = new Set(
    payload.zones.filter((zone) => zone.active).map((zone) => zone.id)
  );
  const locationsByZone = new Map<
    string,
    Array<{ countryCode: string; subdivisionCode: string | null }>
  >();
  for (const loc of payload.locations) {
    if (loc.countryCode.toUpperCase() !== country) {
      continue;
    }
    const list = locationsByZone.get(loc.zoneId) ?? [];
    list.push({
      countryCode: loc.countryCode.toUpperCase(),
      subdivisionCode: loc.subdivisionCode,
    });
    locationsByZone.set(loc.zoneId, list);
  }

  const resolved: ProductSchemaShippingRate[] = [];
  const seenRegions = new Set<string>();

  for (const rate of payload.rates) {
    if (
      !rate.active ||
      rate.kind !== 'ship' ||
      rate.conditionType !== 'always' ||
      rate.currency.toUpperCase() !== currency ||
      !activeZoneIds.has(rate.zoneId)
    ) {
      continue;
    }

    const zoneLocations = locationsByZone.get(rate.zoneId);
    if (!zoneLocations || zoneLocations.length === 0) {
      continue;
    }

    for (const loc of zoneLocations) {
      const regionSuffix = loc.subdivisionCode
        ?.toUpperCase()
        .replace(new RegExp(`^${country}-`), '');
      const key = `${country}:${regionSuffix ?? '*'}`;
      if (seenRegions.has(key)) {
        continue;
      }
      seenRegions.add(key);

      resolved.push({
        addressCountry: country,
        ...(regionSuffix ? { addressRegion: regionSuffix } : {}),
        price: rate.baseAmount,
        currency,
        ...(rate.deliveryMinDays !== null && rate.deliveryMaxDays !== null
          ? {
              transitDaysMin: rate.deliveryMinDays,
              transitDaysMax: rate.deliveryMaxDays,
            }
          : {}),
      });
    }
  }

  return resolved;
}

async function fetchCachedGiglNigeriaBenchmarkRates({
  originCity,
  originState,
  weightBucketKg,
  valueBucketNgn,
}: {
  originCity: string;
  originState: string;
  weightBucketKg: number;
  valueBucketNgn: number;
}): Promise<ProductSchemaShippingRate[]> {
  'use cache';
  cacheLife('days');
  cacheTag('product-schema-shipping', 'gigl-schema-shipping-rates');

  if (!isGiglRuntimeConfigured()) {
    return [];
  }

  const buildRequest = (receiverCity: string, receiverState: string) => ({
    sessionId: `schema-shipping-${receiverCity.toLowerCase()}-${weightBucketKg}kg-${valueBucketNgn}`,
    shipmentType: 'domestic' as const,
    deliveryPreference: 'door' as const,
    sender: {
      name: 'Storefront',
      phone: '08000000000',
      address: `${originCity}, ${originState}`,
      city: originCity,
      state: originState,
      country: 'Nigeria',
      countryCode: 'NG',
    },
    receiver: {
      name: 'Customer',
      phone: '08000000000',
      address: `${receiverCity}, ${receiverState}`,
      city: receiverCity,
      state: receiverState,
      country: 'Nigeria',
      countryCode: 'NG',
    },
    items: [
      {
        name: 'Standard Electronics Parcel',
        quantity: 1,
        weight: weightBucketKg,
        value: valueBucketNgn,
      },
    ],
  });

  const withTimeout = <T>(promise: Promise<T>): Promise<T> =>
    Promise.race([
      promise,
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error('GIGL schema shipping quote timeout')),
          SCHEMA_SHIPPING_QUOTE_TIMEOUT_MS
        )
      ),
    ]);

  const [lagosResult, interstateResult] = await Promise.allSettled([
    withTimeout(
      shippingService.getProviderQuotes('GIGL', buildRequest('Lagos', 'Lagos'))
    ),
    withTimeout(
      shippingService.getProviderQuotes('GIGL', buildRequest('Kano', 'Kano'))
    ),
  ]);

  const rates: ProductSchemaShippingRate[] = [];

  if (lagosResult.status === 'fulfilled') {
    const lagosQuote = selectConservativeDoorQuote(lagosResult.value);
    if (lagosQuote) {
      rates.push({
        addressCountry: 'NG',
        addressRegion: 'LA',
        price: lagosQuote.price,
        currency: 'NGN',
        transitDaysMin: lagosQuote.minDays,
        transitDaysMax: lagosQuote.maxDays,
      });
    }
  }

  if (interstateResult.status === 'fulfilled') {
    const nationwideQuote = selectConservativeDoorQuote(interstateResult.value);
    if (nationwideQuote) {
      rates.push({
        addressCountry: 'NG',
        price: nationwideQuote.price,
        currency: 'NGN',
        transitDaysMin: nationwideQuote.minDays,
        transitDaysMax: nationwideQuote.maxDays,
      });
    }
  }

  return rates;
}

/**
 * Resolves concrete `OfferShippingDetails` for product structured data using:
 * 1. Merchant-configured zone rates (zero external network calls), then
 * 2. Cached daily GIGL API benchmark quotes for calculated NG/NGN shipping.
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
    const merchantRates = await fetchCachedMerchantZoneSchemaRates({
      merchantId,
      country: normalizedCountry,
      currency: normalizedCurrency,
    });
    if (merchantRates.length > 0) {
      return buildOfferShippingDetailsFromRates(merchantRates, trustProfile);
    }

    if (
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
