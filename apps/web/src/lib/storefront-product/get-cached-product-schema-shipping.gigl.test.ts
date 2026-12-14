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

function makeDoorQuote(id: string, price: number, minDays = 1, maxDays = 2) {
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

  it('falls through to GIGL quotes when merchant zone rates lack valid delivery windows', async () => {
    mockGetMerchantShippingRates.mockResolvedValue({
      zones: [
        { id: 'zone-la', name: 'Lagos', isRestOfWorld: false, active: true },
      ],
      locations: [
        { zoneId: 'zone-la', countryCode: 'NG', subdivisionCode: 'NG-LA' },
      ],
      rates: [
        {
          id: 'rate-no-days',
          zoneId: 'zone-la',
          name: 'Lagos Delivery',
          kind: 'ship',
          currency: 'NGN',
          baseAmount: 4000,
          conditionType: 'always',
          minSubtotal: null,
          maxSubtotal: null,
          freeOverAmount: null,
          deliveryMinDays: null,
          deliveryMaxDays: null,
          pickupAddress: null,
          sortOrder: 0,
          active: true,
        },
      ],
      enabledProviderCodes: ['GIGL'],
    });
    mockGetProviderQuotes
      .mockResolvedValueOnce([makeDoorQuote('q-la', 4900)])
      .mockResolvedValueOnce([makeDoorQuote('q-fc', 7800, 2, 4)])
      .mockResolvedValueOnce([makeDoorQuote('q-kn', 8900, 2, 5)]);

    const result = await getCachedProductSchemaShipping({
      merchantId: 'merchant-1',
      country: 'NG',
      currency: 'NGN',
      merchantBusinessAddress: '2 Olaide Tomori St, Ikeja, Lagos',
      productPrice: 300000,
      trustProfile: {
        socialLinks: {},
        derivedLinks: {},
        shippingPolicy: {
          localRoute: '/shipping',
          regions: ['NG'],
          shippingFeeType: 'calculated',
          handlingDaysMin: 0,
          handlingDaysMax: 1,
        },
      },
    });

    expect(mockGetProviderQuotes).toHaveBeenCalledTimes(3);
    expect(result).toEqual(
      expect.arrayContaining([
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
      ])
    );
  });

  it('skips GIGL benchmark quotes when merchant origin is missing, product price is unknown, parcel exceeds 30 kg, or provider fails', async () => {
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
  });
});
