import { sanitizeAddress } from '@/lib/sanitize';
import {
  defaultSavedDeliveryAddressSchema,
  type SavedDeliveryAddress,
} from '@/schemas/default-saved-delivery-address';

export function findDefaultSavedDeliveryAddress(
  addresses: unknown,
  accepts?: (address: SavedDeliveryAddress) => boolean
) {
  if (!Array.isArray(addresses)) return undefined;

  let fallback: SavedDeliveryAddress | undefined;
  for (const entry of addresses) {
    const parsed = defaultSavedDeliveryAddressSchema.safeParse(entry);
    if (!parsed.success) continue;
    const address = sanitizeAddress(parsed.data.address);
    const candidate = { ...parsed.data, address };
    if (!address || (accepts && !accepts(candidate))) continue;
    if (candidate.is_default) return candidate;
    fallback ??= candidate;
  }

  return fallback;
}
