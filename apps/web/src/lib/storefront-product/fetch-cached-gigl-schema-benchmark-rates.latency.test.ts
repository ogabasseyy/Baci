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

import { getSubdivisions } from '@/lib/shipping/merchant-rates/subdivisions';
import {
  fetchCachedGiglNigeriaBenchmarkRates,
  GIGL_OUTAGE_NEGATIVE_CACHE_LIFE,
  MAX_CONCURRENT_SCHEMA_GIGL_QUOTES,
} from './fetch-cached-gigl-schema-benchmark-rates';
import { giglMerchantProbeBudget } from './gigl-merchant-probe-budget';

const THIRTY_SEVEN_STATIONS = getSubdivisions('NG').map(
  (subdivision, index) => ({
    city:
      subdivision.code === 'NG-FC' ? 'Abuja' : `${subdivision.name} Central`,
    state: subdivision.code === 'NG-FC' ? 'Abuja' : subdivision.name,
    stationId: index + 1,
  })
);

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

describe('fetchCachedGiglNigeriaBenchmarkRates realistic latency & concurrency', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    giglMerchantProbeBudget.resetForTests();
    mockIsGiglRuntimeConfigured.mockReturnValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('completes all 37 station quotes in waves of <= 16 and caps peak concurrent quotes across two simultaneous discoveries', async () => {
    let inFlightQuotes = 0;
    let peakInFlightQuotes = 0;
    mockGetProviderLocations.mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve(THIRTY_SEVEN_STATIONS), 100)
        )
    );
    mockGetProviderQuotes.mockImplementation(async () => {
      inFlightQuotes += 1;
      peakInFlightQuotes = Math.max(peakInFlightQuotes, inFlightQuotes);
      try {
        return await makeDelayedDoorQuote(150);
      } finally {
        inFlightQuotes -= 1;
      }
    });

    const firstDiscovery = fetchCachedGiglNigeriaBenchmarkRates({
      merchantId: 'merchant-1',
      originCity: 'Ikeja',
      originState: 'Lagos',
      weightKg: 0.5,
      itemValueNgn: 420_000,
    });
    const secondDiscovery = fetchCachedGiglNigeriaBenchmarkRates({
      merchantId: 'merchant-1',
      originCity: 'Ikeja',
      originState: 'Lagos',
      weightKg: 0.8,
      itemValueNgn: 610_000,
    });

    await vi.advanceTimersByTimeAsync(2_000);
    const [firstRates, secondRates] = await Promise.all([
      firstDiscovery,
      secondDiscovery,
    ]);

    expect(mockGetProviderQuotes).toHaveBeenCalledTimes(86);
    expect(peakInFlightQuotes).toBeLessThanOrEqual(
      MAX_CONCURRENT_SCHEMA_GIGL_QUOTES
    );
    expect(firstRates).toEqual([
      {
        addressCountry: 'NG',
        price: 6500,
        currency: 'NGN',
        transitDaysMin: 1,
        transitDaysMax: 3,
      },
    ]);
    expect(secondRates).toEqual(firstRates);
  });

  it('aborts in-flight GIGL quote signals on wave timeout and rethrows without negatively caching deadline aborts', async () => {
    const observedSignals: AbortSignal[] = [];
    mockGetProviderLocations.mockResolvedValue(THIRTY_SEVEN_STATIONS);
    mockGetProviderQuotes.mockImplementation(
      (_provider: string, req: { signal?: AbortSignal }) => {
        if (req.signal) {
          observedSignals.push(req.signal);
        }
        return new Promise(() => undefined);
      }
    );

    const ratePromise = fetchCachedGiglNigeriaBenchmarkRates({
      merchantId: 'merchant-1',
      originCity: 'Ikeja',
      originState: 'Lagos',
      weightKg: 0.5,
      itemValueNgn: 420_000,
    });
    const rejectionAssertion = expect(ratePromise).rejects.toThrow(
      'GIGL schema shipping quote timeout'
    );

    await vi.advanceTimersByTimeAsync(8_500);
    await rejectionAssertion;
    expect(observedSignals).toHaveLength(6);
    expect(observedSignals.every((signal) => signal.aborted)).toBe(true);
    expect(mockCacheLife).not.toHaveBeenCalledWith(
      GIGL_OUTAGE_NEGATIVE_CACHE_LIFE
    );
  });

  it('completes 60 verified stations plus 6 GPS probes at realistic 600ms carrier latency within the 15s background budget', async () => {
    let inFlight = 0;
    let peakInFlight = 0;
    mockGetProviderLocations.mockResolvedValue([
      ...THIRTY_SEVEN_STATIONS,
      ...Array.from({ length: 23 }, (_, idx) => ({
        city: `Secondary-${idx + 1}`,
        state: 'Lagos',
        stationId: idx + 500,
      })),
    ]);
    mockGetProviderQuotes.mockImplementation(async () => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      try {
        return await makeDelayedDoorQuote(600);
      } finally {
        inFlight -= 1;
      }
    });

    const discovery = fetchCachedGiglNigeriaBenchmarkRates({
      merchantId: 'merchant-1',
      originCity: 'Ikeja',
      originState: 'Lagos',
      weightKg: 0.5,
      itemValueNgn: 420_000,
    });

    await vi.advanceTimersByTimeAsync(6_000);
    await expect(discovery).resolves.toEqual([
      {
        addressCountry: 'NG',
        price: 6500,
        currency: 'NGN',
        transitDaysMin: 1,
        transitDaysMax: 3,
      },
    ]);
    expect(mockGetProviderQuotes).toHaveBeenCalledTimes(66);
    expect(peakInFlight).toBeLessThanOrEqual(MAX_CONCURRENT_SCHEMA_GIGL_QUOTES);
  });

  it('completes cold cross-region dub1 -> GIGL discovery (~3.2s login+stations and ~3.2s quote waves across 51 probes) within the 35s detached after() budget', async () => {
    const thirtyFiveDirectStations = THIRTY_SEVEN_STATIONS.filter(
      (station) => station.state !== 'Kebbi' && station.state !== 'Yobe'
    );
    mockGetProviderLocations.mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve(thirtyFiveDirectStations), 3_200)
        )
    );
    mockGetProviderQuotes.mockImplementation(() =>
      makeDelayedDoorQuote(3_200, 13_500)
    );

    const discovery = fetchCachedGiglNigeriaBenchmarkRates({
      merchantId: 'merchant-dub1',
      originCity: 'Ikeja',
      originState: 'Lagos',
      weightKg: 1,
      itemValueNgn: 350_000,
    });

    await vi.advanceTimersByTimeAsync(20_000);
    await expect(discovery).resolves.toEqual([
      {
        addressCountry: 'NG',
        price: 13_500,
        currency: 'NGN',
        transitDaysMin: 1,
        transitDaysMax: 3,
      },
    ]);
    // 35 direct stations + 2 hub-served states (Kebbi, Yobe) + 6 remote GPS probes = 43 probes
    expect(mockGetProviderQuotes).toHaveBeenCalledTimes(43);
    expect(mockGetProviderLocations).toHaveBeenCalledWith(
      'GIGL',
      'NG',
      expect.objectContaining({
        signal: expect.any(AbortSignal),
        timeout: 8_000,
      })
    );
  });

  it('rethrows provider TimeoutError from getProviderLocations without negatively caching []', async () => {
    const providerTimeout = new Error('GIGL stations request timed out');
    providerTimeout.name = 'TimeoutError';
    mockGetProviderLocations.mockRejectedValue(providerTimeout);

    await expect(
      fetchCachedGiglNigeriaBenchmarkRates({
        merchantId: 'merchant-timeout',
        originCity: 'Ikeja',
        originState: 'Lagos',
        weightKg: 1,
        itemValueNgn: 350_000,
      })
    ).rejects.toThrow('GIGL stations request timed out');
    expect(mockCacheLife).not.toHaveBeenCalledWith(
      GIGL_OUTAGE_NEGATIVE_CACHE_LIFE
    );
  });
});
