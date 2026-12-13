import { describe, expect, it } from 'vitest';
import {
  buildNormalizedBrandSettingsPatch,
  validateBrandSettingsDraft,
} from './build-brand-settings-patch';

describe('validateBrandSettingsDraft', () => {
  it('returns null for a valid brand settings draft', () => {
    expect(
      validateBrandSettingsDraft({
        seo_title_separator: '—',
        condition_label_preset: 'standard',
        assistant_name: 'Amina',
        allow_agent_discovery: false,
      })
    ).toBeNull();
  });

  it('returns field-keyed validation errors for oversized or invalid fields', () => {
    const errors = validateBrandSettingsDraft({
      assistant_name: 'a'.repeat(45),
      llms_summary: 'b'.repeat(405),
    });

    expect(errors).not.toBeNull();
    expect(errors?.assistant_name).toBeDefined();
    expect(errors?.llms_summary).toBeDefined();
  });
  it('rejects unknown keys in validateBrandSettingsDraft to match the DB CHECK allowlist', () => {
    const errors = validateBrandSettingsDraft({
      assistant_name: 'Amina',
      rogue_setting: 'nope',
    } as Record<string, unknown> as Parameters<
      typeof validateBrandSettingsDraft
    >[0]);

    expect(errors).not.toBeNull();
    expect(errors?._form).toMatch(/rogue_setting|unrecognized/i);
  });
});

describe('buildNormalizedBrandSettingsPatch', () => {
  it('keeps intentionally cleared UI fields omitted instead of resurrecting them from baseline', () => {
    const result = buildNormalizedBrandSettingsPatch(
      {
        seo_title_separator: '-',
        allow_agent_discovery: true,
      },
      {
        seo_title_separator: '|',
        assistant_name: 'Old Assistant',
        chat_greeting: 'Old greeting',
        zero_result_heading: 'Old heading',
        llms_summary: 'Old summary',
      }
    );

    expect(result).toEqual({
      seo_title_separator: '-',
      allow_agent_discovery: true,
    });
    expect(result.assistant_name).toBeUndefined();
    expect(result.chat_greeting).toBeUndefined();
    expect(result.zero_result_heading).toBeUndefined();
    expect(result.llms_summary).toBeUndefined();
  });

  it('preserves non-UI negotiation copy fields from baseline unless explicitly overridden', () => {
    const preserved = buildNormalizedBrandSettingsPatch(
      {
        assistant_name: '  Bola  ',
      },
      {
        negotiation_processing_copy: 'Reviewing your offer...',
        negotiation_non_negotiable_copy: 'Fixed storefront price.',
      }
    );

    expect(preserved).toEqual({
      assistant_name: 'Bola',
      negotiation_processing_copy: 'Reviewing your offer...',
      negotiation_non_negotiable_copy: 'Fixed storefront price.',
    });

    const overridden = buildNormalizedBrandSettingsPatch(
      {
        negotiation_processing_copy: 'Custom checking...',
      },
      {
        negotiation_processing_copy: 'Old checking...',
        negotiation_non_negotiable_copy: 'Fixed storefront price.',
      }
    );

    expect(overridden).toEqual({
      negotiation_processing_copy: 'Custom checking...',
      negotiation_non_negotiable_copy: 'Fixed storefront price.',
    });
  });

  it('throws a validation error when the merged payload violates schema constraints', () => {
    expect(() =>
      buildNormalizedBrandSettingsPatch(
        {
          assistant_name: 'x'.repeat(45),
        },
        undefined
      )
    ).toThrow();
  });

  it('throws a validation error when an unknown key is present in the draft', () => {
    expect(() =>
      buildNormalizedBrandSettingsPatch(
        {
          assistant_name: 'Bola',
          secret_token: 'do-not-save',
        } as Record<string, unknown> as Parameters<
          typeof buildNormalizedBrandSettingsPatch
        >[0],
        undefined
      )
    ).toThrow(/secret_token|unrecognized/i);
  });
});
