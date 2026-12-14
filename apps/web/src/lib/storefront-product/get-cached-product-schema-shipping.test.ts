import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MerchantTrustProfile } from '@/lib/storefront-trust/merchant-trust-profile-types';

const {
  mockGetMerchantShippingRates,
  mockGetProviderQuotes,
  mockIsGiglRuntimeConfigured,
} = vi.hoisted(() => ({
  mockGetMerchantShippingRates: vi.fn(),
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
  getMerchantShippingRates: (...args: unknown[]) =>
    mockGetMerchantShippingRates(...args),
}));

vi.mock('@/lib/shipping/providers/gigl.constants', () => ({
  isGiglRuntimeConfigured: () => mockIsGiglRuntimeConfigured(),
}));

vi.mock('@/lib/shipping', () => ({
  shippingService: {
    getProviderQuotes: (...args: unknown[]) => mockGetProviderQuotes(...args),
  },
}));

import { getCachedProductSchemaShipping } from './get-cached-product-schema-shipping';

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

describe('getCachedProductSchemaShipping', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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

  it('prefers merchant-configured zone rates without calling GIGL API', async () => {
    mockGetMerchantShippingRates.mockResolvedValue({
      zones: [
        { id: 'zone-la', name: 'Lagos', isRestOfWorld: false, active: true },
      ],
      locations: [
        { zoneId: 'zone-la', countryCode: 'NG', subdivisionCode: 'NG-LA' },
      ],
      rates: [
        {
          id: 'rate-1',
          zoneId: 'zone-la',
          name: 'Lagos Door Delivery',
          kind: 'ship',
          currency: 'NGN',
          baseAmount: 4000,
          conditionType: 'always',
          minSubtotal: null,
          maxSubtotal: null,
          freeOverAmount: null,
          deliveryMinDays: 1,
          deliveryMaxDays: 2,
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
      trustProfile: calculatedTrustProfile,
    });

    expect(result).toMatchObject({
      '@type': 'OfferShippingDetails',
      shippingRate: { value: 4000, currency: 'NGN' },
      shippingDestination: { addressCountry: 'NG', addressRegion: 'LA' },
    });
    expect(mockGetProviderQuotes).not.toHaveBeenCalled();
  });

  it('resolves overlapping shipping zones with matchShippingZone precedence instead of rate order', async () => {
    mockGetMerchantShippingRates.mockResolvedValue({
      zones: [
        {
          id: 'zone-la-primary',
          name: 'Lagos Primary',
          isRestOfWorld: false,
          active: true,
        },
        {
          id: 'zone-la-duplicate',
          name: 'Lagos Duplicate',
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
          zoneId: 'zone-la-duplicate',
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
          id: 'rate-duplicate-cheaper',
          zoneId: 'zone-la-duplicate',
          name: 'Cheaper Duplicate Zone',
          kind: 'ship',
          currency: 'NGN',
          baseAmount: 3000,
          conditionType: 'always',
          minSubtotal: null,
          maxSubtotal: null,
          freeOverAmount: null,
          deliveryMinDays: 1,
          deliveryMaxDays: 2,
          pickupAddress: null,
          sortOrder: 0,
          active: true,
        },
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
      trustProfile: calculatedTrustProfile,
    });

    expect(result).toEqual([
      expect.objectContaining({
        shippingRate: {
          '@type': 'MonetaryAmount',
          value: 5000,
          currency: 'NGN',
        },
        shippingDestination: {
          '@type': 'DefinedRegion',
          addressCountry: 'NG',
          addressRegion: 'LA',
        },
      }),
      expect.objectContaining({
        shippingRate: {
          '@type': 'MonetaryAmount',
          value: 7500,
          currency: 'NGN',
        },
        shippingDestination: {
          '@type': 'DefinedRegion',
          addressCountry: 'NG',
        },
      }),
    ]);
    expect(mockGetProviderQuotes).not.toHaveBeenCalled();
  });

  it('does not call GIGL API when merchant has not enabled GIGL provider', async () => {
    mockIsGiglRuntimeConfigured.mockReturnValue(true);

    for (const enabledProviderCodes of [['TOPSHIP'], [], undefined] as const) {
      mockGetMerchantShippingRates.mockResolvedValueOnce({
        zones: [],
        locations: [],
        rates: [],
        enabledProviderCodes,
      });

      const result = await getCachedProductSchemaShipping({
        merchantId: 'merchant-1',
        country: 'NG',
        currency: 'NGN',
        trustProfile: calculatedTrustProfile,
      });

      expect(result).toBeUndefined();
    }

    expect(mockGetProviderQuotes).not.toHaveBeenCalled();
  });

  it('falls back to cached GIGL API benchmark quotes scoped by subdivision when checkout origin is known', async () => {
    mockGetMerchantShippingRates.mockResolvedValue({
      zones: [],
      locations: [],
      rates: [],
      enabledProviderCodes: ['GIGL'],
    });
    mockIsGiglRuntimeConfigured.mockReturnValue(true);
    mockGetProviderQuotes
      .mockResolvedValueOnce([
        {
          id: 'q-pickup',
          provider: 'GIGL',
          serviceTier: 'Station Pickup - GoStandard',
          carrierName: 'GIG Logistics',
          displayName: 'Station Pickup',
          estimatedDays: 1,
          minDays: 1,
          maxDays: 2,
          price: 2500,
          currency: 'NGN',
          pickupIncluded: false,
          insuranceIncluded: true,
          isStationPickup: true,
          expiresAt: new Date(),
        },
        {
          id: 'q-lagos-door',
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
          id: 'q-abuja-door',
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
          id: 'q-kano-door',
          provider: 'GIGL',
          serviceTier: 'GoStandard',
          carrierName: 'GIG Logistics',
          displayName: 'GIGL Door',
          estimatedDays: 3,
          minDays: 2,
          maxDays: 4,
          price: 8900,
          currency: 'NGN',
          pickupIncluded: true,
          insuranceIncluded: true,
          isStationPickup: false,
          expiresAt: new Date(),
        },
      ]);

    const result = await getCachedProductSchemaShipping({
      merchantId: 'merchant-1',
      country: 'NG',
      currency: 'NGN',
      merchantBusinessAddress: '2 Olaide Tomori St, Ikeja, Lagos',
      merchantBusinessName: 'Ogabassey',
      productPrice: 397_727.28,
      weightKg: 0.4,
      trustProfile: calculatedTrustProfile,
    });

    expect(result).toEqual([
      expect.objectContaining({
        shippingRate: {
          '@type': 'MonetaryAmount',
          value: 4900,
          currency: 'NGN',
        },
        shippingDestination: {
          '@type': 'DefinedRegion',
          addressCountry: 'NG',
          addressRegion: 'LA',
        },
      }),
      expect.objectContaining({
        shippingRate: {
          '@type': 'MonetaryAmount',
          value: 7800,
          currency: 'NGN',
        },
        shippingDestination: {
          '@type': 'DefinedRegion',
          addressCountry: 'NG',
          addressRegion: 'FC',
        },
      }),
      expect.objectContaining({
        shippingRate: {
          '@type': 'MonetaryAmount',
          value: 8900,
          currency: 'NGN',
        },
        shippingDestination: {
          '@type': 'DefinedRegion',
          addressCountry: 'NG',
          addressRegion: 'KN',
        },
      }),
    ]);
  });

  it('skips GIGL benchmark quotes when merchant origin is missing or parcel exceeds 30 kg', async () => {
    mockGetMerchantShippingRates.mockResolvedValue({
      zones: [],
      locations: [],
      rates: [],
      enabledProviderCodes: ['GIGL'],
    });
    mockIsGiglRuntimeConfigured.mockReturnValue(true);

    const missingOrigin = await getCachedProductSchemaShipping({
      merchantId: 'merchant-1',
      country: 'NG',
      currency: 'NGN',
      productPrice: 250000,
      weightKg: 1,
      trustProfile: calculatedTrustProfile,
    });
    expect(missingOrigin).toBeUndefined();

    const overweight = await getCachedProductSchemaShipping({
      merchantId: 'merchant-1',
      country: 'NG',
      currency: 'NGN',
      merchantBusinessAddress: '2 Olaide Tomori St, Ikeja, Lagos',
      productPrice: 250000,
      weightKg: 42,
      trustProfile: calculatedTrustProfile,
    });
    expect(overweight).toBeUndefined();
    expect(mockGetProviderQuotes).not.toHaveBeenCalled();
  });

  it('fails soft to undefined when GIGL quotes fail or are unconfigured', async () => {
    mockGetMerchantShippingRates.mockResolvedValue({
      zones: [],
      locations: [],
      rates: [],
      enabledProviderCodes: ['GIGL'],
    });
    mockIsGiglRuntimeConfigured.mockReturnValue(true);
    mockGetProviderQuotes.mockRejectedValue(new Error('GIGL offline'));

    const result = await getCachedProductSchemaShipping({
      merchantId: 'merchant-1',
      country: 'NG',
      currency: 'NGN',
      merchantBusinessAddress: '2 Olaide Tomori St, Ikeja, Lagos',
      trustProfile: calculatedTrustProfile,
    });

    expect(result).toBeUndefined();
  });
});
