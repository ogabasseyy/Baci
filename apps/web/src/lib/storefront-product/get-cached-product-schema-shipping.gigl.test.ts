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

describe('getCachedProductSchemaShipping GIGL fallback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsGiglRuntimeConfigured.mockReturnValue(true);
    mockGetProviderLocations.mockResolvedValue(FULL_NG_STATIONS);
  });

  it('does not call GIGL API when merchant has not enabled GIGL provider', async () => {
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
        merchantBusinessAddress: '2 Olaide Tomori St, Ikeja, Lagos',
        trustProfile: calculatedTrustProfile,
      });

      expect(result).toBeUndefined();
    }

    expect(mockGetProviderQuotes).not.toHaveBeenCalled();
  });

  it('uses GIGL with exact price and weight when no custom merchant ship rates exist, and does NOT fall through when non-uniform merchant zones exist', async () => {
    mockGetMerchantShippingRates.mockResolvedValueOnce({
      zones: [
        { id: 'zone-la', name: 'Lagos', isRestOfWorld: false, active: true },
      ],
      locations: [
        { zoneId: 'zone-la', countryCode: 'NG', subdivisionCode: 'NG-LA' },
      ],
      rates: [
        {
          id: 'rate-la',
          zoneId: 'zone-la',
          name: 'Lagos Only',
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
      enabledProviderCodes: ['GIGL'],
    });

    const nonUniformMerchantResult = await getCachedProductSchemaShipping({
      merchantId: 'merchant-1',
      country: 'NG',
      currency: 'NGN',
      merchantBusinessAddress: '2 Olaide Tomori St, Ikeja, Lagos',
      productPrice: 390_500,
      weightKg: 0.4,
      trustProfile: calculatedTrustProfile,
    });
    expect(nonUniformMerchantResult).toBeUndefined();
    expect(mockGetProviderQuotes).not.toHaveBeenCalled();

    mockGetMerchantShippingRates.mockResolvedValueOnce({
      zones: [],
      locations: [],
      rates: [],
      enabledProviderCodes: ['GIGL'],
    });
    mockGetProviderQuotes.mockResolvedValue([makeDoorQuote('q-1', 6500, 1, 3)]);

    const result = await getCachedProductSchemaShipping({
      merchantId: 'merchant-1',
      country: 'NG',
      currency: 'NGN',
      merchantBusinessAddress: '2 Olaide Tomori St, Ikeja, Lagos',
      productPrice: 390_500,
      weightKg: 0.4,
      trustProfile: calculatedTrustProfile,
    });

    expect(mockGetProviderQuotes).toHaveBeenCalledTimes(43);
    expect(mockGetProviderQuotes).toHaveBeenCalledWith(
      'GIGL',
      expect.objectContaining({
        standardDoorOnly: true,
        sender: expect.objectContaining({
          name: '',
          phone: '',
          address: '',
          city: 'Ikeja',
          state: 'Lagos',
        }),
        receiver: expect.objectContaining({
          name: '',
          phone: '',
          address: '',
        }),
        items: [expect.objectContaining({ weight: 0.4, value: 390_500 })],
        signal: expect.any(AbortSignal),
      })
    );
    expect(result).toMatchObject({
      '@type': 'OfferShippingDetails',
      shippingRate: {
        '@type': 'MonetaryAmount',
        value: 6500,
        currency: 'NGN',
      },
      shippingDestination: {
        '@type': 'DefinedRegion',
        addressCountry: 'NG',
      },
    });
  });

  it('skips GIGL quotes when merchant origin is missing, variant prices span a range, parcel exceeds 30 kg, or provider fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockGetMerchantShippingRates.mockResolvedValue({
        zones: [],
        locations: [],
        rates: [],
        enabledProviderCodes: ['GIGL'],
      });

      await expect(
        getCachedProductSchemaShipping({
          merchantId: 'merchant-1',
          country: 'NG',
          currency: 'NGN',
          productPrice: 250000,
          weightKg: 1,
          trustProfile: calculatedTrustProfile,
        })
      ).resolves.toBeUndefined();

      await expect(
        getCachedProductSchemaShipping({
          merchantId: 'merchant-1',
          country: 'NG',
          currency: 'NGN',
          merchantBusinessAddress: '2 Olaide Tomori St, Ikeja, Lagos',
          minProductPrice: 390_500,
          maxProductPrice: 520_000,
          weightKg: 0.4,
          trustProfile: calculatedTrustProfile,
        })
      ).resolves.toBeUndefined();

      await expect(
        getCachedProductSchemaShipping({
          merchantId: 'merchant-1',
          country: 'NG',
          currency: 'NGN',
          merchantBusinessAddress: '2 Olaide Tomori St, Ikeja, Lagos',
          productPrice: 390_500,
          minWeightKg: 0.4,
          maxWeightKg: 2.0,
          trustProfile: calculatedTrustProfile,
        })
      ).resolves.toBeUndefined();

      await expect(
        getCachedProductSchemaShipping({
          merchantId: 'merchant-1',
          country: 'NG',
          currency: 'NGN',
          merchantBusinessAddress: '2 Olaide Tomori St, Ikeja, Lagos',
          productPrice: 250000,
          weightKg: 42,
          trustProfile: calculatedTrustProfile,
        })
      ).resolves.toBeUndefined();
      expect(mockGetProviderQuotes).not.toHaveBeenCalled();

      mockGetProviderQuotes.mockRejectedValue(new Error('GIGL offline'));
      await expect(
        getCachedProductSchemaShipping({
          merchantId: 'merchant-1',
          country: 'NG',
          currency: 'NGN',
          merchantBusinessAddress: '2 Olaide Tomori St, Ikeja, Lagos',
          productPrice: 250000,
          trustProfile: calculatedTrustProfile,
        })
      ).resolves.toBeUndefined();
    } finally {
      warn.mockRestore();
    }
  });
});
