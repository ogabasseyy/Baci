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

import { getSubdivisions } from '@/lib/shipping/merchant-rates/subdivisions';
import { getCachedProductSchemaShipping } from './get-cached-product-schema-shipping';

const FULL_NG_STATIONS = getSubdivisions('NG').map((subdivision, index) => ({
  city: subdivision.code === 'NG-FC' ? 'Abuja' : `${subdivision.name} Central`,
  state: subdivision.code === 'NG-FC' ? 'Abuja' : subdivision.name,
  stationId: index + 1,
}));

const calculatedTrustProfile = {
  shippingPolicy: {
    shippingFeeType: 'calculated',
    regions: ['NG'],
    handlingDaysMin: 0,
    handlingDaysMax: 1,
    transitDaysMin: 1,
    transitDaysMax: 5,
  },
  socialLinks: {},
  derivedLinks: {},
} as MerchantTrustProfile;

describe('getCachedProductSchemaShipping — cross-country zone isolation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('does not block NG GIGL fallback when merchant only configured US shipping zones', async () => {
    mockIsGiglRuntimeConfigured.mockReturnValue(true);
    mockGetMerchantShippingRates.mockResolvedValue({
      enabledProviderCodes: ['GIGL'],
      zones: [
        { id: 'zone-us', name: 'US Only', isRestOfWorld: false, active: true },
      ],
      locations: [
        { zoneId: 'zone-us', countryCode: 'US', subdivisionCode: null },
      ],
      rates: [
        {
          id: 'rate-us-ngn',
          zoneId: 'zone-us',
          name: 'US Express',
          kind: 'ship',
          currency: 'NGN',
          baseAmount: 25000,
          conditionType: 'always',
          minSubtotal: null,
          maxSubtotal: null,
          freeOverAmount: null,
          deliveryMinDays: 3,
          deliveryMaxDays: 7,
          pickupAddress: null,
          sortOrder: 0,
          active: true,
        },
      ],
    });
    mockGetProviderLocations.mockResolvedValue(FULL_NG_STATIONS);
    mockGetProviderQuotes.mockResolvedValue([
      {
        id: 'gigl-1',
        provider: 'GIGL',
        serviceTier: 'GoStandard',
        carrierName: 'GIG Logistics',
        displayName: 'GIGL Door',
        estimatedDays: 3,
        minDays: 1,
        maxDays: 3,
        price: 5500,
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
      merchantRegisteredAddress: {
        city: 'Ikeja',
        state: 'Lagos',
        country: 'NG',
      },
      productPrice: 250000,
      weightKg: 0.5,
      trustProfile: calculatedTrustProfile,
    });

    expect(result).toMatchObject({
      '@type': 'OfferShippingDetails',
      shippingRate: { maxValue: 5500, currency: 'NGN' },
      shippingDestination: { addressCountry: 'NG' },
    });
  });
});
