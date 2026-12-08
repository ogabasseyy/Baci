export const SEO_TITLE_SEPARATORS = ['|', '—', '-'] as const;
export type SeoTitleSeparator = (typeof SEO_TITLE_SEPARATORS)[number];

export const CONDITION_LABEL_PRESETS = [
  'standard',
  'nigerian_electronics',
] as const;
export type ConditionLabelPreset = (typeof CONDITION_LABEL_PRESETS)[number];

export const STOREFRONT_BRAND_TEXT_MAX_LENGTHS = {
  assistant_name: 40,
  chat_greeting: 240,
  chat_fallback_copy: 280,
  zero_result_heading: 120,
  zero_result_body: 280,
  negotiation_processing_copy: 120,
  negotiation_non_negotiable_copy: 240,
  llms_summary: 400,
} as const;

export type StorefrontBrandTextSettingKey =
  keyof typeof STOREFRONT_BRAND_TEXT_MAX_LENGTHS;

export interface StorefrontBrandSettings {
  seo_title_separator?: SeoTitleSeparator;
  condition_label_preset?: ConditionLabelPreset;
  assistant_name?: string;
  chat_greeting?: string;
  chat_fallback_copy?: string;
  zero_result_heading?: string;
  zero_result_body?: string;
  negotiation_processing_copy?: string;
  negotiation_non_negotiable_copy?: string;
  llms_summary?: string;
  allow_agent_discovery?: boolean;
}

const SEO_TITLE_SEPARATOR_SET = new Set<string>(SEO_TITLE_SEPARATORS);
const CONDITION_LABEL_PRESET_SET = new Set<string>(CONDITION_LABEL_PRESETS);
const TEXT_SETTING_KEYS = Object.keys(
  STOREFRONT_BRAND_TEXT_MAX_LENGTHS
) as StorefrontBrandTextSettingKey[];

/**
 * Counts Unicode scalar values (code points) to match PostgreSQL
 * `pg_catalog.length(text)` instead of UTF-16 code units, so astral-plane
 * characters such as emoji never disagree across Zod, SQL CHECK/RPC, and
 * storefront normalization.
 */
export function countUnicodeCodePoints(value: string): number {
  let count = 0;
  for (const _ of value) {
    count += 1;
  }
  return count;
}

/**
 * Safely parses and normalizes a raw `storefront_brand_settings` JSONB object
 * using per-field validation without pulling Zod into storefront client bundles.
 * Drops unknown, invalid, and blank text fields individually so one malformed
 * key never wipes valid settings (such as `allow_agent_discovery: false`).
 * Fails closed (`allow_agent_discovery: false`) when a non-null container is
 * malformed or `allow_agent_discovery` is present with a non-boolean value.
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
  const normalized: StorefrontBrandSettings = {};

  if (
    typeof record.seo_title_separator === 'string' &&
    SEO_TITLE_SEPARATOR_SET.has(record.seo_title_separator)
  ) {
    normalized.seo_title_separator =
      record.seo_title_separator as SeoTitleSeparator;
  }

  if (
    typeof record.condition_label_preset === 'string' &&
    CONDITION_LABEL_PRESET_SET.has(record.condition_label_preset)
  ) {
    normalized.condition_label_preset =
      record.condition_label_preset as ConditionLabelPreset;
  }

  for (const key of TEXT_SETTING_KEYS) {
    const rawValue = record[key];
    if (typeof rawValue !== 'string') {
      continue;
    }
    const trimmed = rawValue.trim();
    const codePointLength = countUnicodeCodePoints(trimmed);
    if (
      codePointLength > 0 &&
      codePointLength <= STOREFRONT_BRAND_TEXT_MAX_LENGTHS[key]
    ) {
      normalized[key] = trimmed;
    }
  }

  if (
    Object.keys(record).includes('allow_agent_discovery') &&
    record.allow_agent_discovery !== undefined
  ) {
    normalized.allow_agent_discovery =
      typeof record.allow_agent_discovery === 'boolean'
        ? record.allow_agent_discovery
        : false;
  }

  return normalized;
}
