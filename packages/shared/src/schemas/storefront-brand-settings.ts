import { z } from 'zod';

export const SEO_TITLE_SEPARATORS = ['|', '—', '-'] as const;
export type SeoTitleSeparator = (typeof SEO_TITLE_SEPARATORS)[number];

export const CONDITION_LABEL_PRESETS = [
  'standard',
  'nigerian_electronics',
] as const;
export type ConditionLabelPreset = (typeof CONDITION_LABEL_PRESETS)[number];

export const StorefrontBrandSettingsSchema = z.object({
  seo_title_separator: z.enum(SEO_TITLE_SEPARATORS).optional(),
  condition_label_preset: z.enum(CONDITION_LABEL_PRESETS).optional(),
  assistant_name: z.string().trim().max(40).optional(),
  chat_greeting: z.string().trim().max(240).optional(),
  chat_fallback_copy: z.string().trim().max(280).optional(),
  zero_result_heading: z.string().trim().max(120).optional(),
  zero_result_body: z.string().trim().max(280).optional(),
  negotiation_processing_copy: z.string().trim().max(120).optional(),
  negotiation_non_negotiable_copy: z.string().trim().max(240).optional(),
  llms_summary: z.string().trim().max(400).optional(),
  allow_agent_discovery: z.boolean().optional(),
});

export type StorefrontBrandSettings = z.infer<
  typeof StorefrontBrandSettingsSchema
>;

const TEXT_SETTING_KEYS = [
  'assistant_name',
  'chat_greeting',
  'chat_fallback_copy',
  'zero_result_heading',
  'zero_result_body',
  'negotiation_processing_copy',
  'negotiation_non_negotiable_copy',
  'llms_summary',
] as const;

/**
 * Safely parses and normalizes a raw `storefront_brand_settings` JSONB object.
 * Drops unknown keys and blank text values so cleared fields fall back cleanly
 * to tenant or platform defaults while preserving explicit enum and boolean
 * choices (such as `allow_agent_discovery: false`).
 */
export function normalizeStorefrontBrandSettings(
  input: unknown
): StorefrontBrandSettings {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {};
  }

  const parsed = StorefrontBrandSettingsSchema.safeParse(input);
  if (!parsed.success) {
    return {};
  }

  const normalized: StorefrontBrandSettings = {};

  if (parsed.data.seo_title_separator !== undefined) {
    normalized.seo_title_separator = parsed.data.seo_title_separator;
  }

  if (parsed.data.condition_label_preset !== undefined) {
    normalized.condition_label_preset = parsed.data.condition_label_preset;
  }

  for (const key of TEXT_SETTING_KEYS) {
    const value = parsed.data[key];
    if (value !== undefined && value.length > 0) {
      normalized[key] = value;
    }
  }

  if (parsed.data.allow_agent_discovery !== undefined) {
    normalized.allow_agent_discovery = parsed.data.allow_agent_discovery;
  }

  return normalized;
}
