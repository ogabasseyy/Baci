import { getCustomerDisplayName } from '@/components/orders/new-order.shared';
import type {
  CustomerInfo,
  SelectableCustomer,
} from '@/components/orders/new-order.types';
import { fetchCustomerSavedAddresses } from '@/hooks/customers-data';
import { findDefaultSavedDeliveryAddress } from '@/lib/find-default-saved-delivery-address';
import { normalizeStreetAddressForComparison } from '@/lib/normalize-street-address';
import { sanitizeAddress } from '@/lib/sanitize';

export function resolveNewOrderCustomerAddress(
  customer: SelectableCustomer,
  useSavedAddressFallback = true
): SelectableCustomer & Pick<CustomerInfo, 'deliveryName' | 'deliveryPhone'> {
  if (!useSavedAddressFallback || customer.address?.trim()) return customer;

  // Keep country metadata for international orders. buildOrderGiglQuoteRequest
  // sends explicit foreign destinations through international GIG pricing.
  const saved = findDefaultSavedDeliveryAddress(
    customer.saved_addresses,
    ({ city, state }) => Boolean(city && state)
  );
  if (!saved) return customer;

  return {
    ...customer,
    address: saved.address,
    city: saved.city,
    state: saved.state,
    deliveryName: saved.full_name ?? undefined,
    deliveryPhone: saved.phone ?? undefined,
    country: saved.country,
    country_code: saved.country_code,
    zip_code: saved.postal_code,
    // Saved delivery addresses have no pin. A profile pin may point elsewhere.
    latitude: undefined,
    longitude: undefined,
  };
}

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

export async function loadNewOrderSavedDeliveryAddress(
  merchantId: string,
  customer: SelectableCustomer
) {
  const saved = resolveNewOrderCustomerAddress({
    ...customer,
    saved_addresses: await fetchCustomerSavedAddresses(merchantId, customer.id),
  });
  if (!saved.address) return undefined;
  return {
    address: saved.address,
    city: saved.city?.trim() ?? '',
    state: saved.state?.trim() ?? '',
    ...(saved.deliveryName ? { deliveryName: saved.deliveryName } : {}),
    ...(saved.deliveryPhone ? { deliveryPhone: saved.deliveryPhone } : {}),
    country: saved.country ?? '',
    countryCode: saved.country_code ?? '',
    postalCode: saved.zip_code ?? '',
    latitude: undefined,
    longitude: undefined,
  };
}
