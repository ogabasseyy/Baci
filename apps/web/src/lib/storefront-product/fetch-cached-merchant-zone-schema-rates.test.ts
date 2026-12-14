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

    const result = await fetchCachedMerchantZoneSchemaRates({
      merchantId: 'merchant-1',
      country: 'NG',
      currency: 'NGN',
      subtotal: 250000,
    });

    expect(result).toEqual({
      rates: [],
      enabledProviderCodes: ['GIGL'],
    });
  });

  it('expands overlapping country and subdivision zones into non-overlapping subdivisions and suppresses threshold-crossing variant ranges', async () => {
    mockGetMerchantShippingRatesOrThrow.mockResolvedValue({
      zones: [
        { id: 'zone-la', name: 'Lagos', isRestOfWorld: false, active: true },
        {
          id: 'zone-island',
          name: 'Custom Zone',
          isRestOfWorld: false,
          active: true,
        },
        {
          id: 'zone-ng',
          name: 'Nigeria',
          isRestOfWorld: false,
          active: true,
        },
      ],
      locations: [
        { zoneId: 'zone-la', countryCode: 'NG', subdivisionCode: 'NG-LA' },
        {
          zoneId: 'zone-island',
          countryCode: 'NG',
          subdivisionCode: 'NG-FCT',
        },
        { zoneId: 'zone-ng', countryCode: 'NG', subdivisionCode: null },
      ],
      rates: [
        {
          id: 'rate-island',
          zoneId: 'zone-island',
          name: 'Island Express',
          kind: 'ship',
          currency: 'NGN',
          baseAmount: 3500,
          conditionType: 'always',
          minSubtotal: null,
          maxSubtotal: null,
          freeOverAmount: null,
          deliveryMinDays: 1,
          deliveryMaxDays: 1,
          pickupAddress: null,
          sortOrder: 0,
          active: true,
        },
        {
          id: 'rate-la-free-over',
          zoneId: 'zone-la',
          name: 'Lagos Delivery',
          kind: 'ship',
          currency: 'NGN',
          baseAmount: 4000,
          conditionType: 'always',
          minSubtotal: null,
          maxSubtotal: null,
          freeOverAmount: 500000,
          deliveryMinDays: 1,
          deliveryMaxDays: 2,
          pickupAddress: null,
          sortOrder: 0,
          active: true,
        },
        {
          id: 'rate-ng-tier-low',
          zoneId: 'zone-ng',
          name: 'Tier Under 500k',
          kind: 'ship',
          currency: 'NGN',
          baseAmount: 6500,
          conditionType: 'price_tier',
          minSubtotal: 0,
          maxSubtotal: 500000,
          freeOverAmount: null,
          deliveryMinDays: 2,
          deliveryMaxDays: 4,
          pickupAddress: null,
          sortOrder: 0,
          active: true,
        },
        {
          id: 'rate-ng-tier-high',
          zoneId: 'zone-ng',
          name: 'Tier 500k+',
          kind: 'ship',
          currency: 'NGN',
          baseAmount: 9500,
          conditionType: 'price_tier',
          minSubtotal: 500000,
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

    const highSubtotal = await fetchCachedMerchantZoneSchemaRates({
      merchantId: 'merchant-1',
      country: 'NG',
      currency: 'NGN',
      minSubtotal: 600000,
      maxSubtotal: 750000,
    });
    expect(
      highSubtotal.rates.every((rate) => Boolean(rate.addressRegion))
    ).toBe(true);
    expect(
      highSubtotal.rates.find((rate) => rate.addressRegion === 'LA')
    ).toEqual({
      addressCountry: 'NG',
      addressRegion: 'LA',
      price: 0,
      currency: 'NGN',
      transitDaysMin: 1,
      transitDaysMax: 2,
    });
    expect(
      highSubtotal.rates.find((rate) => rate.addressRegion === 'FCT')
    ).toEqual({
      addressCountry: 'NG',
      addressRegion: 'FCT',
      price: 3500,
      currency: 'NGN',
      transitDaysMin: 1,
      transitDaysMax: 1,
    });
    expect(
      highSubtotal.rates.find((rate) => rate.addressRegion === 'KN')
    ).toEqual({
      addressCountry: 'NG',
      addressRegion: 'KN',
      price: 9500,
      currency: 'NGN',
      transitDaysMin: 2,
      transitDaysMax: 5,
    });

    const crossingVariants = await fetchCachedMerchantZoneSchemaRates({
      merchantId: 'merchant-1',
      country: 'NG',
      currency: 'NGN',
      minSubtotal: 300000,
      maxSubtotal: 600000,
    });
    expect(crossingVariants.rates).toEqual([
      {
        addressCountry: 'NG',
        addressRegion: 'FCT',
        price: 3500,
        currency: 'NGN',
        transitDaysMin: 1,
        transitDaysMax: 1,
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
