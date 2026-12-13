import { z } from 'zod';
import {
  CONDITION_LABEL_PRESETS,
  type ConditionLabelPreset,
  countUnicodeCodePoints,
  normalizeStorefrontBrandSettings,
  SEO_TITLE_SEPARATORS,
  type SeoTitleSeparator,
  STOREFRONT_BRAND_TEXT_MAX_LENGTHS,
  type StorefrontBrandSettings,
} from '../lib/storefront-brand-settings';

export {
  CONDITION_LABEL_PRESETS,
  type ConditionLabelPreset,
  countUnicodeCodePoints,
  normalizeStorefrontBrandSettings,
  SEO_TITLE_SEPARATORS,
  type SeoTitleSeparator,
  STOREFRONT_BRAND_TEXT_MAX_LENGTHS,
  type StorefrontBrandSettings,
};

function brandTextField(maxCodePoints: number) {
  return z
    .string()
    .trim()
    .refine((value) => countUnicodeCodePoints(value) <= maxCodePoints, {
      message: `Must be at most ${maxCodePoints} characters`,
    })
    .optional();
}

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
    assistant_name: brandTextField(
      STOREFRONT_BRAND_TEXT_MAX_LENGTHS.assistant_name
    ),
    chat_greeting: brandTextField(
      STOREFRONT_BRAND_TEXT_MAX_LENGTHS.chat_greeting
    ),
    chat_fallback_copy: brandTextField(
      STOREFRONT_BRAND_TEXT_MAX_LENGTHS.chat_fallback_copy
    ),
    zero_result_heading: brandTextField(
      STOREFRONT_BRAND_TEXT_MAX_LENGTHS.zero_result_heading
    ),
    zero_result_body: brandTextField(
      STOREFRONT_BRAND_TEXT_MAX_LENGTHS.zero_result_body
    ),
    negotiation_processing_copy: brandTextField(
      STOREFRONT_BRAND_TEXT_MAX_LENGTHS.negotiation_processing_copy
    ),
    negotiation_non_negotiable_copy: brandTextField(
      STOREFRONT_BRAND_TEXT_MAX_LENGTHS.negotiation_non_negotiable_copy
    ),
    llms_summary: brandTextField(
      STOREFRONT_BRAND_TEXT_MAX_LENGTHS.llms_summary
    ),
    allow_agent_discovery: z.boolean().optional(),
  })
  .strict();
