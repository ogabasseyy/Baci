import {
  normalizeStorefrontBrandSettings,
  type StorefrontBrandSettings,
  StorefrontBrandSettingsSchema,
} from '@baci/shared';
import type { BrandVoiceAgentFieldErrors } from './brand-voice-agent-fields';

export function validateBrandSettingsDraft(
  brandSettings: StorefrontBrandSettings
): BrandVoiceAgentFieldErrors | null {
  const parsed = StorefrontBrandSettingsSchema.safeParse(brandSettings);
  if (parsed.success) return null;

  const errors: BrandVoiceAgentFieldErrors = {};
  for (const issue of parsed.error.issues) {
    const field = issue.path[0] as keyof StorefrontBrandSettings | undefined;
    if (field) {
      if (!errors[field]) {
        errors[field] = issue.message;
      }
    } else if (!errors._form) {
      errors._form = issue.message;
    }
  }
  return errors;
}

/**
 * Builds the validated, normalized `storefront_brand_settings` payload for save.
 *
 * Contract: `brandSettings` MUST be the complete editable draft owned by
 * `useBrandSettingsDraft` so fields intentionally cleared by the merchant stay
 * omitted and are not resurrected from `baselineSettings`. Only non-UI keys
 * (`negotiation_processing_copy`, `negotiation_non_negotiable_copy`) are
 * carried forward from `baselineSettings` when not explicitly provided.
 */
export function buildNormalizedBrandSettingsPatch(
  brandSettings: StorefrontBrandSettings | undefined,
  baselineSettings: StorefrontBrandSettings | undefined
): StorefrontBrandSettings {
  const mergedInput: StorefrontBrandSettings = {
    ...(baselineSettings?.negotiation_processing_copy
      ? {
          negotiation_processing_copy:
            baselineSettings.negotiation_processing_copy,
        }
      : {}),
    ...(baselineSettings?.negotiation_non_negotiable_copy
      ? {
          negotiation_non_negotiable_copy:
            baselineSettings.negotiation_non_negotiable_copy,
        }
      : {}),
    ...(brandSettings ?? {}),
  };

  // Closed 11-key allowlist mirrors PostgreSQL CHECK constraint
  // `merchants_storefront_brand_settings_object` (unknown keys are rejected at
  // the DB layer); non-UI keys (`negotiation_*`) are preserved above.
  const parsed = StorefrontBrandSettingsSchema.safeParse(mergedInput);
  if (!parsed.success) {
    throw new Error(
      parsed.error.issues[0]?.message ??
        'Please fix the invalid brand voice or AI discovery fields.'
    );
  }

  return normalizeStorefrontBrandSettings(parsed.data);
}
