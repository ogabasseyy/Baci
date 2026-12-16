import { cacheLife, cacheTag } from 'next/cache';
import type { ProductSchemaShippingRate } from '@/lib/product-schema-shipping';
import { getMerchantShippingRatesCacheTag } from '@/lib/revalidate-merchant-shipping-rates';
import { shippingService } from '@/lib/shipping';
import { isGiglRuntimeConfigured } from '@/lib/shipping/providers/gigl.constants';
import { quoteProviderFailure } from '@/lib/shipping/quote-provider-failure';
import type { ShippingQuote } from '@/lib/shipping/types';
import { giglMerchantProbeBudget } from './gigl-merchant-probe-budget';
import {
  aggregateGiglNigeriaBenchmarkRates,
  buildGiglProbeQuoteRequest,
  GIGL_ITEM_VALUE_CEILING_TIERS_NGN,
  GIGL_WEIGHT_CEILING_TIERS_KG,
  resolveCeilingGiglItemValueNgn,
  resolveCeilingGiglWeightKg,
  resolveExactGiglItemValueNgn,
  resolveExactGiglWeightKg,
  selectStandardDoorQuote,
} from './gigl-schema-benchmark-quote-helpers';
import {
  buildGiglBenchmarkKey,
  isGiglTimeoutOrAbortError,
  MAX_CONCURRENT_SCHEMA_GIGL_QUOTES,
  withGiglWaveTimeout,
  withGlobalSchemaQuoteSlot,
} from './gigl-schema-quote-scheduler';
import { markBenchmarkBudgetDeferred } from './gigl-warmed-benchmark-cache';
import {
  dedupeVerifiedGiglStations,
  GIGL_NIGERIA_BENCHMARK_DESTINATIONS,
  type GiglProbeDestination,
  MAX_VERIFIED_GIGL_STATIONS,
  selectBoundedGiglProbeStations,
} from './select-bounded-gigl-probe-stations';

export {
  GIGL_ITEM_VALUE_CEILING_TIERS_NGN,
  GIGL_NIGERIA_BENCHMARK_DESTINATIONS,
  GIGL_WEIGHT_CEILING_TIERS_KG,
  MAX_CONCURRENT_SCHEMA_GIGL_QUOTES,
  MAX_VERIFIED_GIGL_STATIONS,
  resolveCeilingGiglItemValueNgn,
  resolveCeilingGiglWeightKg,
  resolveExactGiglItemValueNgn,
  resolveExactGiglWeightKg,
};

// Vercel runs in Dublin (`dub1`), where a cold GIGL `/login` + `/localstations/get`
// handshake measures ~2.8s-3.5s and 16-way parallel `/captureshipment/pre` waves
// measure ~2.5s-4.5s. Discovery runs detached via `after()` behind the 150ms PDP
// render budget, so these carrier timeouts never block initial HTML TTFB.
const GIGL_LOCATIONS_TIMEOUT_MS = 8_000;
const GIGL_PER_WAVE_QUOTE_TIMEOUT_MS = 8_000;
export const GIGL_BENCHMARK_TOTAL_TIMEOUT_MS = 35_000;
export const GIGL_INITIAL_HUB_CONCURRENCY = 6;
export const GIGL_REMAINING_WAVE_CONCURRENCY = 16;
export const GIGL_SCHEMA_BENCHMARK_CACHE_TAG = 'gigl-schema-shipping-rates';
export const GIGL_OUTAGE_NEGATIVE_CACHE_LIFE = {
  stale: 60,
  revalidate: 60,
  expire: 180,
} as const;
// 1h stale / 6h revalidate / 24h hard-expire keeps ceiling tiers warm across crawls; merchant edits expire via tag.
export const GIGL_VERIFIED_TARIFF_CACHE_LIFE = {
  stale: 3600,
  revalidate: 21_600,
  expire: 86_400,
} as const;

/**
 * Resolves nationwide GIGL door shipping bounds across 100% of verified stations
 * (all 37 NG subdivisions, <= 120 ceiling) + 6 remote GPS probes using coarse
 * `(originCity, originState)` only; emits exact rate when uniform or `upper_bound`
 * (`MonetaryAmount.maxValue`) across variable national tariffs.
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
  const scopedBenchmarkKey = `${merchantId.trim()}|${buildGiglBenchmarkKey({
    originCity,
    originState,
    weightKg,
    itemValueNgn,
  })}`;
  // Throw on local/merchant probe-budget deferral so Next.js `'use cache'` never
  // persists a cross-Lambda 60-180s negative `[]` entry that perpetually starves
  // high-traffic ceiling tiers, while recording an in-process deferral marker
  // that survives `'use cache'` React Flight error reconstruction.
  try {
    await giglMerchantProbeBudget.consumeLiveProbeOrThrow(merchantId);
  } catch (error) {
    if (giglMerchantProbeBudget.isBudgetExhaustedError(error)) {
      markBenchmarkBudgetDeferred(scopedBenchmarkKey);
    }
    throw error;
  }

  const benchmarkController = new AbortController();
  const deadlineAt = Date.now() + GIGL_BENCHMARK_TOTAL_TIMEOUT_MS;

  try {
    let verifiedStations: GiglProbeDestination[];
    try {
      const locationsTimeoutMs = Math.min(
        GIGL_LOCATIONS_TIMEOUT_MS,
        deadlineAt - Date.now()
      );
      const locations = await withGiglWaveTimeout(
        (signal) =>
          shippingService.getProviderLocations('GIGL', 'NG', {
            signal,
            timeout: locationsTimeoutMs,
          }),
        locationsTimeoutMs,
        benchmarkController.signal
      );
      verifiedStations = dedupeVerifiedGiglStations(locations);
    } catch (error) {
      if (isGiglTimeoutOrAbortError(error)) throw error;
      cacheLife(GIGL_OUTAGE_NEGATIVE_CACHE_LIFE);
      console.warn('GIGL schema shipping station directory unavailable');
      return [];
    }

    const probeStations =
      verifiedStations.length > 0
        ? selectBoundedGiglProbeStations(verifiedStations)
        : null;
    if (!probeStations) {
      cacheLife(GIGL_OUTAGE_NEGATIVE_CACHE_LIFE);
      return [];
    }
    try {
      await giglMerchantProbeBudget.consumeQuoteVolumeOrThrow(
        merchantId,
        probeStations.length
      );
    } catch (error) {
      if (giglMerchantProbeBudget.isBudgetExhaustedError(error)) {
        markBenchmarkBudgetDeferred(scopedBenchmarkKey);
      }
      throw error;
    }

    // Wave 1 probes 6 hubs to fail fast on outages; Phase 2 streams remaining quotes via the 16-slot semaphore.
    const phases = [
      probeStations.slice(0, GIGL_INITIAL_HUB_CONCURRENCY),
      probeStations.slice(GIGL_INITIAL_HUB_CONCURRENCY),
    ].filter((phase) => phase.length > 0);
    const verifiedQuotes: ShippingQuote[] = [];

    for (const phase of phases) {
      const waveResults = await Promise.allSettled(
        phase.map((destination) =>
          withGlobalSchemaQuoteSlot(
            () =>
              withGiglWaveTimeout(
                (signal) =>
                  shippingService.getProviderQuotes(
                    'GIGL',
                    buildGiglProbeQuoteRequest({
                      originCity,
                      originState,
                      weightKg,
                      itemValueNgn,
                      destination,
                      signal,
                    })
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
        verifiedQuotes.push(quote);
      }
    }

    cacheLife(GIGL_VERIFIED_TARIFF_CACHE_LIFE);
    return aggregateGiglNigeriaBenchmarkRates(verifiedQuotes);
  } finally {
    benchmarkController.abort();
  }
}
