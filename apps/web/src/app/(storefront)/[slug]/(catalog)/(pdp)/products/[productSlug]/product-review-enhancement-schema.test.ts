import { describe, expect, it } from 'vitest';
import { buildProductReviewEnhancementSchema } from './product-review-enhancement-schema';

const productName = 'Anchor Flagship';
const productUrl = 'https://ogabassey.com/products/anchor-flagship';

describe('buildProductReviewEnhancementSchema', () => {
  it('returns null when there are no approved reviews to enrich', () => {
    expect(
      buildProductReviewEnhancementSchema({
        productName,
        productUrl,
        reviewStats: { averageRating: 0, totalReviews: 0 },
        recentReviews: [],
      })
    ).toBeNull();

    expect(
      buildProductReviewEnhancementSchema({
        productName,
        productUrl,
        reviewStats: null,
        recentReviews: null,
      })
    ).toBeNull();
  });

  it('emits a url-matched Product block with aggregateRating, HTML-stripped reviews sorted by rating desc, and omits star-only empty-body entries', () => {
    const schema = buildProductReviewEnhancementSchema({
      productName,
      productUrl,
      reviewStats: { averageRating: 4.34, totalReviews: 3 },
      recentReviews: [
        {
          rating: 3,
          reviewer_name: '<b>Ada</b>',
          review_text: '<p>Good value</p>',
          created_at: '2026-05-01T10:00:00.000Z',
        },
        {
          rating: 5,
          reviewer_name: null,
          review_text: '<strong> crisp OLED screen </strong>',
          created_at: null,
        },
        {
          rating: 5,
          reviewer_name: 'StarOnly',
          review_text: '   ',
          created_at: '2026-05-02T10:00:00.000Z',
        },
      ],
    });

    expect(schema).not.toBeNull();
    expect(schema?.url).toBe(productUrl);
    expect(schema?.name).toBe(productName);
    expect(schema?.['@type']).toBe('Product');
    expect(schema?.aggregateRating).toEqual({
      '@type': 'AggregateRating',
      ratingValue: 4.3,
      reviewCount: 3,
      bestRating: 5,
      worstRating: 1,
    });
    expect(
      schema?.review?.map((entry) => entry.reviewRating.ratingValue)
    ).toEqual([5, 3]);
    expect(schema?.review?.[0]?.author.name).toBe('Anonymous');
    expect(schema?.review?.[0]?.reviewBody).toBe('crisp OLED screen');
    expect(schema?.review?.[0]).not.toHaveProperty('datePublished');
    expect(schema?.review?.[1]?.author.name).toBe('Ada');
    expect(schema?.review?.[1]?.reviewBody).toBe('Good value');
    expect(schema?.review?.[1]?.datePublished).toBe('2026-05-01T10:00:00.000Z');
  });

  it('emits aggregateRating without a review array when all reviews are star-only or empty', () => {
    const schema = buildProductReviewEnhancementSchema({
      productName,
      productUrl,
      reviewStats: { averageRating: 4.8, totalReviews: 12 },
      recentReviews: [
        {
          rating: 5,
          reviewer_name: 'Buyer',
          review_text: null,
          created_at: '2026-05-02T10:00:00.000Z',
        },
      ],
    });

    expect(schema?.aggregateRating?.reviewCount).toBe(12);
    expect(schema?.review).toBeUndefined();
  });

  it('emits reviews without aggregateRating when stats report zero total', () => {
    const schema = buildProductReviewEnhancementSchema({
      productName,
      productUrl,
      reviewStats: { averageRating: 0, totalReviews: 0 },
      recentReviews: [
        {
          rating: 4,
          reviewer_name: 'Ola',
          review_text: 'Solid',
          created_at: '2026-05-03T10:00:00.000Z',
        },
      ],
    });

    expect(schema?.aggregateRating).toBeUndefined();
    expect(schema?.review).toHaveLength(1);
  });
});
