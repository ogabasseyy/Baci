import type {
  CustomerInfo,
  SelectableCustomer,
} from '@/components/orders/new-order.types';
import { findDefaultSavedDeliveryAddress } from '@/lib/find-default-saved-delivery-address';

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
