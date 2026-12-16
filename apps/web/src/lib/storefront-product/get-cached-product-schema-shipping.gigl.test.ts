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
import { resetGiglBenchmarkDiscoveryCacheForTests } from './run-gigl-benchmark-discovery';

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

const baseGiglInput = {
  merchantId: 'merchant-1',
  country: 'NG',
  currency: 'NGN',
  merchantBusinessAddress: '2 Olaide Tomori St, Ikeja, Lagos',
  trustProfile: calculatedTrustProfile,
} as const;

describe('getCachedProductSchemaShipping GIGL fallback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetGiglBenchmarkDiscoveryCacheForTests();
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

      await expect(
        getCachedProductSchemaShipping(baseGiglInput)
      ).resolves.toBeUndefined();
    }
    expect(mockGetProviderQuotes).not.toHaveBeenCalled();
  });

  it('ceiling-quantizes GIGL weight/value tiers for shared catalog caching, emits value on exact tier hits and maxValue when quantized upward, and never falls through custom zones', async () => {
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
      ...baseGiglInput,
      productPrice: 390_500,
      weightKg: 0.4,
    });
    expect(nonUniformMerchantResult).toBeUndefined();
    expect(mockGetProviderQuotes).not.toHaveBeenCalled();

    mockGetMerchantShippingRates.mockResolvedValue({
      zones: [],
      locations: [],
      rates: [],
      enabledProviderCodes: ['GIGL'],
    });
    mockGetProviderQuotes.mockResolvedValue([makeDoorQuote('q-1', 6500, 1, 3)]);

    const quantizedResult = await getCachedProductSchemaShipping({
      ...baseGiglInput,
      productPrice: 390_500,
      weightKg: 0.4,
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
        items: [expect.objectContaining({ weight: 0.5, value: 500_000 })],
        signal: expect.any(AbortSignal),
      })
    );
    expect(quantizedResult).toMatchObject({
      '@type': 'OfferShippingDetails',
      shippingRate: {
        '@type': 'MonetaryAmount',
        maxValue: 6500,
        currency: 'NGN',
      },
      shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'NG' },
    });

    mockGetProviderQuotes.mockClear();
    const sharedBucketResult = await getCachedProductSchemaShipping({
      ...baseGiglInput,
      productPrice: 480_000,
      weightKg: 0.45,
    });
    expect(mockGetProviderQuotes).not.toHaveBeenCalled();
    expect(sharedBucketResult).toMatchObject({
      shippingRate: { maxValue: 6500, currency: 'NGN' },
    });

    const exactBoundaryResult = await getCachedProductSchemaShipping({
      ...baseGiglInput,
      productPrice: 500_000,
      weightKg: 1,
    });
    expect(exactBoundaryResult).toMatchObject({
      shippingRate: {
        '@type': 'MonetaryAmount',
        value: 6500,
        currency: 'NGN',
      },
    });
  });

  it('quotes GIGL at upper-bound ceiling tier with MonetaryAmount.maxValue for multi-variant spans and skips invalid inputs or outages', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mockGetMerchantShippingRates.mockResolvedValue({
        zones: [],
        locations: [],
        rates: [],
        enabledProviderCodes: ['GIGL'],
      });
      mockGetProviderQuotes.mockImplementation(
        async (
          _provider: string,
          req: { items: Array<{ weight: number; value: number }> }
        ) => [
          makeDoorQuote(
            'q-max',
            req.items[0]?.value === 750_000 ? 18_400 : 14_200
          ),
        ]
      );

      const multiPriceResult = await getCachedProductSchemaShipping({
        ...baseGiglInput,
        minProductPrice: 390_500,
        maxProductPrice: 520_000,
        weightKg: 1,
      });
      expect(multiPriceResult).toMatchObject({
        '@type': 'OfferShippingDetails',
        shippingRate: { maxValue: 18_400, currency: 'NGN' },
      });
      expect(
        (multiPriceResult as { shippingRate?: Record<string, unknown> })
          ?.shippingRate
      ).not.toHaveProperty('value');

      const multiWeightResult = await getCachedProductSchemaShipping({
        ...baseGiglInput,
        productPrice: 390_500,
        minWeightKg: 0.4,
        maxWeightKg: 2.0,
      });
      expect(multiWeightResult).toMatchObject({
        shippingRate: { maxValue: 14_200, currency: 'NGN' },
      });
      mockGetProviderQuotes.mockClear();

      for (const invalidCase of [
        {
          merchantBusinessAddress: undefined,
          productPrice: 250_000,
          weightKg: 1,
        },
        { minProductPrice: 520_000, maxProductPrice: 390_500, weightKg: 1 },
        { productPrice: 250_000, weightKg: 42 },
      ]) {
        await expect(
          getCachedProductSchemaShipping({ ...baseGiglInput, ...invalidCase })
        ).resolves.toBeUndefined();
      }
      expect(mockGetProviderQuotes).not.toHaveBeenCalled();

      resetGiglBenchmarkDiscoveryCacheForTests();
      mockGetProviderQuotes.mockRejectedValue(new Error('GIGL offline'));
      await expect(
        getCachedProductSchemaShipping({
          ...baseGiglInput,
          productPrice: 250_000,
          weightKg: 1,
        })
      ).resolves.toBeUndefined();
    } finally {
      warn.mockRestore();
    }
  });
});
