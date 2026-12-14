import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetMerchantShippingRatesOrThrow = vi.fn();

vi.mock('next/cache', () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));

vi.mock('@/lib/public-supabase-client', () => ({
  getPublicSupabaseClient: () => ({}),
}));

vi.mock('@/lib/shipping/merchant-rates/get-merchant-shipping-rates', () => ({
  getMerchantShippingRatesOrThrow: (...args: unknown[]) =>
    mockGetMerchantShippingRatesOrThrow(...args),
}));

import { fetchCachedMerchantZoneSchemaRates } from './fetch-cached-merchant-zone-schema-rates';

function makeShipRate(
  overrides: Record<string, unknown> & { id: string; zoneId: string }
) {
  return {
    name: overrides.id,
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
    sortOrder: 0,
    active: true,
    ...overrides,
  };
}

describe('fetchCachedMerchantZoneSchemaRates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('preserves enabledProviderCodes even when merchant has no custom zones', async () => {
    mockGetMerchantShippingRatesOrThrow.mockResolvedValue({
      zones: [],
      locations: [],
      rates: [],
      enabledProviderCodes: ['GIGL'],
    });

    await expect(
      fetchCachedMerchantZoneSchemaRates({
        merchantId: 'merchant-1',
        country: 'NG',
        currency: 'NGN',
        subtotal: 250000,
      })
    ).resolves.toEqual({
      rates: [],
      enabledProviderCodes: ['GIGL'],
      hasConfiguredMerchantRates: false,
    });
  });

  it('omits country-level NG rates when overlapping country and subdivision zones have different price/window pairs, and emits when uniform', async () => {
    mockGetMerchantShippingRatesOrThrow.mockResolvedValueOnce({
      zones: [
        { id: 'zone-la', name: 'Lagos', isRestOfWorld: false, active: true },
        { id: 'zone-ng', name: 'Nigeria', isRestOfWorld: false, active: true },
      ],
      locations: [
        { zoneId: 'zone-la', countryCode: 'NG', subdivisionCode: 'NG-LA' },
        { zoneId: 'zone-ng', countryCode: 'NG', subdivisionCode: null },
      ],
      rates: [
        makeShipRate({
          id: 'rate-la',
          zoneId: 'zone-la',
          baseAmount: 0,
          deliveryMinDays: 1,
          deliveryMaxDays: 2,
        }),
        makeShipRate({
          id: 'rate-ng',
          zoneId: 'zone-ng',
          baseAmount: 9500,
          deliveryMinDays: 2,
          deliveryMaxDays: 5,
        }),
      ],
    });

    const divergent = await fetchCachedMerchantZoneSchemaRates({
      merchantId: 'merchant-1',
      country: 'NG',
      currency: 'NGN',
      subtotal: 600000,
    });
    expect(divergent.rates).toEqual([]);
    expect(divergent.hasConfiguredMerchantRates).toBe(true);

    mockGetMerchantShippingRatesOrThrow.mockResolvedValueOnce({
      zones: [
        { id: 'zone-la', name: 'Lagos', isRestOfWorld: false, active: true },
        { id: 'zone-ng', name: 'Nigeria', isRestOfWorld: false, active: true },
      ],
      locations: [
        { zoneId: 'zone-la', countryCode: 'NG', subdivisionCode: 'NG-LA' },
        { zoneId: 'zone-ng', countryCode: 'NG', subdivisionCode: null },
      ],
      rates: [
        makeShipRate({
          id: 'rate-la-free',
          zoneId: 'zone-la',
          baseAmount: 4000,
          freeOverAmount: 500000,
          deliveryMinDays: 1,
          deliveryMaxDays: 3,
        }),
        makeShipRate({
          id: 'rate-ng-free',
          zoneId: 'zone-ng',
          baseAmount: 7500,
          freeOverAmount: 500000,
          deliveryMinDays: 1,
          deliveryMaxDays: 3,
        }),
      ],
    });

    const uniformFreeOver = await fetchCachedMerchantZoneSchemaRates({
      merchantId: 'merchant-1',
      country: 'NG',
      currency: 'NGN',
      minSubtotal: 600000,
      maxSubtotal: 750000,
    });
    expect(uniformFreeOver.rates).toEqual([
      {
        addressCountry: 'NG',
        price: 0,
        currency: 'NGN',
        transitDaysMin: 1,
        transitDaysMax: 3,
      },
    ]);
  });

  it('picks lowest rate per delivery window regardless of sortOrder and emits distinct windows on country-wide zones', async () => {
    mockGetMerchantShippingRatesOrThrow.mockResolvedValue({
      zones: [
        { id: 'zone-ng', name: 'Nigeria', isRestOfWorld: false, active: true },
      ],
      locations: [
        { zoneId: 'zone-ng', countryCode: 'NG', subdivisionCode: null },
      ],
      rates: [
        makeShipRate({
          id: 'expensive-first',
          zoneId: 'zone-ng',
          baseAmount: 6000,
          deliveryMinDays: 2,
          deliveryMaxDays: 4,
          sortOrder: 0,
        }),
        makeShipRate({
          id: 'cheaper-second',
          zoneId: 'zone-ng',
          baseAmount: 3500,
          deliveryMinDays: 2,
          deliveryMaxDays: 4,
          sortOrder: 10,
        }),
        makeShipRate({
          id: 'express',
          zoneId: 'zone-ng',
          baseAmount: 8500,
          deliveryMinDays: 1,
          deliveryMaxDays: 1,
          sortOrder: 20,
        }),
      ],
    });

    const result = await fetchCachedMerchantZoneSchemaRates({
      merchantId: 'merchant-1',
      country: 'NG',
      currency: 'NGN',
      subtotal: 250000,
    });
    expect(result.rates).toEqual([
      {
        addressCountry: 'NG',
        price: 3500,
        currency: 'NGN',
        transitDaysMin: 2,
        transitDaysMax: 4,
      },
      {
        addressCountry: 'NG',
        price: 8500,
        currency: 'NGN',
        transitDaysMin: 1,
        transitDaysMax: 1,
      },
    ]);
  });

  it('emits addressRegion only for Google-supported regional countries (US/AU/JP) and omits subdivision-only NG zones', async () => {
    mockGetMerchantShippingRatesOrThrow.mockResolvedValueOnce({
      zones: [
        { id: 'zone-la', name: 'Lagos', isRestOfWorld: false, active: true },
      ],
      locations: [
        { zoneId: 'zone-la', countryCode: 'NG', subdivisionCode: 'NG-LA' },
      ],
      rates: [makeShipRate({ id: 'rate-la', zoneId: 'zone-la' })],
    });

    expect(
      (
        await fetchCachedMerchantZoneSchemaRates({
          merchantId: 'merchant-1',
          country: 'NG',
          currency: 'NGN',
          subtotal: 250000,
        })
      ).rates
    ).toEqual([]);

    mockGetMerchantShippingRatesOrThrow.mockResolvedValueOnce({
      zones: [
        { id: 'zone-ca', name: 'CA', isRestOfWorld: false, active: true },
      ],
      locations: [
        { zoneId: 'zone-ca', countryCode: 'US', subdivisionCode: 'US-CA' },
      ],
      rates: [
        makeShipRate({
          id: 'rate-ca',
          zoneId: 'zone-ca',
          currency: 'USD',
          baseAmount: 12,
          deliveryMinDays: 2,
          deliveryMaxDays: 4,
        }),
      ],
    });

    expect(
      (
        await fetchCachedMerchantZoneSchemaRates({
          merchantId: 'merchant-1',
          country: 'US',
          currency: 'USD',
          subtotal: 200,
        })
      ).rates
    ).toEqual([
      {
        addressCountry: 'US',
        addressRegion: 'CA',
        price: 12,
        currency: 'USD',
        transitDaysMin: 2,
        transitDaysMax: 4,
      },
    ]);
  });

  it('propagates RPC load errors from getMerchantShippingRatesOrThrow so transient DB failures are not cached', async () => {
    mockGetMerchantShippingRatesOrThrow.mockRejectedValue(
      new Error('Failed to load merchant shipping rates')
    );

    await expect(
      fetchCachedMerchantZoneSchemaRates({
        merchantId: 'merchant-1',
        country: 'NG',
        currency: 'NGN',
        subtotal: 250000,
      })
    ).rejects.toThrow('Failed to load merchant shipping rates');
  });
});
