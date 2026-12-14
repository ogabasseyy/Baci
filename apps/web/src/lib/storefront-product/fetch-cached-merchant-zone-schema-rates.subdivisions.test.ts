import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSubdivisions } from '@/lib/shipping/merchant-rates/subdivisions';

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
    ...overrides,
  };
}

describe('fetchCachedMerchantZoneSchemaRates — NG state-level subdivision coverage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('emits a single country-level NG rate when state-only zones cover all Nigerian states + FCT uniformly', async () => {
    const ngSubdivisions = getSubdivisions('NG');
    mockGetMerchantShippingRatesOrThrow.mockResolvedValue({
      zones: ngSubdivisions.map((sub) => ({
        id: `zone-${sub.code}`,
        name: sub.name,
        isRestOfWorld: false,
        active: true,
      })),
      locations: ngSubdivisions.map((sub) => ({
        zoneId: `zone-${sub.code}`,
        countryCode: 'NG',
        subdivisionCode: sub.code,
      })),
      rates: ngSubdivisions.map((sub) =>
        makeShipRate({
          id: `rate-${sub.code}`,
          zoneId: `zone-${sub.code}`,
          baseAmount: 5500,
          deliveryMinDays: 1,
          deliveryMaxDays: 3,
        })
      ),
    });

    const result = await fetchCachedMerchantZoneSchemaRates({
      merchantId: 'merchant-ng-states',
      country: 'NG',
      currency: 'NGN',
      subtotal: 320_000,
    });

    expect(result.hasConfiguredMerchantRates).toBe(true);
    expect(result.rates).toEqual([
      {
        addressCountry: 'NG',
        price: 5500,
        currency: 'NGN',
        transitDaysMin: 1,
        transitDaysMax: 3,
      },
    ]);
  });

  it('omits country-level NG rate when state-only zones cover all states + FCT with differing rates', async () => {
    const ngSubdivisions = getSubdivisions('NG');
    mockGetMerchantShippingRatesOrThrow.mockResolvedValue({
      zones: ngSubdivisions.map((sub) => ({
        id: `zone-${sub.code}`,
        name: sub.name,
        isRestOfWorld: false,
        active: true,
      })),
      locations: ngSubdivisions.map((sub) => ({
        zoneId: `zone-${sub.code}`,
        countryCode: 'NG',
        subdivisionCode: sub.code,
      })),
      rates: ngSubdivisions.map((sub) =>
        makeShipRate({
          id: `rate-${sub.code}`,
          zoneId: `zone-${sub.code}`,
          baseAmount: sub.code === 'NG-LA' ? 3500 : 6500,
          deliveryMinDays: 1,
          deliveryMaxDays: 3,
        })
      ),
    });

    const result = await fetchCachedMerchantZoneSchemaRates({
      merchantId: 'merchant-ng-states',
      country: 'NG',
      currency: 'NGN',
      subtotal: 320_000,
    });

    expect(result.hasConfiguredMerchantRates).toBe(true);
    expect(result.rates).toEqual([]);
  });
});
