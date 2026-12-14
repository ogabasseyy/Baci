import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetProviderQuotes, mockIsGiglRuntimeConfigured } = vi.hoisted(
  () => ({
    mockGetProviderQuotes: vi.fn(),
    mockIsGiglRuntimeConfigured: vi.fn(),
  })
);

vi.mock('next/cache', () => ({
  cacheLife: vi.fn(),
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
  bucketItemValueNgn,
  bucketWeightKg,
  fetchCachedGiglNigeriaBenchmarkRates,
  GIGL_NIGERIA_BENCHMARK_DESTINATIONS,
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

  it('buckets valid weights and rejects out-of-range parcels above 30 kg', () => {
    expect(bucketWeightKg(undefined)).toBe(1);
    expect(bucketWeightKg(null)).toBe(1);
    expect(bucketWeightKg(0.4)).toBe(1);
    expect(bucketWeightKg(2.2)).toBe(3);
    expect(bucketWeightKg(30)).toBe(30);
    expect(bucketWeightKg(30.1)).toBeNull();
    expect(bucketWeightKg(-1)).toBeNull();
  });

  it('buckets valid item values and rejects missing or >5,000,000 NGN values', () => {
    expect(bucketItemValueNgn(undefined)).toBeNull();
    expect(bucketItemValueNgn(null)).toBeNull();
    expect(bucketItemValueNgn(0)).toBeNull();
    expect(bucketItemValueNgn(25_000)).toBe(100_000);
    expect(bucketItemValueNgn(397_727.28)).toBe(400_000);
    expect(bucketItemValueNgn(5_000_000)).toBe(5_000_000);
    expect(bucketItemValueNgn(5_500_000)).toBeNull();
  });

  it('emits a single country-level NG rate when all six Nigerian geopolitical zones share an identical price and transit window', async () => {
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
      weightBucketKg: 1,
      valueBucketNgn: 400_000,
    });

    expect(rates).toEqual([
      {
        addressCountry: 'NG',
        price: 6500,
        currency: 'NGN',
        transitDaysMin: 1,
        transitDaysMax: 3,
      },
    ]);
    expect(rates[0]).not.toHaveProperty('addressRegion');
  });

  it('omits country-level NG rate rather than synthesizing a hybrid price/window pair when geopolitical zones diverge or lack a door quote', async () => {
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
        weightBucketKg: 1,
        valueBucketNgn: 400_000,
      })
    ).toEqual([]);

    mockGetProviderQuotes
      .mockResolvedValueOnce([makeDoorQuote('q-la', 6500)])
      .mockResolvedValueOnce([makeDoorQuote('q-fc', 6500)])
      .mockResolvedValueOnce([makeDoorQuote('q-kn', 6500)])
      .mockResolvedValueOnce([makeDoorQuote('q-ph', 6500)])
      .mockResolvedValueOnce([makeDoorQuote('q-en', 6500)])
      .mockResolvedValueOnce([]);

    expect(
      await fetchCachedGiglNigeriaBenchmarkRates({
        originAddress: '2 Olaide Tomori St, Ikeja, Lagos',
        originCity: 'Ikeja',
        originState: 'Lagos',
        weightBucketKg: 1,
        valueBucketNgn: 400_000,
      })
    ).toEqual([]);
  });

  it('throws on rejected or quoteProviderFailure-marked provider failures so Next.js use cache never caches outage results', async () => {
    mockGetProviderQuotes.mockRejectedValue(new Error('GIGL timeout'));

    await expect(
      fetchCachedGiglNigeriaBenchmarkRates({
        originAddress: '2 Olaide Tomori St, Ikeja, Lagos',
        originCity: 'Ikeja',
        originState: 'Lagos',
        weightBucketKg: 1,
        valueBucketNgn: 400_000,
      })
    ).rejects.toThrow('GIGL schema shipping benchmark quotes unavailable');

    mockGetProviderQuotes.mockImplementation(async () =>
      quoteProviderFailure.mark([], new Error('login unavailable'))
    );

    await expect(
      fetchCachedGiglNigeriaBenchmarkRates({
        originAddress: '2 Olaide Tomori St, Ikeja, Lagos',
        originCity: 'Ikeja',
        originState: 'Lagos',
        weightBucketKg: 1,
        valueBucketNgn: 400_000,
      })
    ).rejects.toThrow('GIGL schema shipping benchmark quotes unavailable');
  });
});
