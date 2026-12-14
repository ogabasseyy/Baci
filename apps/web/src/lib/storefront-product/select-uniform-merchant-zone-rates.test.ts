import { describe, expect, it } from 'vitest';
import type { MerchantShippingRate } from '@/lib/shipping/merchant-rates/types';
import { selectUniformZoneRates } from './select-uniform-merchant-zone-rates';

function makeRate(
  overrides: Partial<MerchantShippingRate> & { id: string; zoneId: string }
): MerchantShippingRate {
  return {
    name: overrides.id,
    kind: 'ship',
    currency: 'NGN',
    baseAmount: 5000,
    conditionType: 'always',
    minSubtotal: null,
    maxSubtotal: null,
    freeOverAmount: null,
    deliveryMinDays: 2,
    deliveryMaxDays: 4,
    pickupAddress: null,
    sortOrder: 0,
    active: true,
    ...overrides,
  };
}

describe('selectUniformZoneRates', () => {
  it('picks the lowest eligible fee per distinct delivery window regardless of sortOrder', () => {
    const rates = [
      makeRate({
        id: 'expensive-first',
        zoneId: 'z1',
        baseAmount: 6000,
        sortOrder: 0,
        deliveryMinDays: 2,
        deliveryMaxDays: 4,
      }),
      makeRate({
        id: 'cheaper-second',
        zoneId: 'z1',
        baseAmount: 3500,
        sortOrder: 10,
        deliveryMinDays: 2,
        deliveryMaxDays: 4,
      }),
      makeRate({
        id: 'express',
        zoneId: 'z1',
        baseAmount: 8500,
        sortOrder: 20,
        deliveryMinDays: 1,
        deliveryMaxDays: 1,
      }),
    ];

    const selected = selectUniformZoneRates(rates, 'z1', 250000, 250000);
    expect(
      selected.map((entry) => ({
        id: entry.selected.rate.id,
        amount: entry.amount,
      }))
    ).toEqual([
      { id: 'cheaper-second', amount: 3500 },
      { id: 'express', amount: 8500 },
    ]);
  });

  it('returns empty when a variant subtotal interval crosses a free-over or price-tier threshold', () => {
    const rates = [
      makeRate({
        id: 'free-over-500k',
        zoneId: 'z1',
        baseAmount: 4000,
        freeOverAmount: 500000,
      }),
    ];

    expect(selectUniformZoneRates(rates, 'z1', 300000, 600000)).toEqual([]);
    expect(
      selectUniformZoneRates(rates, 'z1', 600000, 750000).map(
        (entry) => entry.amount
      )
    ).toEqual([0]);
  });
});
