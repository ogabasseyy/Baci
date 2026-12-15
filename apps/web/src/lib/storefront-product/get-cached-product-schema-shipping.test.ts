import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantTrustProfile } from '@/lib/storefront-trust/merchant-trust-profile-types';

const {
  mockGetMerchantShippingRates,
  mockGetProviderLocations,
  mockGetProviderQuotes,
  mockIsGiglRuntimeConfigured,
} = vi.hoisted(() => ({
  mockGetMerchantShippingRates: vi.fn(),
  mockGetProviderLocations: vi.fn(),
  mockGetProviderQuotes: vi.fn(),
  mockIsGiglRuntimeConfigured: vi.fn(),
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

import { getCachedProductSchemaShipping } from './get-cached-product-schema-shipping';
import { resetGiglBenchmarkDiscoveryCacheForTests } from './run-gigl-benchmark-discovery';
import { merchantZoneSchemaWarming } from './run-merchant-zone-schema-lookup';

const calculatedShippingPolicy = {
  localRoute: '/shipping' as const,
  regions: ['NG'],
  shippingFeeType: 'calculated' as const,
  handlingDaysMin: 0,
  handlingDaysMax: 1,
  transitDaysMin: 1,
  transitDaysMax: 5,
};

const calculatedTrustProfile: MerchantTrustProfile = {
  socialLinks: {},
  derivedLinks: {},
  shippingPolicy: calculatedShippingPolicy,
};

describe('getCachedProductSchemaShipping merchant zones', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetGiglBenchmarkDiscoveryCacheForTests();
    merchantZoneSchemaWarming.resetForTests();
    mockGetMerchantShippingRates.mockResolvedValue({
      zones: [],
      locations: [],
      rates: [],
    });
    mockIsGiglRuntimeConfigured.mockReturnValue(false);
  });

  it('returns undefined for free shipping policies handled synchronously', async () => {
    const result = await getCachedProductSchemaShipping({
      merchantId: 'merchant-1',
      country: 'NG',
      currency: 'NGN',
      trustProfile: {
        ...calculatedTrustProfile,
        shippingPolicy: {
          ...calculatedShippingPolicy,
          shippingFeeType: 'free',
        },
      },
    });

    expect(result).toBeUndefined();
    expect(mockGetMerchantShippingRates).not.toHaveBeenCalled();
  });

  it('prefers merchant-configured country-wide zone rates without calling GIGL API', async () => {
    mockGetMerchantShippingRates.mockResolvedValue({
      zones: [
        { id: 'zone-ng', name: 'Nigeria', isRestOfWorld: false, active: true },
      ],
      locations: [
        { zoneId: 'zone-ng', countryCode: 'NG', subdivisionCode: null },
      ],
      rates: [
        {
          id: 'rate-1',
          zoneId: 'zone-ng',
          name: 'Nigeria Door Delivery',
          kind: 'ship',
          currency: 'NGN',
          baseAmount: 5500,
          conditionType: 'always',
          minSubtotal: null,
          maxSubtotal: null,
          freeOverAmount: null,
          deliveryMinDays: 1,
          deliveryMaxDays: 3,
          pickupAddress: null,
          sortOrder: 0,
          active: true,
        },
      ],
    });

    const result = await getCachedProductSchemaShipping({
      merchantId: 'merchant-1',
      country: 'NG',
      currency: 'NGN',
      productPrice: 250000,
      trustProfile: calculatedTrustProfile,
    });

    expect(result).toMatchObject({
      '@type': 'OfferShippingDetails',
      shippingRate: { value: 5500, currency: 'NGN' },
      shippingDestination: { addressCountry: 'NG' },
    });
    expect(
      (result as { shippingDestination?: Record<string, unknown> })
        ?.shippingDestination
    ).not.toHaveProperty('addressRegion');
    expect(mockGetProviderQuotes).not.toHaveBeenCalled();
  });

  it('omits country-level NG OfferShippingDetails when overlapping subdivision and nationwide zones differ in price or delivery window', async () => {
    mockGetMerchantShippingRates.mockResolvedValue({
      zones: [
        {
          id: 'zone-la-primary',
          name: 'Lagos Primary',
          isRestOfWorld: false,
          active: true,
        },
        {
          id: 'zone-ng-nationwide',
          name: 'Nigeria Nationwide',
          isRestOfWorld: false,
          active: true,
        },
      ],
      locations: [
        {
          zoneId: 'zone-la-primary',
          countryCode: 'NG',
          subdivisionCode: 'NG-LA',
        },
        {
          zoneId: 'zone-ng-nationwide',
          countryCode: 'NG',
          subdivisionCode: null,
        },
      ],
      rates: [
        {
          id: 'rate-primary-winner',
          zoneId: 'zone-la-primary',
          name: 'Winning Lagos Zone',
          kind: 'ship',
          currency: 'NGN',
          baseAmount: 5000,
          conditionType: 'always',
          minSubtotal: null,
          maxSubtotal: null,
          freeOverAmount: null,
          deliveryMinDays: 1,
          deliveryMaxDays: 2,
          pickupAddress: null,
          sortOrder: 10,
          active: true,
        },
        {
          id: 'rate-ng-nationwide',
          zoneId: 'zone-ng-nationwide',
          name: 'Nationwide Delivery',
          kind: 'ship',
          currency: 'NGN',
          baseAmount: 7500,
          conditionType: 'always',
          minSubtotal: null,
          maxSubtotal: null,
          freeOverAmount: null,
          deliveryMinDays: 2,
          deliveryMaxDays: 5,
          pickupAddress: null,
          sortOrder: 0,
          active: true,
        },
      ],
    });

    const result = await getCachedProductSchemaShipping({
      merchantId: 'merchant-1',
      country: 'NG',
      currency: 'NGN',
      productPrice: 250000,
      trustProfile: calculatedTrustProfile,
    });

    expect(result).toBeUndefined();
    expect(mockGetProviderQuotes).not.toHaveBeenCalled();
  });

  it('omits GIGL OfferShippingDetails without quoting when parcel weight is unknown', async () => {
    mockIsGiglRuntimeConfigured.mockReturnValue(true);
    mockGetMerchantShippingRates.mockResolvedValue({
      zones: [],
      locations: [],
      rates: [],
      enabledProviderCodes: ['GIGL'],
    });

    const result = await getCachedProductSchemaShipping({
      merchantId: 'merchant-1',
      country: 'NG',
      currency: 'NGN',
      merchantBusinessAddress: '2 Olaide Tomori St, Ikeja, Lagos',
      merchantStateCode: 'NG-LA',
      productPrice: 250000,
      weightKg: null,
      trustProfile: calculatedTrustProfile,
    });

    expect(result).toBeUndefined();
    expect(mockGetProviderQuotes).not.toHaveBeenCalled();
  });

  it('bounds a hung merchant zone rates lookup with an 800ms timeout and returns undefined cleanly', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockGetMerchantShippingRates.mockImplementation(
        () => new Promise<never>(() => {})
      );

      const pending = getCachedProductSchemaShipping({
        merchantId: 'merchant-1',
        country: 'NG',
        currency: 'NGN',
        productPrice: 250000,
        trustProfile: calculatedTrustProfile,
      });
      await vi.advanceTimersByTimeAsync(850);

      await expect(pending).resolves.toBeUndefined();
    } finally {
      warn.mockRestore();
      vi.useRealTimers();
    }
  });
});
