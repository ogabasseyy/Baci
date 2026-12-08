import { z } from 'zod';
import {
  CONDITION_LABEL_PRESETS,
  type ConditionLabelPreset,
  normalizeStorefrontBrandSettings,
  SEO_TITLE_SEPARATORS,
  type SeoTitleSeparator,
  STOREFRONT_BRAND_TEXT_MAX_LENGTHS,
  type StorefrontBrandSettings,
} from '../lib/storefront-brand-settings';

export {
  CONDITION_LABEL_PRESETS,
  type ConditionLabelPreset,
  normalizeStorefrontBrandSettings,
  SEO_TITLE_SEPARATORS,
  type SeoTitleSeparator,
  STOREFRONT_BRAND_TEXT_MAX_LENGTHS,
  type StorefrontBrandSettings,
};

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
export const StorefrontBrandSettingsSchema = z
  .object({
    seo_title_separator: z.enum(SEO_TITLE_SEPARATORS).optional(),
    condition_label_preset: z.enum(CONDITION_LABEL_PRESETS).optional(),
    assistant_name: z
      .string()
      .trim()
      .max(STOREFRONT_BRAND_TEXT_MAX_LENGTHS.assistant_name)
      .optional(),
    chat_greeting: z
      .string()
      .trim()
      .max(STOREFRONT_BRAND_TEXT_MAX_LENGTHS.chat_greeting)
      .optional(),
    chat_fallback_copy: z
      .string()
      .trim()
      .max(STOREFRONT_BRAND_TEXT_MAX_LENGTHS.chat_fallback_copy)
      .optional(),
    zero_result_heading: z
      .string()
      .trim()
      .max(STOREFRONT_BRAND_TEXT_MAX_LENGTHS.zero_result_heading)
      .optional(),
    zero_result_body: z
      .string()
      .trim()
      .max(STOREFRONT_BRAND_TEXT_MAX_LENGTHS.zero_result_body)
      .optional(),
    negotiation_processing_copy: z
      .string()
      .trim()
      .max(STOREFRONT_BRAND_TEXT_MAX_LENGTHS.negotiation_processing_copy)
      .optional(),
    negotiation_non_negotiable_copy: z
      .string()
      .trim()
      .max(STOREFRONT_BRAND_TEXT_MAX_LENGTHS.negotiation_non_negotiable_copy)
      .optional(),
    llms_summary: z
      .string()
      .trim()
      .max(STOREFRONT_BRAND_TEXT_MAX_LENGTHS.llms_summary)
      .optional(),
    allow_agent_discovery: z.boolean().optional(),
  })
  .strict();
