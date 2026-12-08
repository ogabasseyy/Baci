import { describe, expect, it } from 'vitest';
import {
  CONDITION_LABEL_PRESETS,
  normalizeStorefrontBrandSettings,
  SEO_TITLE_SEPARATORS,
  STOREFRONT_BRAND_TEXT_MAX_LENGTHS,
} from './storefront-brand-settings';

describe('normalizeStorefrontBrandSettings', () => {
  it('trims valid strings and preserves every supported separator, preset, and boolean', () => {
    expect(
      normalizeStorefrontBrandSettings({
        seo_title_separator: '—',
        condition_label_preset: 'nigerian_electronics',
        assistant_name: '  Ekaette  ',
        chat_greeting: '  Hi there! How can we help today?  ',
        chat_fallback_copy: '  Try again in a moment or message support.  ',
        zero_result_heading: '  Nothing matched right now  ',
        zero_result_body: '  Tell us what you need and we can source it.  ',
        negotiation_processing_copy: '  Confirming the best desk price  ',
        negotiation_non_negotiable_copy: '  Already at our lowest price.  ',
        llms_summary:
          '  Trusted phones, laptops, swaps, and Pay Small Small.  ',
        allow_agent_discovery: true,
      })
    ).toEqual({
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
      allow_agent_discovery: true,
    });

    for (const separator of SEO_TITLE_SEPARATORS) {
      expect(
        normalizeStorefrontBrandSettings({ seo_title_separator: separator })
      ).toEqual({ seo_title_separator: separator });
    }

    for (const preset of CONDITION_LABEL_PRESETS) {
      expect(
        normalizeStorefrontBrandSettings({ condition_label_preset: preset })
      ).toEqual({ condition_label_preset: preset });
    }
  });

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
      normalizeStorefrontBrandSettings({
        seo_title_separator: 'bad',
        condition_label_preset: 'uk_cars',
        allow_agent_discovery: undefined,
      })
    ).toEqual({});

    for (const corruptContainer of ['invalid', 42, true, []]) {
      expect(normalizeStorefrontBrandSettings(corruptContainer)).toEqual({
        allow_agent_discovery: false,
      });
    }

    for (const malformedFlag of ['false', 'yes', 0, 1, null, {}]) {
      expect(
        normalizeStorefrontBrandSettings({
          allow_agent_discovery: malformedFlag,
        })
      ).toEqual({ allow_agent_discovery: false });
    }
  });

  it('enforces max lengths and preserves valid sibling fields when another field is invalid', () => {
    for (const [key, max] of Object.entries(
      STOREFRONT_BRAND_TEXT_MAX_LENGTHS
    )) {
      expect(
        normalizeStorefrontBrandSettings({ [key]: 'a'.repeat(max) })
      ).toEqual({ [key]: 'a'.repeat(max) });
      expect(
        normalizeStorefrontBrandSettings({ [key]: 'a'.repeat(max + 1) })
      ).toEqual({});
    }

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

  it('drops over-length display copy without altering default-allow discovery when allow_agent_discovery is absent, and never re-enables an explicit false opt-out', () => {
    expect(
      normalizeStorefrontBrandSettings({
        chat_greeting: 'g'.repeat(
          STOREFRONT_BRAND_TEXT_MAX_LENGTHS.chat_greeting + 10
        ),
      })
    ).toEqual({});

    expect(
      normalizeStorefrontBrandSettings({
        chat_greeting: 'g'.repeat(
          STOREFRONT_BRAND_TEXT_MAX_LENGTHS.chat_greeting + 10
        ),
        allow_agent_discovery: false,
      })
    ).toEqual({
      allow_agent_discovery: false,
    });
  });
});
