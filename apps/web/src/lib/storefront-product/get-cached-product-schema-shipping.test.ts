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
  getMerchantShippingRatesOrThrow: (...args: unknown[]) =>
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

describe('getCachedProductSchemaShipping merchant zones', () => {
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
      productPrice: 250000,
      trustProfile: calculatedTrustProfile,
    });

    expect(result).toMatchObject({
      '@type': 'OfferShippingDetails',
      shippingRate: { value: 4000, currency: 'NGN' },
      shippingDestination: { addressCountry: 'NG', addressRegion: 'LA' },
    });
    expect(mockGetProviderQuotes).not.toHaveBeenCalled();
  });

  it('resolves overlapping shipping zones into non-overlapping subdivisions with matchShippingZone precedence', async () => {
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
      productPrice: 250000,
      trustProfile: calculatedTrustProfile,
    });

    expect(Array.isArray(result)).toBe(true);
    const details = Array.isArray(result) ? result : [];
    expect(
      details.some(
        (entry) =>
          typeof entry === 'object' &&
          'shippingDestination' in entry &&
          entry.shippingDestination &&
          typeof entry.shippingDestination === 'object' &&
          !('addressRegion' in entry.shippingDestination)
      )
    ).toBe(false);
    expect(details).toEqual(
      expect.arrayContaining([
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
            addressRegion: 'KN',
          },
        }),
      ])
    );
    expect(mockGetProviderQuotes).not.toHaveBeenCalled();
  });
});
