import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockCacheLife,
  mockGetProviderLocations,
  mockGetProviderQuotes,
  mockIsGiglRuntimeConfigured,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockGetProviderLocations: vi.fn(),
  mockGetProviderQuotes: vi.fn(),
  mockIsGiglRuntimeConfigured: vi.fn(),
}));

vi.mock('next/cache', () => ({
  cacheLife: (...args: unknown[]) => mockCacheLife(...args),
  cacheTag: vi.fn(),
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

import { quoteProviderFailure } from '@/lib/shipping/quote-provider-failure';
import {
  fetchCachedGiglNigeriaBenchmarkRates,
  GIGL_NIGERIA_BENCHMARK_DESTINATIONS,
  GIGL_OUTAGE_NEGATIVE_CACHE_LIFE,
  resolveExactGiglItemValueNgn,
  resolveExactGiglWeightKg,
} from './fetch-cached-gigl-schema-benchmark-rates';

const DEFAULT_STATIONS = GIGL_NIGERIA_BENCHMARK_DESTINATIONS.map(
  (dest, index) => ({
    city: dest.city,
    state: dest.state,
    stationId: index + 1,
  })
);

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
    mockIsGiglRuntimeConfigured.mockReturnValue(true);
    mockGetProviderLocations.mockResolvedValue(DEFAULT_STATIONS);
  });

  it('requires a known positive parcel weight and preserves exact weights and item values without bucket rounding', () => {
    expect(resolveExactGiglWeightKg(undefined)).toBeNull();
    expect(resolveExactGiglWeightKg(null)).toBeNull();
    expect(resolveExactGiglWeightKg(0)).toBeNull();
    expect(resolveExactGiglWeightKg(0.4)).toBe(0.4);
    expect(resolveExactGiglWeightKg(30.1)).toBeNull();
    expect(resolveExactGiglItemValueNgn(0)).toBeNull();
    expect(resolveExactGiglItemValueNgn(390_500)).toBe(390_500);
    expect(resolveExactGiglItemValueNgn(5_500_000)).toBeNull();
  });

  it('verifies every GIGL station and emits country-level NG rate only when all stations match', async () => {
    mockGetProviderQuotes.mockResolvedValue([
      makeDoorQuote('q-uniform', 6500, 1, 3),
    ]);

    const rates = await fetchCachedGiglNigeriaBenchmarkRates({
      originAddress: '2 Olaide Tomori St, Ikeja, Lagos',
      originCity: 'Ikeja',
      originState: 'Lagos',
      weightKg: 0.4,
      itemValueNgn: 390_500,
    });

    expect(mockGetProviderLocations).toHaveBeenCalledWith(
      'GIGL',
      'NG',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    expect(mockGetProviderQuotes).toHaveBeenCalledTimes(6);
    expect(mockCacheLife).toHaveBeenCalledWith('hours');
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

  it('omits country-level NG rate when the six regional hubs agree but a non-hub GIGL station diverges', async () => {
    mockGetProviderLocations.mockResolvedValue([
      ...DEFAULT_STATIONS,
      { city: 'Ilorin', state: 'Kwara', stationId: 37 },
    ]);
    mockGetProviderQuotes.mockImplementation(
      async (_provider: string, req: { receiver: { city: string } }) =>
        req.receiver.city === 'Ilorin'
          ? [makeDoorQuote('q-ilorin', 7900, 2, 4)]
          : [makeDoorQuote('q-hub', 6500, 1, 3)]
    );

    const rates = await fetchCachedGiglNigeriaBenchmarkRates({
      originAddress: '2 Olaide Tomori St, Ikeja, Lagos',
      originCity: 'Ikeja',
      originState: 'Lagos',
      weightKg: 0.4,
      itemValueNgn: 390_500,
    });

    expect(rates).toEqual([]);
    expect(mockCacheLife).toHaveBeenLastCalledWith('hours');
  });

  it('omits country-level NG rate without quoting when the station directory only returns a single station or lacks six-region coverage', async () => {
    mockGetProviderLocations.mockResolvedValue([
      { city: 'Ikeja', state: 'Lagos', stationId: 1 },
    ]);

    const rates = await fetchCachedGiglNigeriaBenchmarkRates({
      originAddress: '2 Olaide Tomori St, Ikeja, Lagos',
      originCity: 'Ikeja',
      originState: 'Lagos',
      weightKg: 0.4,
      itemValueNgn: 390_500,
    });

    expect(rates).toEqual([]);
    expect(mockGetProviderQuotes).not.toHaveBeenCalled();
    expect(mockCacheLife).toHaveBeenLastCalledWith(
      GIGL_OUTAGE_NEGATIVE_CACHE_LIFE
    );
  });

  it('verifies every GIGL tariff station across 37 states in bounded waves and fails closed without quoting if directory exceeds 45 stations', async () => {
    const allThirtySevenStates = [
      ...DEFAULT_STATIONS,
      ...Array.from({ length: 31 }, (_, index) => ({
        city: `City-${index + 1}`,
        state: `State-${index + 1}`,
        stationId: index + 100,
      })),
    ];
    mockGetProviderLocations.mockResolvedValue(allThirtySevenStates);
    mockGetProviderQuotes.mockResolvedValue([
      makeDoorQuote('q-uniform-large-dir', 6500, 1, 3),
    ]);

    const rates = await fetchCachedGiglNigeriaBenchmarkRates({
      originAddress: '2 Olaide Tomori St, Ikeja, Lagos',
      originCity: 'Ikeja',
      originState: 'Lagos',
      weightKg: 0.4,
      itemValueNgn: 390_500,
    });

    expect(mockGetProviderQuotes).toHaveBeenCalledTimes(37);
    expect(rates).toEqual([
      {
        addressCountry: 'NG',
        price: 6500,
        currency: 'NGN',
        transitDaysMin: 1,
        transitDaysMax: 3,
      },
    ]);
    expect(mockCacheLife).toHaveBeenLastCalledWith('hours');

    mockGetProviderQuotes.mockClear();
    mockGetProviderQuotes.mockImplementation(
      async (_provider: string, req: { receiver: { city: string } }) =>
        req.receiver.city === 'Maiduguri'
          ? [makeDoorQuote('q-maiduguri', 9200, 2, 4)]
          : [makeDoorQuote('q-hub', 6500, 1, 3)]
    );
    await expect(
      fetchCachedGiglNigeriaBenchmarkRates({
        originAddress: '2 Olaide Tomori St, Ikeja, Lagos',
        originCity: 'Ikeja',
        originState: 'Lagos',
        weightKg: 0.4,
        itemValueNgn: 390_500,
      })
    ).resolves.toEqual([]);
    expect(mockGetProviderQuotes).toHaveBeenCalledTimes(6);

    mockGetProviderQuotes.mockClear();
    mockGetProviderLocations.mockResolvedValue([
      ...allThirtySevenStates,
      ...Array.from({ length: 12 }, (_, index) => ({
        city: `Overflow-${index + 1}`,
        state: `Overflow-${index + 1}`,
        stationId: index + 400,
      })),
    ]);
    await expect(
      fetchCachedGiglNigeriaBenchmarkRates({
        originAddress: '2 Olaide Tomori St, Ikeja, Lagos',
        originCity: 'Ikeja',
        originState: 'Lagos',
        weightKg: 0.4,
        itemValueNgn: 390_500,
      })
    ).resolves.toEqual([]);
    expect(mockGetProviderQuotes).not.toHaveBeenCalled();
    expect(mockCacheLife).toHaveBeenLastCalledWith('hours');
  });

  it('applies the 3-minute negative cache when any station returns no standard door quote or fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockGetProviderQuotes.mockImplementation(
        async (_provider: string, req: { receiver: { city: string } }) =>
          req.receiver.city === 'Maiduguri'
            ? [{ ...makeDoorQuote('q-pickup', 4500), isStationPickup: true }]
            : [makeDoorQuote('q-door', 6500, 1, 3)]
      );

      await expect(
        fetchCachedGiglNigeriaBenchmarkRates({
          originAddress: '2 Olaide Tomori St, Ikeja, Lagos',
          originCity: 'Ikeja',
          originState: 'Lagos',
          weightKg: 0.4,
          itemValueNgn: 390_500,
        })
      ).resolves.toEqual([]);
      expect(mockCacheLife).toHaveBeenLastCalledWith(
        GIGL_OUTAGE_NEGATIVE_CACHE_LIFE
      );

      mockCacheLife.mockClear();
      mockGetProviderQuotes.mockImplementation(async () =>
        quoteProviderFailure.mark([], new Error('login unavailable'))
      );
      await expect(
        fetchCachedGiglNigeriaBenchmarkRates({
          originAddress: '2 Olaide Tomori St, Ikeja, Lagos',
          originCity: 'Ikeja',
          originState: 'Lagos',
          weightKg: 0.4,
          itemValueNgn: 390_500,
        })
      ).resolves.toEqual([]);
      expect(mockCacheLife).toHaveBeenLastCalledWith(
        GIGL_OUTAGE_NEGATIVE_CACHE_LIFE
      );
    } finally {
      warn.mockRestore();
    }
  });
});
