import type { SelectableCustomer } from '@/components/orders/new-order.types';
import { fetchCustomerSavedAddresses } from '@/hooks/customers-data';
import { findDefaultSavedDeliveryAddress } from '@/lib/find-default-saved-delivery-address';

export function resolveNewOrderCustomerAddress(customer: SelectableCustomer) {
  if (customer.address?.trim()) return customer;

  const saved = findDefaultSavedDeliveryAddress(
    customer.saved_addresses,
    ({ city, state }) => Boolean(city?.trim() && state?.trim())
  );
  if (!saved) return customer;

  return {
    ...customer,
    address: saved.address,
    city: saved.city,
    state: saved.state,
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
  try {
    const saved = resolveNewOrderCustomerAddress({
      ...customer,
      saved_addresses: await fetchCustomerSavedAddresses(
        merchantId,
        customer.id
      ),
    });
    if (!saved.address) return undefined;
    return {
      address: saved.address,
      city: saved.city?.trim() ?? '',
      state: saved.state?.trim() ?? '',
      country: saved.country ?? '',
      countryCode: saved.country_code ?? '',
      postalCode: saved.zip_code ?? '',
      latitude: undefined,
      longitude: undefined,
    };
  } catch {
    // The order editor can still accept a delivery address typed by staff.
    return undefined;
  }
}
