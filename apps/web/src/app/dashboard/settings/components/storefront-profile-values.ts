import type { RegisteredAddress } from '@baci/shared';
import { normalizeStorefrontBrandSettings } from '@baci/shared';
import type { UseFormReturn } from 'react-hook-form';
import type { z } from 'zod';
import type { CachedMerchant } from '@/lib/cached-data';
import type { MerchantSettingsSnapshot } from './get-merchant-settings-snapshot';
import type { SaveSettingsResult } from './save-settings';
import type { SettingsFormValues, settingsSchema } from './settings-utils';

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

const PROFILE_SCALAR_FIELD_KEYS = [
  'business_name',
  'country',
  'phone',
  'site_description',
  'site_tagline',
  'site_title',
  'support_email',
  'support_phone',
] as const;

export function createStorefrontProfileBaseline(merchant: CachedMerchant) {
  return {
    ...getStorefrontProfileValues(merchant),
    storefront_brand_settings: normalizeStorefrontBrandSettings(
      merchant.storefront_brand_settings
    ),
    updated_at: merchant.updated_at,
  };
}

export function recordProfileFieldRevision(
  revisions: Map<string, number>,
  fieldName?: string
): void {
  const rootField = fieldName?.split('.')[0];
  if (!rootField) return;
  revisions.set(rootField, (revisions.get(rootField) ?? 0) + 1);
}

export function getEditedInFlightProfileFields(
  snapshotRevisions: ReadonlyMap<string, number>,
  currentRevisions: ReadonlyMap<string, number>
): Set<string> {
  const edited = new Set<string>();
  for (const [field, rev] of currentRevisions) {
    if (snapshotRevisions.get(field) !== rev) {
      edited.add(field);
    }
  }
  return edited;
}

type StorefrontProfileResetForm = Pick<
  UseFormReturn<z.input<typeof settingsSchema>, unknown, SettingsFormValues>,
  'getValues' | 'reset' | 'setValue'
>;

/**
 * Resets form fields to the newly saved snapshot while preserving:
 * 1. Any field the user actively edited while the save was in flight.
 * 2. Submitted edits for any channel that failed during a partial save so the
 *    user can retry without retyping lost values.
 */
export function applyPartialSaveToProfileForm({
  editedInFlightFields,
  form,
  previousBaseline,
  result,
  submittedData,
}: {
  editedInFlightFields?: ReadonlySet<string>;
  form: StorefrontProfileResetForm;
  previousBaseline: Omit<MerchantSettingsSnapshot, 'updated_at'>;
  result: Pick<
    SaveSettingsResult,
    'addressSaved' | 'profileSaved' | 'socialSaved'
  > & { snapshot: MerchantSettingsSnapshot };
  submittedData: SettingsFormValues;
}): void {
  const currentValues = editedInFlightFields?.size
    ? form.getValues()
    : undefined;
  form.reset(toStorefrontProfileValuesFromSnapshot(result.snapshot));

  for (const key of PROFILE_SCALAR_FIELD_KEYS) {
    if (editedInFlightFields?.has(key) && currentValues) {
      const currentValue = currentValues[key];
      if (currentValue !== undefined) {
        form.setValue(key, currentValue, { shouldDirty: true });
      }
      continue;
    }
    if (!result.profileSaved) {
      const submittedValue = submittedData[key];
      if (
        submittedValue !== undefined &&
        isStorefrontProfileValueChanged(submittedValue, previousBaseline[key])
      ) {
        form.setValue(key, submittedValue, { shouldDirty: true });
      }
    }
  }

  if (editedInFlightFields?.has('social_media_twitter') && currentValues) {
    if (currentValues.social_media_twitter !== undefined) {
      form.setValue(
        'social_media_twitter',
        currentValues.social_media_twitter,
        { shouldDirty: true }
      );
    }
  } else if (
    !result.socialSaved &&
    submittedData.social_media_twitter !== undefined &&
    isStorefrontProfileValueChanged(
      submittedData.social_media_twitter,
      previousBaseline.social_media_twitter
    )
  ) {
    form.setValue('social_media_twitter', submittedData.social_media_twitter, {
      shouldDirty: true,
    });
  }

  if (editedInFlightFields?.has('registered_address') && currentValues) {
    if (currentValues.registered_address !== undefined) {
      form.setValue('registered_address', currentValues.registered_address, {
        shouldDirty: true,
      });
    }
  } else if (
    !result.addressSaved &&
    submittedData.registered_address !== undefined &&
    isRegisteredAddressChanged(
      submittedData.registered_address,
      previousBaseline.registered_address
    )
  ) {
    form.setValue(
      'registered_address',
      toRegisteredAddressFormValues(submittedData.registered_address),
      { shouldDirty: true }
    );
  }
}
