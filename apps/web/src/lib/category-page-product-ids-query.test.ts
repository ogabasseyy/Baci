import { describe, expect, it } from 'vitest';
import {
  extractCategoryPageProductIds,
  sanitizeLegacyCategorySearchTerm,
} from './category-page-product-ids-query';

describe('sanitizeLegacyCategorySearchTerm', () => {
  it('returns empty string for wildcard-only or PostgREST grammar-only inputs', () => {
    for (const input of ['*', '***', '%', '_', '(),.%*', '  % _ \\  ']) {
      expect(sanitizeLegacyCategorySearchTerm(input)).toBe('');
    }
  });

  it('escapes literal SQL LIKE wildcards while stripping PostgREST .or() grammar characters', () => {
    expect(sanitizeLegacyCategorySearchTerm('100% Cotton')).toBe(
      '100\\% Cotton'
    );
    expect(sanitizeLegacyCategorySearchTerm('smart_phones')).toBe(
      'smart\\_phones'
    );
    expect(sanitizeLegacyCategorySearchTerm('*Smartphones(2026),')).toBe(
      'Smartphones2026'
    );
  });
});

describe('extractCategoryPageProductIds', () => {
  it('extracts truthy string IDs and skips empty rows', () => {
    expect(
      extractCategoryPageProductIds([
        { id: 'p-1' },
        { id: null },
        {},
        { id: 'p-2' },
      ])
    ).toEqual(['p-1', 'p-2']);
    expect(extractCategoryPageProductIds(null)).toEqual([]);
  });
});
