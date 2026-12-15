import { describe, expect, it } from 'vitest';
import {
  MAX_PRODUCT_REVIEW_AUTHOR_LENGTH,
  MAX_PRODUCT_REVIEW_BODY_LENGTH,
  normalizePlainReviewText,
  normalizeProductReviewDate,
} from './normalize-product-review-schema-text';

describe('normalize-product-review-schema-text', () => {
  it('exports standard Schema.org review body and author length caps', () => {
    expect(MAX_PRODUCT_REVIEW_BODY_LENGTH).toBe(280);
    expect(MAX_PRODUCT_REVIEW_AUTHOR_LENGTH).toBe(80);
  });

  it('strips HTML tags, collapses whitespace, and word-boundary truncates long strings', () => {
    expect(normalizePlainReviewText(null, 280)).toBe('');
    expect(
      normalizePlainReviewText('  <p>Great <b>OLED</b>   screen</p> ', 280)
    ).toBe('Great OLED screen');

    const longText = `${'Battery lasts all day with heavy camera use '.repeat(8)}`;
    const truncated = normalizePlainReviewText(longText, 80);
    expect(truncated.length).toBeLessThanOrEqual(80);
    expect(truncated.endsWith('...')).toBe(true);
  });

  it('normalizes full ISO timestamps and date-only strings while rejecting invalid dates', () => {
    expect(normalizeProductReviewDate(null)).toBe('');
    expect(normalizeProductReviewDate('   ')).toBe('');
    expect(normalizeProductReviewDate('not-a-date')).toBe('');
    expect(normalizeProductReviewDate('2026-08-14T11:23:00.000Z')).toBe(
      '2026-08-14T11:23:00.000Z'
    );
    expect(
      normalizeProductReviewDate('2026-08-14T11:23:00.000Z', {
        dateOnly: true,
      })
    ).toBe('2026-08-14');
    expect(
      normalizeProductReviewDate('August 14, 2026 UTC', {
        dateOnly: true,
      })
    ).toBe('2026-08-14');
  });
});
