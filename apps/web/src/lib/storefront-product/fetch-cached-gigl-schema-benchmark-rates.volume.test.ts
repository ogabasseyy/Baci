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
} from './fetch-cached-gigl-schema-benchmark-rates';
import { giglMerchantProbeBudget } from './gigl-merchant-probe-budget';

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
    giglMerchantProbeBudget.resetForTests();
    mockIsGiglRuntimeConfigured.mockReturnValue(true);
    mockGetProviderLocations.mockResolvedValue(buildMaxCeilingStations());
    mockGetProviderQuotes.mockResolvedValue([makeDoorQuote('door-flat', 4500)]);
  });

  it('caps total platform-wide getProviderQuotes volume across the 120-station + 6-GPS ceiling within a 10-minute window', async () => {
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

      // 5th discovery in the same 10m window is rejected BEFORE Wave 1 fans out (zero additional provider quote calls)
      await expect(
        fetchCachedGiglNigeriaBenchmarkRates({
          merchantId: 'm-5',
          originCity: 'Ikeja',
          originState: 'Lagos',
          weightKg: 0.5,
          itemValueNgn: 250_000,
        })
      ).rejects.toSatisfy(giglMerchantProbeBudget.isBudgetExhaustedError);
      expect(mockGetProviderQuotes).toHaveBeenCalledTimes(
        giglMerchantProbeBudget.MAX_QUOTE_CALLS_GLOBAL_WINDOW
      );
      expect(mockCacheLife).toHaveBeenCalledTimes(4);
    } finally {
      warnSpy.mockRestore();
    }
  });
});
