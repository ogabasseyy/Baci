import { describe, expect, it } from 'vitest';
import { mapPayOnDeliveryLocationsAndZones } from './load-merchant-pod-locations';

describe('mapPayOnDeliveryLocationsAndZones', () => {
  it('maps shipping zone, subdivision, and country locations with resolved labels and zone counts', () => {
    const zoneId = '00000000-0000-4000-8000-000000000040';
    const result = mapPayOnDeliveryLocationsAndZones(
      [
        {
          id: '00000000-0000-4000-8000-000000000001',
          location_type: 'shipping_zone',
          shipping_zone_id: zoneId,
          country_code: null,
          subdivision_code: null,
        },
        {
          id: '00000000-0000-4000-8000-000000000002',
          location_type: 'subdivision',
          shipping_zone_id: null,
          country_code: 'NG',
          subdivision_code: 'NG-LA',
        },
        {
          id: '00000000-0000-4000-8000-000000000003',
          location_type: 'country',
          shipping_zone_id: null,
          country_code: 'GH',
          subdivision_code: null,
        },
      ],
      [
        {
          id: zoneId,
          name: 'Lagos Express',
          is_rest_of_world: false,
          active: true,
        },
      ],
      [{ zone_id: zoneId }, { zone_id: zoneId }]
    );

    expect(result.locations).toEqual([
      {
        id: '00000000-0000-4000-8000-000000000001',
        locationType: 'shipping_zone',
        shippingZoneId: zoneId,
        countryCode: null,
        subdivisionCode: null,
        label: 'Lagos Express',
        isActive: true,
      },
      {
        id: '00000000-0000-4000-8000-000000000002',
        locationType: 'subdivision',
        shippingZoneId: null,
        countryCode: 'NG',
        subdivisionCode: 'NG-LA',
        label: 'Lagos',
        isActive: true,
      },
      {
        id: '00000000-0000-4000-8000-000000000003',
        locationType: 'country',
        shippingZoneId: null,
        countryCode: 'GH',
        subdivisionCode: null,
        label: 'GH',
        isActive: true,
      },
    ]);
    expect(result.shippingZones).toEqual([
      {
        id: zoneId,
        name: 'Lagos Express',
        isRestOfWorld: false,
        active: true,
        locationCount: 2,
      },
    ]);
  });
});
