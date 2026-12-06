import { getCustomerDisplayName } from '@/components/orders/new-order.shared';
import type { CustomerInfo } from '@/components/orders/new-order.types';
import { normalizeStreetAddressForComparison } from '@/lib/normalize-street-address';
import type { resolveNewOrderCustomerAddress } from '@/lib/resolve-new-order-customer-address';
import { sanitizeAddress } from '@/lib/sanitize';

export function buildNewOrderCustomerInfo(
  item: ReturnType<typeof resolveNewOrderCustomerAddress>,
  entered: Pick<
    CustomerInfo,
    | 'address'
    | 'city'
    | 'state'
    | 'country'
    | 'countryCode'
    | 'postalCode'
    | 'latitude'
    | 'longitude'
  > | null
): CustomerInfo {
  const address = entered?.address ? entered : null;
  // Profile locality can fill gaps only when it describes the same destination.
  const storedStreet = sanitizeAddress(item.address ?? '');
  const sameDestination =
    !address ||
    (normalizeStreetAddressForComparison(address.address) ===
      normalizeStreetAddressForComparison(storedStreet) &&
      (!address.city ||
        normalizeStreetAddressForComparison(address.city) ===
          normalizeStreetAddressForComparison(item.city ?? '')) &&
      (!address.state ||
        normalizeStreetAddressForComparison(address.state) ===
          normalizeStreetAddressForComparison(item.state ?? '')) &&
      (!address.countryCode ||
        !item.country_code?.trim() ||
        address.countryCode.toLowerCase() ===
          item.country_code?.trim().toLowerCase()));
  const profile = sameDestination ? item : undefined;
  // Coordinates describe one location; never combine a draft coordinate
  // with the other half of a profile pin.
  const pin =
    address?.latitude === undefined && address?.longitude === undefined
      ? profile
      : address;
  const { latitude, longitude } = pin ?? {};
  const hasPin = latitude != null && longitude != null;
  return {
    address: address?.address ?? (item.address || ''),
    email: item.email || '',
    id: item.id,
    name: getCustomerDisplayName(item),
    phone: item.phone ?? '',
    ...(profile?.deliveryName ? { deliveryName: profile.deliveryName } : {}),
    ...(profile?.deliveryPhone ? { deliveryPhone: profile.deliveryPhone } : {}),
    city: (address?.city || profile?.city || '').trim().replace(/,\s*$/, ''),
    state: (address?.state || profile?.state || '').trim().replace(/,\s*$/, ''),
    country: address?.country || profile?.country || '',
    countryCode: address?.countryCode || profile?.country_code || '',
    postalCode: address?.postalCode || profile?.zip_code || '',
    latitude: hasPin ? latitude : undefined,
    longitude: hasPin ? longitude : undefined,
  };
}
