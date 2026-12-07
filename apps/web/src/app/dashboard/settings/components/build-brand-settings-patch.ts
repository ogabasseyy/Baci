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
    const field = issue.path[0] as keyof StorefrontBrandSettings;
    if (field && !errors[field]) {
      errors[field] = issue.message;
    }
  }
  return errors;
}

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

  const parsed = StorefrontBrandSettingsSchema.safeParse(mergedInput);
  if (!parsed.success) {
    throw new Error(
      parsed.error.issues[0]?.message ??
        'Please fix the invalid brand voice or AI discovery fields.'
    );
  }

  return normalizeStorefrontBrandSettings(parsed.data);
}
