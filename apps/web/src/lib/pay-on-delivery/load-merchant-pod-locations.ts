import {
  getPayOnDeliverySubdivisionLabel,
  type PayOnDeliveryLocation,
  type PayOnDeliveryLocationType,
  type PayOnDeliveryShippingZoneOption,
} from '@baci/shared/contracts';

export interface RawLocationRow {
  id: string;
  location_type: string;
  shipping_zone_id: string | null;
  country_code: string | null;
  subdivision_code: string | null;
}

export interface RawShippingZoneRow {
  id: string;
  name: string;
  is_rest_of_world: boolean;
  active: boolean;
}

export function mapPayOnDeliveryLocationsAndZones(
  rawLocations: readonly RawLocationRow[],
  rawZones: readonly RawShippingZoneRow[],
  zoneLocationRows: readonly { zone_id: string }[]
): {
  locations: PayOnDeliveryLocation[];
  shippingZones: PayOnDeliveryShippingZoneOption[];
} {
  const zoneLocationCounts = new Map<string, number>();
  for (const row of zoneLocationRows) {
    zoneLocationCounts.set(
      row.zone_id,
      (zoneLocationCounts.get(row.zone_id) ?? 0) + 1
    );
  }
  const zoneMap = new Map(rawZones.map((zone) => [zone.id, zone]));

  const locations: PayOnDeliveryLocation[] = rawLocations.map((row) => {
    const locationType = row.location_type as PayOnDeliveryLocationType;
    if (locationType === 'shipping_zone') {
      const zone = row.shipping_zone_id
        ? zoneMap.get(row.shipping_zone_id)
        : undefined;
      return {
        id: row.id,
        locationType,
        shippingZoneId: row.shipping_zone_id,
        countryCode: null,
        subdivisionCode: null,
        label: zone?.name ?? 'Removed shipping zone',
        isActive: zone?.active === true,
      };
    }
    if (locationType === 'subdivision') {
      return {
        id: row.id,
        locationType,
        shippingZoneId: null,
        countryCode: row.country_code,
        subdivisionCode: row.subdivision_code,
        label:
          getPayOnDeliverySubdivisionLabel(row.subdivision_code) ??
          row.subdivision_code ??
          'State',
        isActive: true,
      };
    }
    return {
      id: row.id,
      locationType: 'country',
      shippingZoneId: null,
      countryCode: row.country_code,
      subdivisionCode: null,
      label: row.country_code ?? 'Country',
      isActive: true,
    };
  });

  const shippingZones: PayOnDeliveryShippingZoneOption[] = rawZones.map(
    (zone) => ({
      id: zone.id,
      name: zone.name,
      isRestOfWorld: zone.is_rest_of_world,
      active: zone.active,
      locationCount: zoneLocationCounts.get(zone.id) ?? 0,
    })
  );

  return { locations, shippingZones };
}
