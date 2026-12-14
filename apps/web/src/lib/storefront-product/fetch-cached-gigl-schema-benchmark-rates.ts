import { cacheLife, cacheTag } from 'next/cache';
import type { ProductSchemaShippingRate } from '@/lib/product-schema-shipping';
import { shippingService } from '@/lib/shipping';
import { isGiglRuntimeConfigured } from '@/lib/shipping/providers/gigl.constants';
import { quoteProviderFailure } from '@/lib/shipping/quote-provider-failure';
import type { ShippingQuote } from '@/lib/shipping/types';
import { getActiveSchemaShippingAbortSignal } from './schema-shipping-abort-context';
import {
  dedupeVerifiedGiglStations,
  GIGL_NIGERIA_BENCHMARK_DESTINATIONS,
  MAX_VERIFIED_GIGL_STATIONS,
  selectBoundedGiglProbeStations,
} from './select-bounded-gigl-probe-stations';

export { GIGL_NIGERIA_BENCHMARK_DESTINATIONS, MAX_VERIFIED_GIGL_STATIONS };

const GIGL_LOCATIONS_TIMEOUT_MS = 850;
const GIGL_PER_WAVE_QUOTE_TIMEOUT_MS = 850;
const GIGL_BENCHMARK_TOTAL_TIMEOUT_MS = 850;
const GIGL_INITIAL_HUB_CONCURRENCY = 6;
const GIGL_REMAINING_WAVE_CONCURRENCY = 39;
const MAX_VALUE_TIER_NGN = 5_000_000;
const MAX_SCHEMA_WEIGHT_KG = 30;
export const GIGL_OUTAGE_NEGATIVE_CACHE_LIFE = {
  stale: 60,
  revalidate: 60,
  expire: 180,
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

function withQuoteTimeout<T>(
  factory: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  parentSignal?: AbortSignal
): Promise<T> {
  if (timeoutMs <= 0 || parentSignal?.aborted) {
    return Promise.reject(new Error('GIGL schema shipping quote timeout'));
  }
  const controller = new AbortController();
  const signal = parentSignal
    ? AbortSignal.any([parentSignal, controller.signal])
    : controller.signal;
  const promise = factory(signal);
  void promise.catch(() => undefined);
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let onParentAbort: (() => void) | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    const abortAndReject = () => {
      controller.abort(new Error('GIGL schema shipping quote timeout'));
      reject(new Error('GIGL schema shipping quote timeout'));
    };
    timeoutId = setTimeout(abortAndReject, timeoutMs);
    if (parentSignal) {
      onParentAbort = abortAndReject;
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
    if (parentSignal && onParentAbort) {
      parentSignal.removeEventListener('abort', onParentAbort);
    }
  });
}

/**
 * Verifies domestic GIGL door tariffs across every deduplicated Nigerian GIGL
 * station (`<= MAX_VERIFIED_GIGL_STATIONS`, `850ms` budget with real
 * `AbortSignal` cancellation propagated to GIGL HTTP calls). Stage 1 probes the
 * 6 geopolitical hubs first; Stage 2 verifies all remaining stations in one
 * parallel wave.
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

  const callerSignal = getActiveSchemaShippingAbortSignal();
  if (callerSignal?.aborted) {
    cacheLife(GIGL_OUTAGE_NEGATIVE_CACHE_LIFE);
    return [];
  }

  const benchmarkController = new AbortController();
  const benchmarkSignal = callerSignal
    ? AbortSignal.any([callerSignal, benchmarkController.signal])
    : benchmarkController.signal;
  const deadlineAt = Date.now() + GIGL_BENCHMARK_TOTAL_TIMEOUT_MS;

  try {
    let verifiedStations: { city: string; state: string }[];
    try {
      const locations = await withQuoteTimeout(
        (signal) =>
          shippingService.getProviderLocations('GIGL', 'NG', { signal }),
        Math.min(GIGL_LOCATIONS_TIMEOUT_MS, deadlineAt - Date.now()),
        benchmarkSignal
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
    if (verifiedStations.length > MAX_VERIFIED_GIGL_STATIONS) {
      cacheLife('hours');
      return [];
    }

    const probeStations = selectBoundedGiglProbeStations(verifiedStations);
    if (!probeStations) {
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

    let reference: ShippingQuote | undefined;
    let offset = 0;
    while (offset < probeStations.length) {
      const waveSize =
        offset === 0
          ? GIGL_INITIAL_HUB_CONCURRENCY
          : GIGL_REMAINING_WAVE_CONCURRENCY;
      const wave = probeStations.slice(offset, offset + waveSize);
      offset += wave.length;
      const waveTimeoutMs = Math.min(
        GIGL_PER_WAVE_QUOTE_TIMEOUT_MS,
        deadlineAt - Date.now()
      );
      const waveResults = await Promise.allSettled(
        wave.map((destination) =>
          withQuoteTimeout(
            (signal) =>
              shippingService.getProviderQuotes(
                'GIGL',
                buildRequest(destination.city, destination.state),
                { signal }
              ),
            waveTimeoutMs,
            benchmarkSignal
          )
        )
      );
      for (const settled of waveResults) {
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
        reference ??= quote;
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
  } finally {
    benchmarkController.abort();
  }
}
