import { describe, expect, it } from 'vitest';
import {
  CONDITION_LABEL_PRESETS,
  normalizeStorefrontBrandSettings,
  SEO_TITLE_SEPARATORS,
  StorefrontBrandSettingsSchema,
} from './storefront-brand-settings';

describe('StorefrontBrandSettingsSchema', () => {
  it('accepts an empty object because all settings are optional', () => {
    expect(StorefrontBrandSettingsSchema.safeParse({})).toEqual({
      success: true,
      data: {},
    });
  });

  it('trims valid string values and preserves enums and booleans', () => {
    const result = StorefrontBrandSettingsSchema.safeParse({
      seo_title_separator: '—',
      condition_label_preset: 'nigerian_electronics',
      assistant_name: '  Ekaette  ',
      chat_greeting: '  Hi there! How can we help today?  ',
      chat_fallback_copy: '  Try again in a moment or message support.  ',
      zero_result_heading: '  Nothing matched right now  ',
      zero_result_body: '  Tell us what you need and we can source it.  ',
      negotiation_processing_copy: '  Confirming the best desk price  ',
      negotiation_non_negotiable_copy: '  Already at our lowest price.  ',
      llms_summary: '  Trusted phones, laptops, swaps, and Pay Small Small.  ',
      allow_agent_discovery: false,
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({
        seo_title_separator: '—',
        condition_label_preset: 'nigerian_electronics',
        assistant_name: 'Ekaette',
        chat_greeting: 'Hi there! How can we help today?',
        chat_fallback_copy: 'Try again in a moment or message support.',
        zero_result_heading: 'Nothing matched right now',
        zero_result_body: 'Tell us what you need and we can source it.',
        negotiation_processing_copy: 'Confirming the best desk price',
        negotiation_non_negotiable_copy: 'Already at our lowest price.',
        llms_summary: 'Trusted phones, laptops, swaps, and Pay Small Small.',
        allow_agent_discovery: false,
      });
    }
  });

  it('supports every configured separator and condition preset', () => {
    for (const separator of SEO_TITLE_SEPARATORS) {
      expect(
        StorefrontBrandSettingsSchema.safeParse({
          seo_title_separator: separator,
        }).success
      ).toBe(true);
    }

    for (const preset of CONDITION_LABEL_PRESETS) {
      expect(
        StorefrontBrandSettingsSchema.safeParse({
          condition_label_preset: preset,
        }).success
      ).toBe(true);
    }
  });

  it('rejects unsupported enums, non-booleans, and oversized strings', () => {
    expect(
      StorefrontBrandSettingsSchema.safeParse({
        seo_title_separator: '::',
      }).success
    ).toBe(false);

    expect(
      StorefrontBrandSettingsSchema.safeParse({
        condition_label_preset: 'uk_cars',
      }).success
    ).toBe(false);

    expect(
      StorefrontBrandSettingsSchema.safeParse({
        allow_agent_discovery: 'yes',
      }).success
    ).toBe(false);

    const maxLengths = [
      ['assistant_name', 40],
      ['chat_greeting', 240],
      ['chat_fallback_copy', 280],
      ['zero_result_heading', 120],
      ['zero_result_body', 280],
      ['negotiation_processing_copy', 120],
      ['negotiation_non_negotiable_copy', 240],
      ['llms_summary', 400],
    ] as const;

    for (const [field, max] of maxLengths) {
      expect(
        StorefrontBrandSettingsSchema.safeParse({
          [field]: 'a'.repeat(max),
        }).success,
        `${field} at max=${max}`
      ).toBe(true);
      expect(
        StorefrontBrandSettingsSchema.safeParse({
          [field]: 'a'.repeat(max + 1),
        }).success,
        `${field} at max+1=${max + 1}`
      ).toBe(false);

      // Astral-plane emoji boundary: max code points (max + 1 UTF-16 units)
      // must pass Zod and normalizeStorefrontBrandSettings identically to
      // PostgreSQL pg_catalog.length(), while max + 1 code points fail both.
      const emojiAtMax = `${'a'.repeat(max - 1)}🚀`;
      expect(emojiAtMax.length).toBe(max + 1);
      expect(
        StorefrontBrandSettingsSchema.safeParse({ [field]: emojiAtMax })
          .success,
        `${field} emoji at max=${max} code points`
      ).toBe(true);
      expect(
        normalizeStorefrontBrandSettings({ [field]: emojiAtMax }),
        `${field} normalizer matches Zod at emoji max=${max}`
      ).toEqual({ [field]: emojiAtMax });

      const emojiOverMax = `${'a'.repeat(max)}🚀`;
      expect(
        StorefrontBrandSettingsSchema.safeParse({ [field]: emojiOverMax })
          .success,
        `${field} emoji at max+1=${max + 1} code points`
      ).toBe(false);
      expect(
        normalizeStorefrontBrandSettings({ [field]: emojiOverMax }),
        `${field} normalizer drops emoji at max+1=${max + 1}`
      ).toEqual({});
    }
  });

  it('rejects unknown keys strictly to match the DB CHECK allowlist', () => {
    const result = StorefrontBrandSettingsSchema.safeParse({
      assistant_name: 'Helper',
      secret_api_key: 'should-not-persist',
    });

    expect(result.success).toBe(false);
  });
  it('re-exports normalizeStorefrontBrandSettings from the shared schema entry', () => {
    expect(
      normalizeStorefrontBrandSettings({
        assistant_name: '  Helper  ',
        allow_agent_discovery: false,
        unknown_key: 'dropped',
      })
    ).toEqual({
      assistant_name: 'Helper',
      allow_agent_discovery: false,
    });
  });
});
