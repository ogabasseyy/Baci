import type { SelectableCustomer } from '@/components/orders/new-order.types';
import { findDefaultSavedDeliveryAddress } from '@/lib/find-default-saved-delivery-address';

export function resolveNewOrderCustomerAddress(customer: SelectableCustomer) {
  if (customer.address?.trim()) return customer;

  const saved = findDefaultSavedDeliveryAddress(customer.saved_addresses);
  if (!saved) return customer;

  return {
    ...customer,
    address: saved.address,
    city: saved.city,
    state: saved.state,
    country: saved.country,
    country_code: saved.country_code,
    zip_code: saved.postal_code,
    // A profile map pin may describe a different destination.
    latitude: undefined,
    longitude: undefined,
  };
}
