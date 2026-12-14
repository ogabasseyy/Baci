import { cacheLife, cacheTag } from 'next/cache';
import type { ProductSchemaShippingRate } from '@/lib/product-schema-shipping';
import { shippingService } from '@/lib/shipping';
import { isGiglRuntimeConfigured } from '@/lib/shipping/providers/gigl.constants';
import { quoteProviderFailure } from '@/lib/shipping/quote-provider-failure';
import type { ShippingQuote } from '@/lib/shipping/types';

const SCHEMA_SHIPPING_QUOTE_TIMEOUT_MS = 1500;
const VALUE_TIER_STEP_NGN = 100_000;
const MAX_VALUE_TIER_NGN = 5_000_000;
const MAX_SCHEMA_WEIGHT_KG = 30;

/**
 * Representative GIGL hubs across all six Nigerian geopolitical zones
 * (South-West, North-Central, North-West, South-South, South-East, North-East).
 * Google Merchant Center supports `DefinedRegion.addressRegion` strictly for
 * US, AU, and JP (`https://support.google.com/merchants/answer/6386198`), so
 * Nigerian carrier quotes cannot emit per-state `addressRegion` entries without
 * creating conflicting country-level NG destinations. Instead, we require a
 * valid standard door quote from all six geopolitical zones and collapse them
 * into a single conservative country-level `NG` upper-bound rate (`max` price,
 * `min..max` transit days) per Google Merchant Center's variable-shipping rule.
 */
export const GIGL_NIGERIA_BENCHMARK_DESTINATIONS = [
  { city: 'Lagos', state: 'Lagos' },
  { city: 'Abuja', state: 'Abuja' },
  { city: 'Kano', state: 'Kano' },
  { city: 'Port Harcourt', state: 'Rivers' },
  { city: 'Enugu', state: 'Enugu' },
  { city: 'Maiduguri', state: 'Borno' },
] as const;

/**
 * Buckets catalog parcel weight in whole kg (up to 30 kg).
 * When a product omits `weight_value` (`null`/`undefined`), checkout itself
 * quotes GIGL at `1` kg (`hydrateQuoteItemFromCatalog`: `weight: weightKg ?? 1`
 * and `toClientQuoteItemPayload`: `weight: 1`), so defaulting missing weights
 * to `1` kg preserves exact checkout parity rather than fabricating a mismatch.
 */
export function bucketWeightKg(
  weightKg: number | null | undefined
): number | null {
  if (weightKg === null || weightKg === undefined) {
    return 1;
  }
  if (
    typeof weightKg !== 'number' ||
    !Number.isFinite(weightKg) ||
    weightKg <= 0 ||
    weightKg > MAX_SCHEMA_WEIGHT_KG
  ) {
    return null;
  }
  return Math.max(1, Math.ceil(weightKg));
}

export function bucketItemValueNgn(
  price: number | null | undefined
): number | null {
  if (
    typeof price !== 'number' ||
    !Number.isFinite(price) ||
    price <= 0 ||
    price > MAX_VALUE_TIER_NGN
  ) {
    return null;
  }
  return Math.ceil(price / VALUE_TIER_STEP_NGN) * VALUE_TIER_STEP_NGN;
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

  const standardQuotes = doorQuotes.filter(
    (quote) => !/gofaster|express/i.test(quote.serviceTier)
  );
  const pool = standardQuotes.length > 0 ? standardQuotes : doorQuotes;
  return pool.reduce((highest, current) =>
    current.price > highest.price ? current : highest
  );
}

function withQuoteTimeout<T>(promise: Promise<T>): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(
      () => reject(new Error('GIGL schema shipping quote timeout')),
      SCHEMA_SHIPPING_QUOTE_TIMEOUT_MS
    );
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  });
}

export async function fetchCachedGiglNigeriaBenchmarkRates({
  originAddress,
  originCity,
  originState,
  weightBucketKg,
  valueBucketNgn,
}: {
  originAddress: string;
  originCity: string;
  originState: string;
  weightBucketKg: number;
  valueBucketNgn: number;
}): Promise<ProductSchemaShippingRate[]> {
  'use cache';
  cacheLife('hours');
  cacheTag('product-schema-shipping', 'gigl-schema-shipping-rates');

  if (!isGiglRuntimeConfigured()) {
    return [];
  }

  const buildRequest = (receiverCity: string, receiverState: string) => ({
    sessionId: `schema-shipping-${receiverCity.toLowerCase().replace(/\s+/g, '-')}-${weightBucketKg}kg-${valueBucketNgn}`,
    shipmentType: 'domestic' as const,
    deliveryPreference: 'door' as const,
    sender: {
      name: 'Storefront',
      phone: '08000000000',
      address: originAddress || `${originCity}, ${originState}`,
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

  const results = await Promise.allSettled(
    GIGL_NIGERIA_BENCHMARK_DESTINATIONS.map((destination) =>
      withQuoteTimeout(
        shippingService.getProviderQuotes(
          'GIGL',
          buildRequest(destination.city, destination.state)
        )
      )
    )
  );

  const selectedQuotes: ShippingQuote[] = [];
  let sawProviderFailure = false;

  for (const settled of results) {
    if (settled.status === 'rejected') {
      sawProviderFailure = true;
      continue;
    }
    if (quoteProviderFailure.get(settled.value)) {
      sawProviderFailure = true;
      continue;
    }

    const quote = selectConservativeDoorQuote(settled.value);
    if (quote) {
      selectedQuotes.push(quote);
    }
  }

  if (sawProviderFailure) {
    throw new Error('GIGL schema shipping benchmark quotes unavailable');
  }

  if (selectedQuotes.length < GIGL_NIGERIA_BENCHMARK_DESTINATIONS.length) {
    return [];
  }

  const minDaysValues = selectedQuotes
    .map((quote) => quote.minDays)
    .filter((value): value is number => typeof value === 'number');
  const maxDaysValues = selectedQuotes
    .map((quote) => quote.maxDays)
    .filter((value): value is number => typeof value === 'number');
  const hasCompleteTransitWindow =
    minDaysValues.length === selectedQuotes.length &&
    maxDaysValues.length === selectedQuotes.length;

  return [
    {
      addressCountry: 'NG',
      price: Math.max(...selectedQuotes.map((quote) => quote.price)),
      currency: 'NGN',
      ...(hasCompleteTransitWindow
        ? {
            transitDaysMin: Math.min(...minDaysValues),
            transitDaysMax: Math.max(...maxDaysValues),
          }
        : {}),
    },
  ];
}
