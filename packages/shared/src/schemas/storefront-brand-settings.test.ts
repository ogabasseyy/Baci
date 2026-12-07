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
    }
  });

  it('strips unknown keys during parsing', () => {
    const result = StorefrontBrandSettingsSchema.safeParse({
      assistant_name: 'Helper',
      secret_api_key: 'should-not-persist',
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({ assistant_name: 'Helper' });
    }
  });
});

describe('normalizeStorefrontBrandSettings', () => {
  it('omits blank string values while keeping explicit false booleans and enums', () => {
    expect(
      normalizeStorefrontBrandSettings({
        seo_title_separator: '|',
        condition_label_preset: 'standard',
        assistant_name: '   ',
        chat_greeting: 'Hello!',
        llms_summary: '',
        allow_agent_discovery: false,
      })
    ).toEqual({
      seo_title_separator: '|',
      condition_label_preset: 'standard',
      chat_greeting: 'Hello!',
      allow_agent_discovery: false,
    });
  });

  it('returns an empty object for null/undefined/invalid non-discovery keys and fails closed on corrupt containers or malformed allow_agent_discovery', () => {
    expect(normalizeStorefrontBrandSettings(null)).toEqual({});
    expect(normalizeStorefrontBrandSettings(undefined)).toEqual({});
    expect(
      normalizeStorefrontBrandSettings({ seo_title_separator: 'bad' })
    ).toEqual({});
    expect(normalizeStorefrontBrandSettings('invalid')).toEqual({
      allow_agent_discovery: false,
    });
    expect(normalizeStorefrontBrandSettings([])).toEqual({
      allow_agent_discovery: false,
    });
    for (const malformedFlag of ['false', 'yes', 0, 1, null, {}]) {
      expect(
        normalizeStorefrontBrandSettings({
          allow_agent_discovery: malformedFlag,
        })
      ).toEqual({ allow_agent_discovery: false });
    }
  });

  it('preserves valid fields including allow_agent_discovery: false when another field is invalid', () => {
    expect(
      normalizeStorefrontBrandSettings({
        seo_title_separator: '::',
        condition_label_preset: 'nigerian_electronics',
        assistant_name: 'a'.repeat(41),
        chat_greeting: '  Welcome back!  ',
        zero_result_heading: '   ',
        llms_summary: 'Trusted electronics storefront.',
        allow_agent_discovery: false,
        unknown_key: 'dropped',
      })
    ).toEqual({
      condition_label_preset: 'nigerian_electronics',
      chat_greeting: 'Welcome back!',
      llms_summary: 'Trusted electronics storefront.',
      allow_agent_discovery: false,
    });
  });
});
