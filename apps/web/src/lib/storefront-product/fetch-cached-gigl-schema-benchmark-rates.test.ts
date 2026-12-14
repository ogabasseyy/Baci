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
} from './fetch-cached-gigl-schema-benchmark-rates';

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

  it('scopes every fulfilled GIGL benchmark quote to its exact subdivision without claiming nationwide coverage', async () => {
    mockGetProviderQuotes
      .mockResolvedValueOnce([
        {
          id: 'q-la',
          provider: 'GIGL',
          serviceTier: 'GoStandard',
          carrierName: 'GIG Logistics',
          displayName: 'GIGL Door',
          estimatedDays: 2,
          minDays: 1,
          maxDays: 2,
          price: 4900,
          currency: 'NGN',
          pickupIncluded: true,
          insuranceIncluded: true,
          isStationPickup: false,
          expiresAt: new Date(),
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 'q-fc',
          provider: 'GIGL',
          serviceTier: 'GoStandard',
          carrierName: 'GIG Logistics',
          displayName: 'GIGL Door',
          estimatedDays: 3,
          minDays: 2,
          maxDays: 4,
          price: 7800,
          currency: 'NGN',
          pickupIncluded: true,
          insuranceIncluded: true,
          isStationPickup: false,
          expiresAt: new Date(),
        },
      ])
      .mockResolvedValueOnce([
        {
          id: 'q-kn',
          provider: 'GIGL',
          serviceTier: 'GoStandard',
          carrierName: 'GIG Logistics',
          displayName: 'GIGL Door',
          estimatedDays: 4,
          minDays: 2,
          maxDays: 5,
          price: 8900,
          currency: 'NGN',
          pickupIncluded: true,
          insuranceIncluded: true,
          isStationPickup: false,
          expiresAt: new Date(),
        },
      ]);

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
        addressRegion: 'LA',
        price: 4900,
        currency: 'NGN',
        transitDaysMin: 1,
        transitDaysMax: 2,
      },
      {
        addressCountry: 'NG',
        addressRegion: 'FC',
        price: 7800,
        currency: 'NGN',
        transitDaysMin: 2,
        transitDaysMax: 4,
      },
      {
        addressCountry: 'NG',
        addressRegion: 'KN',
        price: 8900,
        currency: 'NGN',
        transitDaysMin: 2,
        transitDaysMax: 5,
      },
    ]);
  });

  it('throws on rejected or quoteProviderFailure-marked provider failures so Next.js use cache never caches empty outage results', async () => {
    mockGetProviderQuotes.mockRejectedValueOnce(new Error('GIGL timeout'));
    mockGetProviderQuotes.mockRejectedValueOnce(new Error('GIGL timeout'));
    mockGetProviderQuotes.mockRejectedValueOnce(new Error('GIGL timeout'));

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

    mockGetProviderQuotes
      .mockReset()
      .mockResolvedValueOnce([
        {
          id: 'q-la',
          provider: 'GIGL',
          serviceTier: 'GoStandard',
          carrierName: 'GIG Logistics',
          displayName: 'GIGL Door',
          estimatedDays: 2,
          minDays: 1,
          maxDays: 2,
          price: 4900,
          currency: 'NGN',
          pickupIncluded: true,
          insuranceIncluded: true,
          isStationPickup: false,
          expiresAt: new Date(),
        },
      ])
      .mockRejectedValueOnce(new Error('Abuja timeout'))
      .mockResolvedValueOnce(
        quoteProviderFailure.mark([], new Error('Kano outage'))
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
