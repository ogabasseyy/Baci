import { describe, expect, it } from 'vitest';
import { resolveStorefrontOrderDeliveryAdTracking } from './resolve-order-delivery-ad-tracking';

describe('resolveStorefrontOrderDeliveryAdTracking', () => {
  it('overrides __baci_delivery_method to pickup for verified merchant pickup rates', () => {
    expect(
      resolveStorefrontOrderDeliveryAdTracking(
        {
          utm_source: 'ig',
          __baci_delivery_method: 'pickup_station',
        },
        'pickup_station',
        'pickup'
      )
    ).toEqual({
      utm_source: 'ig',
      __baci_delivery_method: 'pickup',
    });
  });

  it('preserves pickup_station for carrier station pickups without a merchant pickup rate', () => {
    const payload = { __baci_delivery_method: 'pickup_station' };
    expect(
      resolveStorefrontOrderDeliveryAdTracking(
        payload,
        'pickup_station',
        undefined
      )
    ).toBe(payload);
  });

  it('preserves original delivery metadata for merchant ship rates', () => {
    const payload = { __baci_delivery_method: 'door' };
    expect(
      resolveStorefrontOrderDeliveryAdTracking(payload, 'door', 'ship')
    ).toBe(payload);
  });
});
