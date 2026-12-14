import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import {
  fetchCachedGiglNigeriaBenchmarkRates,
  GIGL_NIGERIA_BENCHMARK_DESTINATIONS,
  GIGL_OUTAGE_NEGATIVE_CACHE_LIFE,
} from './fetch-cached-gigl-schema-benchmark-rates';

const THIRTY_SEVEN_STATIONS = [
  ...GIGL_NIGERIA_BENCHMARK_DESTINATIONS.map((dest, index) => ({
    city: dest.city,
    state: dest.state,
    stationId: index + 1,
  })),
  ...Array.from({ length: 31 }, (_, index) => ({
    city: `StationCity-${index + 1}`,
    state: `StationState-${index + 1}`,
    stationId: index + 100,
  })),
];

function makeDelayedDoorQuote(delayMs: number, price = 6500) {
  return new Promise((resolve) => {
    setTimeout(
      () =>
        resolve([
          {
            id: 'q-delayed',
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
          },
        ]),
      delayMs
    );
  });
}

describe('fetchCachedGiglNigeriaBenchmarkRates realistic multi-station latency', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    mockIsGiglRuntimeConfigured.mockReturnValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('completes all 37 station quotes and emits uniform NG rate under realistic 250ms per-call provider latency', async () => {
    mockGetProviderLocations.mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve(THIRTY_SEVEN_STATIONS), 200)
        )
    );
    mockGetProviderQuotes.mockImplementation(() => makeDelayedDoorQuote(250));

    const ratePromise = fetchCachedGiglNigeriaBenchmarkRates({
      originAddress: '2 Olaide Tomori St, Ikeja, Lagos',
      originCity: 'Ikeja',
      originState: 'Lagos',
      weightKg: 0.5,
      itemValueNgn: 420_000,
    });

    await vi.advanceTimersByTimeAsync(750);
    const rates = await ratePromise;

    expect(mockGetProviderQuotes).toHaveBeenCalledTimes(37);
    expect(mockCacheLife).toHaveBeenLastCalledWith('hours');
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

  it('times out, aborts in-flight GIGL quote signals, and applies the negative outage cache when a provider wave stalls', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const observedSignals: AbortSignal[] = [];
    try {
      mockGetProviderLocations.mockResolvedValue(THIRTY_SEVEN_STATIONS);
      mockGetProviderQuotes.mockImplementation(
        (
          _provider: string,
          _req: unknown,
          options?: { signal?: AbortSignal }
        ) => {
          if (options?.signal) {
            observedSignals.push(options.signal);
          }
          return new Promise(() => undefined);
        }
      );

      const ratePromise = fetchCachedGiglNigeriaBenchmarkRates({
        originAddress: '2 Olaide Tomori St, Ikeja, Lagos',
        originCity: 'Ikeja',
        originState: 'Lagos',
        weightKg: 0.5,
        itemValueNgn: 420_000,
      });

      await vi.advanceTimersByTimeAsync(1_000);
      await expect(ratePromise).resolves.toEqual([]);
      expect(observedSignals).toHaveLength(6);
      expect(observedSignals.every((signal) => signal.aborted)).toBe(true);
      expect(mockCacheLife).toHaveBeenLastCalledWith(
        GIGL_OUTAGE_NEGATIVE_CACHE_LIFE
      );
    } finally {
      warn.mockRestore();
    }
  });
});
