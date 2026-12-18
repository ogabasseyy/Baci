import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantTrustProfile } from '@/lib/storefront-trust/merchant-trust-profile-types';

const {
  mockAfter,
  mockGetMerchantShippingRates,
  mockGetProviderLocations,
  mockGetProviderQuotes,
  mockIsGiglRuntimeConfigured,
} = vi.hoisted(() => ({
  mockAfter: vi.fn(),
  mockGetMerchantShippingRates: vi.fn(),
  mockGetProviderLocations: vi.fn(),
  mockGetProviderQuotes: vi.fn(),
  mockIsGiglRuntimeConfigured: vi.fn(),
}));

vi.mock('next/server', () => ({
  after: (...args: unknown[]) => mockAfter(...args),
}));

vi.mock('next/cache', () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));

vi.mock('@/lib/public-supabase-client', () => ({
  getPublicSupabaseClient: () => ({}),
}));

vi.mock('@/lib/shipping/merchant-rates/get-merchant-shipping-rates', () => ({
  getMerchantShippingRatesOrThrow: (...args: unknown[]) =>
    mockGetMerchantShippingRates(...args),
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
import { getCachedProductSchemaShipping } from './get-cached-product-schema-shipping';
import { resetGiglBenchmarkDiscoveryCacheForTests } from './run-gigl-benchmark-discovery';
import { merchantZoneSchemaWarming } from './run-merchant-zone-schema-lookup';

const calculatedTrustProfile: MerchantTrustProfile = {
  socialLinks: {},
  derivedLinks: {},
  shippingPolicy: {
    localRoute: '/shipping',
    regions: ['NG'],
    shippingFeeType: 'calculated',
    handlingDaysMin: 0,
    handlingDaysMax: 1,
    transitDaysMin: 1,
    transitDaysMax: 5,
  },
};

describe('getCachedProductSchemaShipping single-pass detached warming', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetGiglBenchmarkDiscoveryCacheForTests();
    merchantZoneSchemaWarming.resetForTests();
  });

  it('starts GIGL background warming in the same cold pass even when the merchant-zone lookup outlives the 150ms PDP deadline', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockIsGiglRuntimeConfigured.mockReturnValue(true);
      mockGetProviderLocations.mockResolvedValue(
        getSubdivisions('NG').map((subdivision, index) => ({
          city:
            subdivision.code === 'NG-FC'
              ? 'Abuja'
              : `${subdivision.name} Central`,
          state: subdivision.code === 'NG-FC' ? 'Abuja' : subdivision.name,
          stationId: index + 1,
        }))
      );
      mockGetProviderQuotes.mockResolvedValue([
        {
          id: 'q-door',
          provider: 'GIGL',
          serviceTier: 'GoStandard',
          carrierName: 'GIG Logistics',
          displayName: 'GIGL Door',
          estimatedDays: 3,
          minDays: 1,
          maxDays: 3,
          price: 6200,
          currency: 'NGN',
          pickupIncluded: true,
          insuranceIncluded: true,
          isStationPickup: false,
          expiresAt: new Date(),
        },
      ]);
      mockGetMerchantShippingRates.mockImplementation(
        () =>
          new Promise((resolve) => {
            setTimeout(
              () =>
                resolve({
                  zones: [],
                  locations: [],
                  rates: [],
                  enabledProviderCodes: ['GIGL'],
                }),
              250
            );
          })
      );

      const pdpDeadline = new AbortController();
      const coldRender = getCachedProductSchemaShipping({
        merchantId: 'merchant-slow-zone',
        country: 'NG',
        currency: 'NGN',
        merchantBusinessAddress: '2 Olaide Tomori St, Ikeja, Lagos',
        merchantStateCode: 'NG-LA',
        productPrice: 310000,
        weightKg: 0.5,
        trustProfile: calculatedTrustProfile,
        signal: pdpDeadline.signal,
      });

      await vi.advanceTimersByTimeAsync(150);
      pdpDeadline.abort();
      await expect(coldRender).resolves.toBeUndefined();
      // Expected 150ms caller-budget expiry must not emit failure warning spam
      expect(warn).not.toHaveBeenCalled();
      expect(mockGetProviderQuotes).not.toHaveBeenCalled();

      // Advance past the 250ms zone completion so the chained GIGL discovery runs in the same cold pass
      await vi.advanceTimersByTimeAsync(200);
      expect(mockGetProviderQuotes).toHaveBeenCalledTimes(43);
      // Single non-nested after() registration across the entire zone + GIGL pipeline
      expect(mockAfter).toHaveBeenCalledTimes(1);

      mockGetMerchantShippingRates.mockResolvedValue({
        zones: [],
        locations: [],
        rates: [],
        enabledProviderCodes: ['GIGL'],
      });
      mockGetProviderQuotes.mockClear();

      const secondRender = await getCachedProductSchemaShipping({
        merchantId: 'merchant-slow-zone',
        country: 'NG',
        currency: 'NGN',
        merchantBusinessAddress: '2 Olaide Tomori St, Ikeja, Lagos',
        merchantStateCode: 'NG-LA',
        productPrice: 310000,
        weightKg: 0.5,
        trustProfile: calculatedTrustProfile,
      });
      expect(secondRender).toMatchObject({
        '@type': 'OfferShippingDetails',
        shippingRate: { maxValue: 6200, currency: 'NGN' },
      });
      expect(mockGetProviderQuotes).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      vi.useRealTimers();
    }
  });
});
