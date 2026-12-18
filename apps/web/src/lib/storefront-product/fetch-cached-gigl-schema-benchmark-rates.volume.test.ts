import { AsyncLocalStorage } from 'node:async_hooks';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockCacheLife,
  mockCacheTag,
  mockGetProviderLocations,
  mockGetProviderQuotes,
  mockIsGiglRuntimeConfigured,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetProviderLocations: vi.fn(),
  mockGetProviderQuotes: vi.fn(),
  mockIsGiglRuntimeConfigured: vi.fn(),
}));

vi.mock('next/cache', () => ({
  cacheLife: (...args: unknown[]) => mockCacheLife(...args),
  cacheTag: (...args: unknown[]) => mockCacheTag(...args),
}));

vi.mock('@/lib/shipping/providers/gigl.constants', () => ({
  isGiglRuntimeConfigured: () => mockIsGiglRuntimeConfigured(),
}));

vi.mock('@/lib/shipping', () => ({
  shippingService: {
    getProviderLocations: (...args: unknown[]) =>
      mockGetProviderLocations(...args),
    getProviderQuotes: (...args: unknown[]) => mockGetProviderQuotes(...args),
  },
}));

import { getSubdivisions } from '@/lib/shipping/merchant-rates/subdivisions';
import {
  fetchCachedGiglNigeriaBenchmarkRates,
  GIGL_NIGERIA_BENCHMARK_DESTINATIONS,
  GIGL_OUTAGE_NEGATIVE_CACHE_LIFE,
} from './fetch-cached-gigl-schema-benchmark-rates';
import { giglMerchantProbeBudget } from './gigl-merchant-probe-budget';
import {
  resetGiglBenchmarkDiscoveryCacheForTests,
  runGiglBenchmarkDiscovery,
} from './run-gigl-benchmark-discovery';

const BENCHMARK_CAPITAL_BY_STATE = new Map(
  GIGL_NIGERIA_BENCHMARK_DESTINATIONS.map((dest) => [
    dest.state.toLowerCase(),
    dest.city,
  ])
);

function buildMaxCeilingStations() {
  const base = getSubdivisions('NG').map((subdivision, index) => ({
    city:
      subdivision.code === 'NG-FC'
        ? 'Abuja'
        : (BENCHMARK_CAPITAL_BY_STATE.get(subdivision.name.toLowerCase()) ??
          `${subdivision.name} Central`),
    state: subdivision.code === 'NG-FC' ? 'Abuja' : subdivision.name,
    stationId: index + 1,
  }));
  const extraCount = 120 - base.length;
  const extras = Array.from({ length: extraCount }, (_, index) => ({
    city: `Lagos Hub ${index + 1}`,
    state: 'Lagos',
    stationId: base.length + index + 1,
  }));
  return [...base, ...extras];
}

function makeDoorQuote(id: string, price: number) {
  return {
    id,
    provider: 'GIGL',
    serviceTier: 'GoStandard',
    carrierName: 'GIG Logistics',
    displayName: 'GIGL Door',
    estimatedDays: 3,
    minDays: 1,
    maxDays: 3,
    price,
    currency: 'NGN',
    pickupIncluded: true,
    insuranceIncluded: true,
    isStationPickup: false,
    expiresAt: new Date(),
  };
}

describe('fetchCachedGiglNigeriaBenchmarkRates provider-call volume ceiling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetGiglBenchmarkDiscoveryCacheForTests();
    mockIsGiglRuntimeConfigured.mockReturnValue(true);
    mockGetProviderLocations.mockResolvedValue(buildMaxCeilingStations());
    mockGetProviderQuotes.mockResolvedValue([makeDoorQuote('door-flat', 4500)]);
  });

  it('caps total platform-wide getProviderQuotes volume across the 120-station + 6-GPS ceiling and negatively caches throttled misses', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      // 4 max-ceiling discoveries across distinct merchants = 4 * (120 + 6) = 504 quotes
      for (const merchantId of ['m-1', 'm-2', 'm-3', 'm-4']) {
        const rates = await fetchCachedGiglNigeriaBenchmarkRates({
          merchantId,
          originCity: 'Ikeja',
          originState: 'Lagos',
          weightKg: 0.5,
          itemValueNgn: 250_000,
        });
        expect(rates).toHaveLength(1);
      }
      expect(mockGetProviderQuotes).toHaveBeenCalledTimes(
        giglMerchantProbeBudget.MAX_QUOTE_CALLS_GLOBAL_WINDOW
      );
      expect(mockGetProviderQuotes).toHaveBeenCalledWith(
        'GIGL',
        expect.objectContaining({
          standardDoorOnly: true,
          sender: expect.objectContaining({
            city: 'Ikeja',
            state: 'Lagos',
            phone: '',
          }),
          receiver: expect.objectContaining({ phone: '' }),
        })
      );

      const consumeSpy = vi.spyOn(giglMerchantProbeBudget, 'tryConsume');
      const consumeQuotesSpy = vi.spyOn(
        giglMerchantProbeBudget,
        'tryConsumeQuotes'
      );

      // 5th discovery in the same 10m window defers via GiglProbeBudgetExhaustedError
      // BEFORE Wave 1 fans out, WITHOUT poisoning Next.js 'use cache' across Lambdas,
      // even when React Flight reconstructs & obfuscates the thrown Error across `'use cache'`.
      const detachedFlightContext = AsyncLocalStorage.snapshot();
      const simulateFlightCacheBoundary = <T>(
        fn: () => Promise<T>
      ): Promise<T> =>
        detachedFlightContext(
          () =>
            new Promise<T>((resolve, reject) => {
              setImmediate(() => {
                fn().then(resolve, () => {
                  reject(
                    new Error(
                      'An error occurred in the Server Components render.'
                    )
                  );
                });
              });
            })
        );

      mockCacheLife.mockClear();
      await expect(
        runGiglBenchmarkDiscovery(
          'm-5|ikeja|lagos|0.5|250000',
          undefined,
          () =>
            simulateFlightCacheBoundary(() =>
              fetchCachedGiglNigeriaBenchmarkRates({
                merchantId: 'm-5',
                originCity: 'Ikeja',
                originState: 'Lagos',
                weightKg: 0.5,
                itemValueNgn: 250_000,
              })
            ),
          { merchantId: 'm-5', fallbackWhenBudgetExhausted: [] }
        )
      ).resolves.toEqual([]);
      expect(mockGetProviderQuotes).toHaveBeenCalledTimes(
        giglMerchantProbeBudget.MAX_QUOTE_CALLS_GLOBAL_WINDOW
      );
      expect(mockGetProviderQuotes).toHaveBeenCalledWith(
        'GIGL',
        expect.objectContaining({
          standardDoorOnly: true,
          sender: expect.objectContaining({
            city: 'Ikeja',
            state: 'Lagos',
            phone: '',
          }),
          receiver: expect.objectContaining({ phone: '' }),
        })
      );
      expect(mockCacheLife).not.toHaveBeenCalledWith(
        GIGL_OUTAGE_NEGATIVE_CACHE_LIFE
      );
      expect(consumeSpy).toHaveBeenCalledTimes(1);
      expect(consumeQuotesSpy).toHaveBeenCalledTimes(1);

      // Immediate burst crawl on the same Lambda coalesces in memory with ZERO budget/provider calls
      mockGetProviderLocations.mockClear();
      consumeSpy.mockClear();
      consumeQuotesSpy.mockClear();
      await expect(
        runGiglBenchmarkDiscovery(
          'm-5|ikeja|lagos|0.5|250000',
          undefined,
          () =>
            fetchCachedGiglNigeriaBenchmarkRates({
              merchantId: 'm-5',
              originCity: 'Ikeja',
              originState: 'Lagos',
              weightKg: 0.5,
              itemValueNgn: 250_000,
            }),
          { merchantId: 'm-5', fallbackWhenBudgetExhausted: [] }
        )
      ).resolves.toEqual([]);
      expect(consumeSpy).not.toHaveBeenCalled();
      expect(consumeQuotesSpy).not.toHaveBeenCalled();
      expect(mockGetProviderLocations).not.toHaveBeenCalled();
      consumeSpy.mockRestore();
      consumeQuotesSpy.mockRestore();
    } finally {
      warnSpy.mockRestore();
    }
  });
});
