import { z } from 'zod';

export const SEO_TITLE_SEPARATORS = ['|', '—', '-'] as const;
export type SeoTitleSeparator = (typeof SEO_TITLE_SEPARATORS)[number];

export const CONDITION_LABEL_PRESETS = [
  'standard',
  'nigerian_electronics',
] as const;
export type ConditionLabelPreset = (typeof CONDITION_LABEL_PRESETS)[number];

/**
 * Public-facing storefront brand voice, SERP separator, and AI discovery
 * settings stored in `public.merchants.storefront_brand_settings`.
 *
 * SECURITY: Direct column `SELECT` on `merchants.storefront_brand_settings` is
 * revoked from `PUBLIC`, `anon`, and `authenticated`. Authenticated dashboard
 * reads flow strictly through `public.get_user_merchant_context()` (gated on
 * `v_is_owner OR v_can_settings`), writes flow through the guarded
 * `settings:edit` + OCC RPC (`update_merchant_identity_settings`), and public
 * storefront reads flow exclusively through the published-only snapshot RPCs
 * (`resolve_storefront_cached_merchant` /
 * `resolve_storefront_public_snapshot_v2`). Future keys added to this schema
 * MUST remain strictly non-sensitive display copy or public feature flags —
 * NEVER store secrets, PII, API keys, or private tokens here.
 */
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
 * Safely parses and normalizes a raw `storefront_brand_settings` JSONB object
 * using per-field validation. Drops unknown, invalid, and blank text fields
 * individually so one malformed key never wipes valid settings (such as
 * `allow_agent_discovery: false`). Fails closed (`allow_agent_discovery: false`)
 * when a non-null container is malformed or `allow_agent_discovery` is present
 * with a non-boolean value.
 */
export function normalizeStorefrontBrandSettings(
  input: unknown
): StorefrontBrandSettings {
  if (input === null || input === undefined) {
    return {};
  }

  if (typeof input !== 'object' || Array.isArray(input)) {
    return { allow_agent_discovery: false };
  }

  const record = input as Record<string, unknown>;
  const shape = StorefrontBrandSettingsSchema.shape;
  const normalized: StorefrontBrandSettings = {};

  const separator = shape.seo_title_separator.safeParse(
    record.seo_title_separator
  );
  if (separator.success && separator.data !== undefined) {
    normalized.seo_title_separator = separator.data;
  }

  const preset = shape.condition_label_preset.safeParse(
    record.condition_label_preset
  );
  if (preset.success && preset.data !== undefined) {
    normalized.condition_label_preset = preset.data;
  }

  for (const key of TEXT_SETTING_KEYS) {
    const parsed = shape[key].safeParse(record[key]);
    if (parsed.success && parsed.data !== undefined && parsed.data.length > 0) {
      normalized[key] = parsed.data;
    }
  }

  if (
    Object.prototype.hasOwnProperty.call(record, 'allow_agent_discovery') &&
    record.allow_agent_discovery !== undefined
  ) {
    const allowDiscovery = shape.allow_agent_discovery.safeParse(
      record.allow_agent_discovery
    );
    normalized.allow_agent_discovery =
      allowDiscovery.success && allowDiscovery.data !== undefined
        ? allowDiscovery.data
        : false;
  }

  return normalized;
}
