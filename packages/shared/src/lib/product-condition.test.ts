import { describe, expect, it } from 'vitest';
import {
  formatCanonicalProductConditionLabel,
  formatProductConditionDisplayLabel,
  getCanonicalProductConditionPreferenceRank,
  normalizeCanonicalProductCondition,
  sortCanonicalProductConditionsByPreference,
  toGoogleListingCondition,
  toSchemaItemConditionUri,
} from './product-condition';

describe('normalizeCanonicalProductCondition', () => {
  it('preserves canonical conditions', () => {
    expect(normalizeCanonicalProductCondition('new')).toBe('new');
    expect(normalizeCanonicalProductCondition('used')).toBe('used');
    expect(normalizeCanonicalProductCondition('open_box')).toBe('open_box');
  });

  it('maps uk_used to used and refurbished to open_box', () => {
    expect(normalizeCanonicalProductCondition('uk_used')).toBe('used');
    expect(normalizeCanonicalProductCondition('UK Used')).toBe('used');
    expect(normalizeCanonicalProductCondition('refurbished')).toBe('open_box');
    expect(normalizeCanonicalProductCondition('Refurbished')).toBe('open_box');
  });

  it('returns an empty string for unsupported values', () => {
    expect(normalizeCanonicalProductCondition('premium_used')).toBe('');
    expect(normalizeCanonicalProductCondition(null)).toBe('');
    expect(normalizeCanonicalProductCondition(undefined)).toBe('');
  });
});

describe('formatCanonicalProductConditionLabel', () => {
  it('formats canonical labels after alias normalization', () => {
    expect(formatCanonicalProductConditionLabel('uk_used')).toBe('Used');
    expect(formatCanonicalProductConditionLabel('refurbished')).toBe(
      'Open Box'
    );
    expect(formatCanonicalProductConditionLabel('open_box')).toBe('Open Box');
  });
});

describe('formatProductConditionDisplayLabel', () => {
  it('defaults to standard labels for generic merchants', () => {
    expect(formatProductConditionDisplayLabel('new')).toBe('New');
    expect(formatProductConditionDisplayLabel('open_box')).toBe('Open Box');
    expect(formatProductConditionDisplayLabel('used')).toBe('Used');
    expect(formatProductConditionDisplayLabel('uk_used', 'standard')).toBe(
      'Used'
    );
    expect(formatProductConditionDisplayLabel('refurbished', 'standard')).toBe(
      'Open Box'
    );
  });

  it('formats Nigerian electronics display labels without changing canonical mapping', () => {
    expect(
      formatProductConditionDisplayLabel('new', 'nigerian_electronics')
    ).toBe('Brand New');
    expect(
      formatProductConditionDisplayLabel('open_box', 'nigerian_electronics')
    ).toBe('Open Box');
    expect(
      formatProductConditionDisplayLabel('refurbished', 'nigerian_electronics')
    ).toBe('Open Box');
    expect(
      formatProductConditionDisplayLabel('used', 'nigerian_electronics')
    ).toBe('Tested UK Used');
    expect(
      formatProductConditionDisplayLabel('uk_used', 'nigerian_electronics')
    ).toBe('Tested UK Used');
  });

  it('returns undefined for unsupported or blank values', () => {
    expect(
      formatProductConditionDisplayLabel('premium_used', 'nigerian_electronics')
    ).toBeUndefined();
    expect(
      formatProductConditionDisplayLabel(null, 'nigerian_electronics')
    ).toBeUndefined();
    expect(formatProductConditionDisplayLabel(undefined)).toBeUndefined();
  });
});

describe('condition preference helpers', () => {
  it('prefers used before open box before new', () => {
    expect(getCanonicalProductConditionPreferenceRank('used')).toBe(0);
    expect(getCanonicalProductConditionPreferenceRank('open_box')).toBe(1);
    expect(getCanonicalProductConditionPreferenceRank('new')).toBe(2);
  });

  it('sorts and deduplicates conditions by storefront preference', () => {
    expect(
      sortCanonicalProductConditionsByPreference([
        'new',
        'used',
        'refurbished',
        'uk_used',
        'open_box',
      ])
    ).toEqual(['used', 'open_box', 'new']);
  });
});

describe('toGoogleListingCondition', () => {
  it('maps canonical internal conditions to Google listing values', () => {
    expect(toGoogleListingCondition('new')).toBe('new');
    expect(toGoogleListingCondition('used')).toBe('used');
    expect(toGoogleListingCondition('open_box')).toBe('refurbished');
  });

  it('maps legacy aliases to the same Google listing values', () => {
    expect(toGoogleListingCondition('uk_used')).toBe('used');
    expect(toGoogleListingCondition('refurbished')).toBe('refurbished');
  });

  it('returns undefined for unsupported values', () => {
    expect(toGoogleListingCondition('premium_used')).toBeUndefined();
    expect(toGoogleListingCondition(undefined)).toBeUndefined();
  });
});

describe('toSchemaItemConditionUri', () => {
  it('returns the correct Schema.org itemCondition URI', () => {
    expect(toSchemaItemConditionUri('new')).toBe(
      'https://schema.org/NewCondition'
    );
    expect(toSchemaItemConditionUri('used')).toBe(
      'https://schema.org/UsedCondition'
    );
    expect(toSchemaItemConditionUri('open_box')).toBe(
      'https://schema.org/RefurbishedCondition'
    );
  });

  it('returns undefined for unsupported values', () => {
    expect(toSchemaItemConditionUri('premium_used')).toBeUndefined();
  });
});
