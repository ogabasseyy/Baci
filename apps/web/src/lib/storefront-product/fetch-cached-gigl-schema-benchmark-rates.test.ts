import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockCacheLife, mockGetProviderQuotes, mockIsGiglRuntimeConfigured } =
  vi.hoisted(() => ({
    mockCacheLife: vi.fn(),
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
    getProviderQuotes: (...args: unknown[]) => mockGetProviderQuotes(...args),
  },
}));

import { quoteProviderFailure } from '@/lib/shipping/quote-provider-failure';
import {
  fetchCachedGiglNigeriaBenchmarkRates,
  GIGL_NIGERIA_BENCHMARK_DESTINATIONS,
  resolveExactGiglItemValueNgn,
  resolveExactGiglWeightKg,
} from './fetch-cached-gigl-schema-benchmark-rates';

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
  });

  it('preserves exact parcel weights without rounding up to whole-kg buckets and rejects >30 kg', () => {
    expect(resolveExactGiglWeightKg(undefined)).toBe(1);
    expect(resolveExactGiglWeightKg(null)).toBe(1);
    expect(resolveExactGiglWeightKg(0.4)).toBe(0.4);
    expect(resolveExactGiglWeightKg(2.25)).toBe(2.25);
    expect(resolveExactGiglWeightKg(30)).toBe(30);
    expect(resolveExactGiglWeightKg(30.1)).toBeNull();
    expect(resolveExactGiglWeightKg(-1)).toBeNull();
  });

  it('preserves exact item values without rounding up to 100k tiers and rejects >5,000,000 NGN', () => {
    expect(resolveExactGiglItemValueNgn(undefined)).toBeNull();
    expect(resolveExactGiglItemValueNgn(null)).toBeNull();
    expect(resolveExactGiglItemValueNgn(0)).toBeNull();
    expect(resolveExactGiglItemValueNgn(390_500)).toBe(390_500);
    expect(resolveExactGiglItemValueNgn(397_727.28)).toBe(397_727.28);
    expect(resolveExactGiglItemValueNgn(5_000_000)).toBe(5_000_000);
    expect(resolveExactGiglItemValueNgn(5_500_000)).toBeNull();
  });

  it('quotes GIGL with exact weight and price and emits a country-level NG rate with hourly cache when all six zones match', async () => {
    expect(GIGL_NIGERIA_BENCHMARK_DESTINATIONS).toHaveLength(6);
    for (let index = 0; index < 6; index++) {
      mockGetProviderQuotes.mockResolvedValueOnce([
        makeDoorQuote(`q-${index}`, 6500, 1, 3),
      ]);
    }

    const rates = await fetchCachedGiglNigeriaBenchmarkRates({
      originAddress: '2 Olaide Tomori St, Ikeja, Lagos',
      originCity: 'Ikeja',
      originState: 'Lagos',
      weightKg: 0.4,
      itemValueNgn: 390_500,
    });

    expect(mockGetProviderQuotes).toHaveBeenCalledWith(
      'GIGL',
      expect.objectContaining({
        items: [
          expect.objectContaining({
            weight: 0.4,
            value: 390_500,
          }),
        ],
      })
    );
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

  it('omits country-level NG rate when geopolitical zones diverge or lack a door quote', async () => {
    mockGetProviderQuotes
      .mockResolvedValueOnce([makeDoorQuote('q-la', 4900, 1, 2)])
      .mockResolvedValueOnce([makeDoorQuote('q-fc', 7800, 2, 4)])
      .mockResolvedValueOnce([makeDoorQuote('q-kn', 8900, 2, 5)])
      .mockResolvedValueOnce([makeDoorQuote('q-ph', 7400, 2, 4)])
      .mockResolvedValueOnce([makeDoorQuote('q-en', 7200, 2, 4)])
      .mockResolvedValueOnce([makeDoorQuote('q-md', 9800, 2, 5)]);

    expect(
      await fetchCachedGiglNigeriaBenchmarkRates({
        originAddress: '2 Olaide Tomori St, Ikeja, Lagos',
        originCity: 'Ikeja',
        originState: 'Lagos',
        weightKg: 0.4,
        itemValueNgn: 390_500,
      })
    ).toEqual([]);
  });

  it('uses a short-lived 3-minute negative cache instead of hourly caching or uncached per-request storms on provider failures', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockGetProviderQuotes.mockRejectedValue(new Error('GIGL timeout'));

      await expect(
        fetchCachedGiglNigeriaBenchmarkRates({
          originAddress: '2 Olaide Tomori St, Ikeja, Lagos',
          originCity: 'Ikeja',
          originState: 'Lagos',
          weightKg: 0.4,
          itemValueNgn: 390_500,
        })
      ).resolves.toEqual([]);
      expect(mockCacheLife).toHaveBeenLastCalledWith({
        stale: 60,
        revalidate: 60,
        expire: 180,
      });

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
      expect(mockCacheLife).toHaveBeenLastCalledWith({
        stale: 60,
        revalidate: 60,
        expire: 180,
      });
    } finally {
      warn.mockRestore();
    }
  });
});
