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
import { quoteProviderFailure } from '@/lib/shipping/quote-provider-failure';
import {
  fetchCachedGiglNigeriaBenchmarkRates,
  GIGL_NIGERIA_BENCHMARK_DESTINATIONS,
  GIGL_OUTAGE_NEGATIVE_CACHE_LIFE,
  GIGL_SCHEMA_BENCHMARK_CACHE_TAG,
  GIGL_VERIFIED_TARIFF_CACHE_LIFE,
  resolveExactGiglItemValueNgn,
  resolveExactGiglWeightKg,
} from './fetch-cached-gigl-schema-benchmark-rates';
import { giglMerchantProbeBudget } from './gigl-merchant-probe-budget';

const BENCHMARK_CAPITAL_BY_STATE = new Map(
  GIGL_NIGERIA_BENCHMARK_DESTINATIONS.map((dest) => [
    dest.state.toLowerCase(),
    dest.city,
  ])
);

const DEFAULT_STATIONS = getSubdivisions('NG').map((subdivision, index) => ({
  city:
    subdivision.code === 'NG-FC'
      ? 'Abuja'
      : (BENCHMARK_CAPITAL_BY_STATE.get(subdivision.name.toLowerCase()) ??
        `${subdivision.name} Central`),
  state: subdivision.code === 'NG-FC' ? 'Abuja' : subdivision.name,
  stationId: index + 1,
}));

const BENCHMARK_INPUT = {
  merchantId: 'merchant-1',
  originCity: 'Ikeja',
  originState: 'Lagos',
  weightKg: 0.4,
  itemValueNgn: 390_500,
} as const;

function makeDoorQuote(id: string, price: number, minDays = 1, maxDays = 3) {
  return {
    id,
    provider: 'GIGL',
    serviceTier: 'GoStandard',
    carrierName: 'GIG Logistics',
    displayName: 'GIGL Door',
    estimatedDays: maxDays,
    minDays,
    maxDays,
    price,
    currency: 'NGN',
    pickupIncluded: true,
    insuranceIncluded: true,
    isStationPickup: false,
    expiresAt: new Date(),
  };
}

describe('fetchCachedGiglNigeriaBenchmarkRates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    giglMerchantProbeBudget.resetForTests();
    mockIsGiglRuntimeConfigured.mockReturnValue(true);
    mockGetProviderLocations.mockResolvedValue(DEFAULT_STATIONS);
  });

  it('requires a known positive parcel weight and enforces 1h/6h/24h verified tariff TTL vs 3m outage TTL', () => {
    expect(GIGL_VERIFIED_TARIFF_CACHE_LIFE).toEqual({
      stale: 3600,
      revalidate: 21_600,
      expire: 86_400,
    });
    expect(GIGL_OUTAGE_NEGATIVE_CACHE_LIFE).toEqual({
      stale: 60,
      revalidate: 60,
      expire: 180,
    });
    expect(resolveExactGiglWeightKg(undefined)).toBeNull();
    expect(resolveExactGiglWeightKg(null)).toBeNull();
    expect(resolveExactGiglWeightKg(0)).toBeNull();
    expect(resolveExactGiglWeightKg(0.4)).toBe(0.4);
    expect(resolveExactGiglWeightKg(30.1)).toBeNull();
    expect(resolveExactGiglItemValueNgn(0)).toBeNull();
    expect(resolveExactGiglItemValueNgn(390_500)).toBe(390_500);
    expect(resolveExactGiglItemValueNgn(5_500_000)).toBeNull();
  });

  it('verifies all 37 Nigerian subdivisions plus remote non-station GPS door probes before emitting country-level NG rate', async () => {
    mockGetProviderQuotes.mockResolvedValue([
      makeDoorQuote('q-uniform', 6500, 1, 3),
    ]);

    const rates = await fetchCachedGiglNigeriaBenchmarkRates(BENCHMARK_INPUT);

    expect(mockGetProviderLocations).toHaveBeenCalledWith(
      'GIGL',
      'NG',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    expect(mockGetProviderQuotes).toHaveBeenCalledTimes(43);
    expect(mockGetProviderQuotes).toHaveBeenCalledWith(
      'GIGL',
      expect.objectContaining({
        receiver: expect.objectContaining({
          city: 'Epe',
          state: 'Lagos',
          latitude: expect.any(Number),
          longitude: expect.any(Number),
        }),
      })
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      'product-schema-shipping',
      GIGL_SCHEMA_BENCHMARK_CACHE_TAG,
      'features-merchant-1',
      'merchant-shipping-rates-merchant-1'
    );
    expect(mockCacheLife).toHaveBeenCalledWith(GIGL_VERIFIED_TARIFF_CACHE_LIFE);
    expect(rates).toEqual([
      {
        addressCountry: 'NG',
        price: 6500,
        currency: 'NGN',
        transitDaysMin: 1,
        transitDaysMax: 3,
      },
    ]);
  });

  it('emits upper_bound NG rate with max nationwide price and widest transit window when remote GPS addresses incur surcharges', async () => {
    mockGetProviderQuotes.mockImplementation(
      async (
        _provider: string,
        req: { receiver: { city: string; latitude?: number } }
      ) =>
        req.receiver.latitude !== undefined
          ? [makeDoorQuote('q-remote-surcharge', 8900, 2, 4)]
          : [makeDoorQuote('q-station', 6500, 1, 3)]
    );

    const rates = await fetchCachedGiglNigeriaBenchmarkRates(BENCHMARK_INPUT);

    expect(mockGetProviderQuotes).toHaveBeenCalledTimes(43);
    expect(rates).toEqual([
      {
        addressCountry: 'NG',
        price: 8900,
        rateType: 'upper_bound',
        currency: 'NGN',
        transitDaysMin: 1,
        transitDaysMax: 4,
      },
    ]);
    expect(mockCacheLife).toHaveBeenLastCalledWith(
      GIGL_VERIFIED_TARIFF_CACHE_LIFE
    );
  });

  it('omits country-level NG rate without quoting when the station directory only covers 6 hubs', async () => {
    mockGetProviderLocations.mockResolvedValue(
      GIGL_NIGERIA_BENCHMARK_DESTINATIONS.map((dest, index) => ({
        city: dest.city,
        state: dest.state,
        stationId: index + 1,
      }))
    );

    const rates = await fetchCachedGiglNigeriaBenchmarkRates(BENCHMARK_INPUT);

    expect(rates).toEqual([]);
    expect(mockGetProviderQuotes).not.toHaveBeenCalled();
    expect(mockCacheLife).toHaveBeenLastCalledWith(
      GIGL_OUTAGE_NEGATIVE_CACHE_LIFE
    );
  });

  it('aggregates variable regional tariffs across all waves up to 120 stations and fails closed above 120', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockGetProviderQuotes.mockImplementation(
        async (_provider: string, req: { receiver: { city: string } }) =>
          req.receiver.city === 'Maiduguri'
            ? [makeDoorQuote('q-maiduguri', 9200, 2, 4)]
            : [makeDoorQuote('q-hub', 6500, 1, 3)]
      );
      await expect(
        fetchCachedGiglNigeriaBenchmarkRates(BENCHMARK_INPUT)
      ).resolves.toEqual([
        {
          addressCountry: 'NG',
          price: 9200,
          rateType: 'upper_bound',
          currency: 'NGN',
          transitDaysMin: 1,
          transitDaysMax: 4,
        },
      ]);
      expect(mockGetProviderQuotes).toHaveBeenCalledTimes(43);

      mockGetProviderQuotes.mockClear();
      mockGetProviderQuotes.mockResolvedValue([
        makeDoorQuote('q-uniform-all', 6500, 1, 3),
      ]);
      mockGetProviderLocations.mockResolvedValue([
        ...DEFAULT_STATIONS,
        ...Array.from({ length: 23 }, (_, index) => ({
          city: `Secondary-${index + 1}`,
          state: 'Lagos',
          stationId: index + 400,
        })),
      ]);
      await expect(
        fetchCachedGiglNigeriaBenchmarkRates(BENCHMARK_INPUT)
      ).resolves.toHaveLength(1);
      expect(mockGetProviderQuotes).toHaveBeenCalledTimes(66);

      giglMerchantProbeBudget.resetForTests();
      mockGetProviderQuotes.mockClear();
      mockGetProviderLocations.mockResolvedValue([
        ...DEFAULT_STATIONS,
        ...Array.from({ length: 85 }, (_, index) => ({
          city: `Overflow-${index + 1}`,
          state: 'Lagos',
          stationId: index + 600,
        })),
      ]);
      await expect(
        fetchCachedGiglNigeriaBenchmarkRates(BENCHMARK_INPUT)
      ).resolves.toEqual([]);
      expect(mockGetProviderQuotes).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('applies 3-minute negative cache when any station lacks a standard door quote or provider fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockGetProviderQuotes.mockImplementation(
        async (_provider: string, req: { receiver: { city: string } }) =>
          req.receiver.city === 'Maiduguri'
            ? [{ ...makeDoorQuote('q-pickup', 4500), isStationPickup: true }]
            : [makeDoorQuote('q-door', 6500, 1, 3)]
      );
      await expect(
        fetchCachedGiglNigeriaBenchmarkRates(BENCHMARK_INPUT)
      ).resolves.toEqual([]);
      expect(mockCacheLife).toHaveBeenLastCalledWith(
        GIGL_OUTAGE_NEGATIVE_CACHE_LIFE
      );

      mockCacheLife.mockClear();
      mockGetProviderQuotes.mockImplementation(async () =>
        quoteProviderFailure.mark([], new Error('login unavailable'))
      );
      await expect(
        fetchCachedGiglNigeriaBenchmarkRates(BENCHMARK_INPUT)
      ).resolves.toEqual([]);
      expect(mockCacheLife).toHaveBeenLastCalledWith(
        GIGL_OUTAGE_NEGATIVE_CACHE_LIFE
      );
    } finally {
      warn.mockRestore();
    }
  });
});
