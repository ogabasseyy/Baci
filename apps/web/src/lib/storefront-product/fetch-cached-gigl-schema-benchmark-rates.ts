import { cacheLife, cacheTag } from 'next/cache';
import type { ProductSchemaShippingRate } from '@/lib/product-schema-shipping';
import { shippingService } from '@/lib/shipping';
import { isGiglRuntimeConfigured } from '@/lib/shipping/providers/gigl.constants';
import { quoteProviderFailure } from '@/lib/shipping/quote-provider-failure';
import type { ShippingQuote } from '@/lib/shipping/types';

const SCHEMA_SHIPPING_QUOTE_TIMEOUT_MS = 1500;
const MAX_VALUE_TIER_NGN = 5_000_000;
const MAX_SCHEMA_WEIGHT_KG = 30;
const GIGL_OUTAGE_NEGATIVE_CACHE_LIFE = {
  stale: 60,
  revalidate: 60,
  expire: 180,
} as const;

/**
 * Representative GIGL hubs across all six Nigerian geopolitical zones
 * (South-West, North-Central, North-West, South-South, South-East, North-East).
 * Google Merchant Center supports `DefinedRegion.addressRegion` strictly for
 * US, AU, and JP (`https://support.google.com/merchants/answer/6386198`), so
 * we emit a country-level `NG` `OfferShippingDetails` entry ONLY when all six
 * geopolitical zones return an identical `(price, minDays, maxDays)` standard
 * door rate — never pairing one destination's price with another's transit
 * window or misrepresenting variable regional rates as a single nationwide fee.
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
 * Resolves exact catalog parcel weight in kg (up to 30 kg) without rounding up
 * to whole-kg buckets. When a product omits `weight_value` (`null`/`undefined`),
 * checkout quotes GIGL at `1` kg (`hydrateQuoteItemFromCatalog`: `weightKg ?? 1`).
 */
export function resolveExactGiglWeightKg(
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
  return Math.round(weightKg * 1000) / 1000;
}

export function resolveExactGiglItemValueNgn(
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
  return Math.round(price * 100) / 100;
}

function selectStandardDoorQuote(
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
  return pool.reduce((lowest, current) =>
    current.price < lowest.price ? current : lowest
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
  weightKg,
  itemValueNgn,
}: {
  originAddress: string;
  originCity: string;
  originState: string;
  weightKg: number;
  itemValueNgn: number;
}): Promise<ProductSchemaShippingRate[]> {
  'use cache';
  cacheTag('product-schema-shipping', 'gigl-schema-shipping-rates');

  if (!isGiglRuntimeConfigured()) {
    cacheLife('hours');
    return [];
  }

  const buildRequest = (receiverCity: string, receiverState: string) => ({
    sessionId: `schema-shipping-${receiverCity.toLowerCase().replace(/\s+/g, '-')}-${weightKg}kg-${itemValueNgn}`,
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
        name: 'Catalog Item',
        quantity: 1,
        weight: weightKg,
        value: itemValueNgn,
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

    const quote = selectStandardDoorQuote(settled.value);
    if (quote) {
      selectedQuotes.push(quote);
    }
  }

  if (sawProviderFailure) {
    // Short 3-minute negative cache prevents 6 provider calls per PDP view
    // during carrier outages without poisoning the hourly cache lifetime.
    cacheLife(GIGL_OUTAGE_NEGATIVE_CACHE_LIFE);
    console.warn('GIGL schema shipping benchmark quotes unavailable');
    return [];
  }

  cacheLife('hours');

  if (selectedQuotes.length < GIGL_NIGERIA_BENCHMARK_DESTINATIONS.length) {
    return [];
  }

  const [reference, ...rest] = selectedQuotes;
  if (!reference) {
    return [];
  }

  const isUniformAcrossAllZones = rest.every(
    (quote) =>
      quote.price === reference.price &&
      quote.minDays === reference.minDays &&
      quote.maxDays === reference.maxDays
  );
  if (!isUniformAcrossAllZones) {
    return [];
  }

  return [
    {
      addressCountry: 'NG',
      price: reference.price,
      currency: 'NGN',
      ...(typeof reference.minDays === 'number' &&
      typeof reference.maxDays === 'number'
        ? {
            transitDaysMin: reference.minDays,
            transitDaysMax: reference.maxDays,
          }
        : {}),
    },
  ];
}
