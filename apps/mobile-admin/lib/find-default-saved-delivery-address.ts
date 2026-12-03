import { sanitizeAddress } from '@/lib/sanitize';
import { defaultSavedDeliveryAddressSchema } from '@/schemas/default-saved-delivery-address';

export function findDefaultSavedDeliveryAddress(addresses: unknown) {
  if (!Array.isArray(addresses)) return undefined;

  for (const entry of addresses) {
    const parsed = defaultSavedDeliveryAddressSchema.safeParse(entry);
    if (!parsed.success) continue;
    const address = sanitizeAddress(parsed.data.address);
    if (address) return { ...parsed.data, address };
  }

  return undefined;
}
