import {
  sanitizeAddress,
  sanitizeCustomerName,
  sanitizeDeliveryPhone,
  sanitizeText,
} from '@/lib/sanitize';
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
    const phone = sanitizeDeliveryPhone(parsed.data.phone ?? '');
    const country = sanitizeText(parsed.data.country ?? '', 100);
    const countryCode = sanitizeText(parsed.data.country_code ?? '', 10);
    const postalCode = sanitizeText(parsed.data.postal_code ?? '', 30);
    const candidate = {
      ...parsed.data,
      address,
      city: sanitizeText(parsed.data.city ?? '', 100),
      country: country || undefined,
      country_code: countryCode || undefined,
      full_name: sanitizeCustomerName(parsed.data.full_name ?? '') || undefined,
      phone: phone || undefined,
      postal_code: postalCode || undefined,
      state: sanitizeText(parsed.data.state ?? '', 100),
    };
    if (!address || (accepts && !accepts(candidate))) continue;
    if (candidate.is_default) return candidate;
    fallback ??= candidate;
  }

  return fallback;
}
