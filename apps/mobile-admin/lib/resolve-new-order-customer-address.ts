import type { SelectableCustomer } from '@/components/orders/new-order.types';
import { sanitizeAddress } from '@/lib/sanitize';
import { newOrderDefaultSavedAddressSchema } from '@/schemas/new-order-saved-address';

export function resolveNewOrderCustomerAddress(customer: SelectableCustomer) {
  if (customer.address?.trim() || !Array.isArray(customer.saved_addresses)) {
    return customer;
  }

  for (const entry of customer.saved_addresses) {
    const parsed = newOrderDefaultSavedAddressSchema.safeParse(entry);
    if (!parsed.success) continue;
    const saved = parsed.data;
    const address = sanitizeAddress(saved.address);
    if (!address) continue;

    return {
      ...customer,
      address,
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

  return customer;
}
