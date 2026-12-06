import type { SetStateAction } from 'react';
import { normalizeStreetAddressForComparison } from '@/lib/normalize-street-address';
import type { CustomerInfo, DeliveryInfo } from './new-order.types';

export function applyCustomerDeliveryAddressUpdate(
  previous: CustomerInfo,
  update: SetStateAction<DeliveryInfo>
): CustomerInfo {
  const current: DeliveryInfo = {
    ...previous,
    city: previous.city ?? '',
    state: previous.state ?? '',
  };
  const next =
    typeof update === 'function' ? update(current) : { ...current, ...update };

  const sameDestination =
    normalizeStreetAddressForComparison(next.address) ===
      normalizeStreetAddressForComparison(previous.address) &&
    normalizeStreetAddressForComparison(next.city) ===
      normalizeStreetAddressForComparison(previous.city ?? '') &&
    normalizeStreetAddressForComparison(next.state) ===
      normalizeStreetAddressForComparison(previous.state ?? '') &&
    (next.country?.trim().toLowerCase() ?? '') ===
      (previous.country?.trim().toLowerCase() ?? '') &&
    (next.countryCode?.trim().toLowerCase() ?? '') ===
      (previous.countryCode?.trim().toLowerCase() ?? '') &&
    (next.postalCode?.trim() ?? '') === (previous.postalCode?.trim() ?? '') &&
    (next.latitude ?? null) === (previous.latitude ?? null) &&
    (next.longitude ?? null) === (previous.longitude ?? null);
  return {
    ...previous,
    deliveryName: sameDestination ? previous.deliveryName : undefined,
    deliveryPhone: sameDestination ? previous.deliveryPhone : undefined,
    address: next.address,
    city: next.city,
    state: next.state,
    country: next.country,
    countryCode: next.countryCode,
    postalCode: next.postalCode,
    latitude: next.latitude,
    longitude: next.longitude,
  };
}
