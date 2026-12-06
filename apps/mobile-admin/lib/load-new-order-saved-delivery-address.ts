import type { SelectableCustomer } from '@/components/orders/new-order.types';
import { fetchCustomerSavedAddresses } from '@/hooks/fetch-customer-saved-addresses';
import { resolveNewOrderCustomerAddress } from '@/lib/resolve-new-order-customer-address';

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
