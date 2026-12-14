import { cacheLife, cacheTag } from 'next/cache';
import type { ProductSchemaShippingRate } from '@/lib/product-schema-shipping';
import { getMerchantShippingRatesCacheTag } from '@/lib/revalidate-merchant-shipping-rates';
import { shippingService } from '@/lib/shipping';
import { isGiglRuntimeConfigured } from '@/lib/shipping/providers/gigl.constants';
import { quoteProviderFailure } from '@/lib/shipping/quote-provider-failure';
import type { ShippingQuote } from '@/lib/shipping/types';
import { giglMerchantProbeBudget } from './gigl-merchant-probe-budget';
import {
  isGiglTimeoutOrAbortError,
  MAX_CONCURRENT_SCHEMA_GIGL_QUOTES,
  withGiglWaveTimeout,
  withGlobalSchemaQuoteSlot,
} from './gigl-schema-quote-scheduler';
import {
  dedupeVerifiedGiglStations,
  GIGL_NIGERIA_BENCHMARK_DESTINATIONS,
  type GiglProbeDestination,
  MAX_VERIFIED_GIGL_STATIONS,
  selectBoundedGiglProbeStations,
} from './select-bounded-gigl-probe-stations';

export {
  GIGL_NIGERIA_BENCHMARK_DESTINATIONS,
  MAX_CONCURRENT_SCHEMA_GIGL_QUOTES,
  MAX_VERIFIED_GIGL_STATIONS,
};

const GIGL_LOCATIONS_TIMEOUT_MS = 2_000;
const GIGL_PER_WAVE_QUOTE_TIMEOUT_MS = 2_500;
export const GIGL_BENCHMARK_TOTAL_TIMEOUT_MS = 15_000;
export const GIGL_INITIAL_HUB_CONCURRENCY = 6;
export const GIGL_REMAINING_WAVE_CONCURRENCY = 16;
const MAX_VALUE_TIER_NGN = 5_000_000;
const MAX_SCHEMA_WEIGHT_KG = 30;
export const GIGL_SCHEMA_BENCHMARK_CACHE_TAG = 'gigl-schema-shipping-rates';
export const GIGL_OUTAGE_NEGATIVE_CACHE_LIFE = {
  stale: 60,
  revalidate: 60,
  expire: 180,
} as const;
export const GIGL_VERIFIED_TARIFF_CACHE_LIFE = {
  stale: 300,
  revalidate: 900,
  expire: 1800,
} as const;

export function resolveExactGiglWeightKg(
  weightKg: number | null | undefined
): number | null {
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
  if (doorQuotes.length === 0) return undefined;
  const standardQuotes = doorQuotes.filter(
    (quote) => !/gofaster|express/i.test(quote.serviceTier)
  );
  if (standardQuotes.length === 0) return undefined;
  return standardQuotes.reduce((lowest, current) =>
    current.price < lowest.price ? current : lowest
  );
}

/**
 * Verifies uniform national GIGL door tariffs before emitting country-level
 * `NG` `OfferShippingDetails` (Google Merchant Center permits
 * `DefinedRegion.addressRegion` only for US/AU/JP, never NG). Requires all 37
 * Nigerian subdivisions (`getSubdivisions('NG')`) to have verified stations,
 * EVERY verified station (`100%` up to `MAX_VERIFIED_GIGL_STATIONS = 120`;
 * failing closed above that cap) to return the identical standard door rate,
 * and 6 remote non-station LGA GPS coordinate probes across all 6 geopolitical
 * zones to return that identical door rate. Sends only coarse `(originCity,
 * originState)` — never merchant street address, business name, or phone —
 * because GIGL `/price/v3` resolves `SenderStationId` strictly from city/state.
 * Timeouts/aborts rethrow without `cacheLife(GIGL_OUTAGE_NEGATIVE_CACHE_LIFE)`.
 */
export async function fetchCachedGiglNigeriaBenchmarkRates({
  merchantId,
  originCity,
  originState,
  weightKg,
  itemValueNgn,
}: {
  merchantId: string;
  originCity: string;
  originState: string;
  weightKg: number;
  itemValueNgn: number;
}): Promise<ProductSchemaShippingRate[]> {
  'use cache';
  cacheTag(
    'product-schema-shipping',
    GIGL_SCHEMA_BENCHMARK_CACHE_TAG,
    `features-${merchantId}`,
    getMerchantShippingRatesCacheTag(merchantId)
  );

  if (!isGiglRuntimeConfigured()) {
    cacheLife(GIGL_OUTAGE_NEGATIVE_CACHE_LIFE);
    return [];
  }

  // Explicit `merchantId` argument avoids AsyncLocalStorage loss across Next.js
  // `'use cache'` boundaries while ensuring Next.js cache hits skip the body
  // without burning live-probe tokens; missing/exhausted budgets throw before
  // `cacheLife(...)` so throttled misses are never cached.
  await giglMerchantProbeBudget.consumeLiveProbeOrThrow(merchantId);

  const benchmarkController = new AbortController();
  const deadlineAt = Date.now() + GIGL_BENCHMARK_TOTAL_TIMEOUT_MS;

  try {
    let verifiedStations: { city: string; state: string }[];
    try {
      const locations = await withGiglWaveTimeout(
        (signal) =>
          shippingService.getProviderLocations('GIGL', 'NG', { signal }),
        Math.min(GIGL_LOCATIONS_TIMEOUT_MS, deadlineAt - Date.now()),
        benchmarkController.signal
      );
      verifiedStations = dedupeVerifiedGiglStations(locations);
    } catch (error) {
      if (isGiglTimeoutOrAbortError(error)) throw error;
      cacheLife(GIGL_OUTAGE_NEGATIVE_CACHE_LIFE);
      console.warn('GIGL schema shipping station directory unavailable');
      return [];
    }

    if (verifiedStations.length === 0) {
      cacheLife(GIGL_OUTAGE_NEGATIVE_CACHE_LIFE);
      return [];
    }

    const probeStations = selectBoundedGiglProbeStations(verifiedStations);
    if (!probeStations) {
      cacheLife(GIGL_OUTAGE_NEGATIVE_CACHE_LIFE);
      return [];
    }

    const buildRequest = (
      destination: GiglProbeDestination,
      signal: AbortSignal
    ) => ({
      sessionId: `schema-shipping-${destination.city.toLowerCase().replace(/\s+/g, '-')}-${weightKg}kg-${itemValueNgn}`,
      shipmentType: 'domestic' as const,
      deliveryPreference: 'door' as const,
      signal,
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
        address: `${destination.city}, ${destination.state}`,
        city: destination.city,
        state: destination.state,
        country: 'Nigeria',
        countryCode: 'NG',
        ...(typeof destination.latitude === 'number' &&
        typeof destination.longitude === 'number'
          ? {
              latitude: destination.latitude,
              longitude: destination.longitude,
            }
          : {}),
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

    // Wave 1 probes the 6 geopolitical hubs first to fail fast on regional
    // divergence; Phase 2 streams all remaining verified stations + GPS probes
    // continuously through the 16-slot global semaphore without per-batch
    // barrier stalls, applying per-quote HTTP timeouts after slot acquisition.
    const phases = [
      probeStations.slice(0, GIGL_INITIAL_HUB_CONCURRENCY),
      probeStations.slice(GIGL_INITIAL_HUB_CONCURRENCY),
    ].filter((phase) => phase.length > 0);
    let reference: ShippingQuote | undefined;
    let divergentStandardCount = 0;
    for (const phase of phases) {
      const waveResults = await Promise.allSettled(
        phase.map((destination) =>
          withGlobalSchemaQuoteSlot(
            () =>
              withGiglWaveTimeout(
                (signal) =>
                  shippingService.getProviderQuotes(
                    'GIGL',
                    buildRequest(destination, signal)
                  ),
                Math.min(
                  GIGL_PER_WAVE_QUOTE_TIMEOUT_MS,
                  deadlineAt - Date.now()
                ),
                benchmarkController.signal
              ),
            benchmarkController.signal
          )
        )
      );
      for (const settled of waveResults) {
        if (settled.status === 'rejected') {
          if (isGiglTimeoutOrAbortError(settled.reason)) throw settled.reason;
          cacheLife(GIGL_OUTAGE_NEGATIVE_CACHE_LIFE);
          console.warn('GIGL schema shipping benchmark quotes unavailable');
          return [];
        }
        if (quoteProviderFailure.get(settled.value)) {
          cacheLife(GIGL_OUTAGE_NEGATIVE_CACHE_LIFE);
          console.warn('GIGL schema shipping benchmark quotes unavailable');
          return [];
        }
        const quote = selectStandardDoorQuote(settled.value);
        if (!quote) {
          cacheLife(GIGL_OUTAGE_NEGATIVE_CACHE_LIFE);
          return [];
        }
        reference ??= quote;
        if (
          quote.price !== reference.price ||
          quote.minDays !== reference.minDays ||
          quote.maxDays !== reference.maxDays
        ) {
          divergentStandardCount += 1;
        }
      }
      if (divergentStandardCount > 0) {
        cacheLife(GIGL_OUTAGE_NEGATIVE_CACHE_LIFE);
        return [];
      }
    }

    cacheLife(GIGL_VERIFIED_TARIFF_CACHE_LIFE);
    if (!reference) return [];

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
  } finally {
    benchmarkController.abort();
  }
}
