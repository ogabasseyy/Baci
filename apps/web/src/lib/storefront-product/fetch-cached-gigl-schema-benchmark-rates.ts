import { cacheLife, cacheTag } from 'next/cache';
import type { ProductSchemaShippingRate } from '@/lib/product-schema-shipping';
import { shippingService } from '@/lib/shipping';
import { isGiglRuntimeConfigured } from '@/lib/shipping/providers/gigl.constants';
import { quoteProviderFailure } from '@/lib/shipping/quote-provider-failure';
import type { ShippingQuote, UnifiedLocation } from '@/lib/shipping/types';

const SCHEMA_SHIPPING_QUOTE_TIMEOUT_MS = 1500;
const STATION_QUOTE_BATCH_SIZE = 6;
const MAX_VALUE_TIER_NGN = 5_000_000;
const MAX_SCHEMA_WEIGHT_KG = 30;
export const GIGL_OUTAGE_NEGATIVE_CACHE_LIFE = {
  stale: 60,
  revalidate: 60,
  expire: 180,
} as const;

export const GIGL_NIGERIA_BENCHMARK_DESTINATIONS = [
  { city: 'Lagos', state: 'Lagos' },
  { city: 'Abuja', state: 'Abuja' },
  { city: 'Kano', state: 'Kano' },
  { city: 'Port Harcourt', state: 'Rivers' },
  { city: 'Enugu', state: 'Enugu' },
  { city: 'Maiduguri', state: 'Borno' },
] as const;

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

function dedupeVerifiedGiglStations(
  locations: readonly UnifiedLocation[]
): { city: string; state: string }[] {
  const seen = new Set<string>();
  const stations: { city: string; state: string }[] = [];
  for (const loc of locations) {
    const city = loc.city?.trim();
    const state = loc.state?.trim();
    if (!city || !state) continue;
    const key =
      loc.stationId !== undefined && loc.stationId !== null
        ? `station:${loc.stationId}`
        : `loc:${state.toLowerCase()}:${city.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    stations.push({ city, state });
  }
  return stations;
}

/**
 * Exhaustively verifies domestic GIGL station tariffs across every station
 * returned by `shippingService.getProviderLocations('GIGL', 'NG')` (since GIGL
 * prices domestic shipments station-to-station). Emits a country-level `NG`
 * `OfferShippingDetails` ONLY when every GIGL station agrees on `(price, minDays,
 * maxDays)`, probing `[first, last]` first so divergent tariffs short-circuit
 * after two quotes. Uses a 3-minute negative cache on provider failures or
 * incomplete quote sets so neither outages nor missing door quotes poison the
 * hourly cache or trigger per-request storms.
 */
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

  let verifiedStations: { city: string; state: string }[];
  try {
    const locations = await withQuoteTimeout(
      shippingService.getProviderLocations('GIGL', 'NG')
    );
    verifiedStations = dedupeVerifiedGiglStations(locations);
  } catch {
    cacheLife(GIGL_OUTAGE_NEGATIVE_CACHE_LIFE);
    console.warn('GIGL schema shipping station directory unavailable');
    return [];
  }

  if (verifiedStations.length === 0) {
    cacheLife(GIGL_OUTAGE_NEGATIVE_CACHE_LIFE);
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

  const orderedStations =
    verifiedStations.length > 2
      ? [
          verifiedStations[0] as { city: string; state: string },
          verifiedStations[verifiedStations.length - 1] as {
            city: string;
            state: string;
          },
          ...verifiedStations.slice(1, -1),
        ]
      : verifiedStations;

  const firstWaveSize = Math.min(2, orderedStations.length);
  const waves: { city: string; state: string }[][] = [
    orderedStations.slice(0, firstWaveSize),
  ];
  for (
    let offset = firstWaveSize;
    offset < orderedStations.length;
    offset += STATION_QUOTE_BATCH_SIZE
  ) {
    waves.push(
      orderedStations.slice(offset, offset + STATION_QUOTE_BATCH_SIZE)
    );
  }

  let reference: ShippingQuote | undefined;

  for (const wave of waves) {
    const results = await Promise.allSettled(
      wave.map((destination) =>
        withQuoteTimeout(
          shippingService.getProviderQuotes(
            'GIGL',
            buildRequest(destination.city, destination.state)
          )
        )
      )
    );

    const waveQuotes: ShippingQuote[] = [];
    for (const settled of results) {
      if (
        settled.status === 'rejected' ||
        quoteProviderFailure.get(settled.value)
      ) {
        cacheLife(GIGL_OUTAGE_NEGATIVE_CACHE_LIFE);
        console.warn('GIGL schema shipping benchmark quotes unavailable');
        return [];
      }
      const quote = selectStandardDoorQuote(settled.value);
      if (!quote) {
        cacheLife(GIGL_OUTAGE_NEGATIVE_CACHE_LIFE);
        return [];
      }
      waveQuotes.push(quote);
    }

    for (const quote of waveQuotes) {
      if (!reference) {
        reference = quote;
        continue;
      }
      if (
        quote.price !== reference.price ||
        quote.minDays !== reference.minDays ||
        quote.maxDays !== reference.maxDays
      ) {
        cacheLife('hours');
        return [];
      }
    }
  }

  cacheLife('hours');
  if (!reference) {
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
