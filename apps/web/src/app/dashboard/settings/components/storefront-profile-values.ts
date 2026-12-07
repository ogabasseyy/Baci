import type { RegisteredAddress } from '@baci/shared';
import type { CachedMerchant } from '@/lib/cached-data';
import type { MerchantSettingsSnapshot } from './get-merchant-settings-snapshot';

export interface RegisteredAddressFormValues {
  street: string;
  city: string;
  state: string;
  postal_code: string;
  country: string;
}

export type StorefrontProfileValues = {
  business_name: string;
  country: string;
  phone: string;
  registered_address: RegisteredAddressFormValues;
  site_description: string;
  site_tagline: string;
  site_title: string;
  social_media_twitter: string;
  support_email: string;
  support_phone: string;
};

export const REGISTERED_ADDRESS_FIELD_KEYS = [
  'street',
  'city',
  'state',
  'postal_code',
  'country',
] as const;

export function toRegisteredAddressFormValues(
  address: RegisteredAddress | null | undefined
): RegisteredAddressFormValues {
  return {
    street: address?.street ?? '',
    city: address?.city ?? '',
    state: address?.state ?? '',
    postal_code: address?.postal_code ?? '',
    country: address?.country ?? '',
  };
}

/**
 * Whether a save would write this submitted profile value: a field the
 * submission did not carry is never sent, and neither is a value equal to the
 * loaded baseline (a blank baseline counts as an empty string).
 */
export function isStorefrontProfileValueChanged(
  value: string | undefined,
  baselineValue: string | null | undefined
): boolean {
  return value !== undefined && value !== (baselineValue ?? '');
}

/**
 * Whether a submitted registered address differs from its loaded baseline.
 * An omitted address submission is never treated as a change.
 */
export function isRegisteredAddressChanged(
  value: Partial<RegisteredAddressFormValues> | undefined,
  baselineValue: Partial<RegisteredAddressFormValues> | null | undefined
): boolean {
  if (value === undefined) return false;
  const baseline = baselineValue ?? toRegisteredAddressFormValues(null);
  return REGISTERED_ADDRESS_FIELD_KEYS.some(
    (key) => (value[key] ?? '') !== (baseline[key] ?? '')
  );
}

/**
 * Converts a full or partial settings snapshot into complete form values so
 * `form.reset(...)` always keeps every registered input controlled.
 */
export function toStorefrontProfileValuesFromSnapshot(
  snapshot: Omit<MerchantSettingsSnapshot, 'updated_at'>
): StorefrontProfileValues {
  return {
    business_name: snapshot.business_name ?? '',
    country: snapshot.country ?? 'NG',
    phone: snapshot.phone ?? '',
    registered_address: toRegisteredAddressFormValues(
      snapshot.registered_address
    ),
    site_description: snapshot.site_description ?? '',
    site_tagline: snapshot.site_tagline ?? '',
    site_title: snapshot.site_title ?? '',
    social_media_twitter: snapshot.social_media_twitter ?? '',
    support_email: snapshot.support_email ?? '',
    support_phone: snapshot.support_phone ?? '',
  };
}

/**
 * The editable identity/profile values the settings form starts from. Blank
 * database values become empty strings so an untouched field never looks
 * changed (and is never written back) on save.
 */
export function getStorefrontProfileValues(
  merchant: CachedMerchant
): StorefrontProfileValues {
  return {
    business_name: merchant.business_name || '',
    country: merchant.country || 'NG',
    phone: merchant.phone || '',
    registered_address: toRegisteredAddressFormValues(
      merchant.registered_address
    ),
    site_description: merchant.site_description || '',
    site_tagline: merchant.site_tagline || '',
    site_title: merchant.site_title || '',
    social_media_twitter: merchant.social_media?.twitter || '',
    support_email: merchant.support_email || '',
    support_phone: merchant.support_phone || '',
  };
}
