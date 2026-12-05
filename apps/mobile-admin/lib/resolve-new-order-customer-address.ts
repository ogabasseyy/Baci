import type { SelectableCustomer } from '@/components/orders/new-order.types';
import { fetchCustomerSavedAddresses } from '@/hooks/customers-data';
import { findDefaultSavedDeliveryAddress } from '@/lib/find-default-saved-delivery-address';

export function resolveNewOrderCustomerAddress(customer: SelectableCustomer) {
  if (customer.address?.trim()) return customer;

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
    phone: /\d/.test(customer.phone ?? '')
      ? customer.phone
      : (saved.phone ?? null),
    country: saved.country,
    country_code: saved.country_code,
    zip_code: saved.postal_code,
    // Saved delivery addresses have no pin. A profile pin may point elsewhere.
    latitude: undefined,
    longitude: undefined,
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
    ...(saved.phone ? { phone: saved.phone } : {}),
    country: saved.country ?? '',
    countryCode: saved.country_code ?? '',
    postalCode: saved.zip_code ?? '',
    latitude: undefined,
    longitude: undefined,
  };
}
