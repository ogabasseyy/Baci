import { describe, expect, it } from 'vitest';
import { buildProductSchemaReviews } from './product-schema-reviews';

describe('buildProductSchemaReviews', () => {
  it('returns undefined when review_count is 0 or reviews are empty', () => {
    expect(
      buildProductSchemaReviews({
        review_count: 0,
        reviews: [
          {
            author: 'Ada',
            datePublished: '2026-06-01',
            reviewBody: 'Should be suppressed when review_count is 0',
            reviewRating: 5,
          },
        ],
      })
    ).toBeUndefined();

    expect(
      buildProductSchemaReviews({
        review_count: 3,
        reviews: [],
      })
    ).toBeUndefined();
  });

  it('filters out empty reviewBody and out-of-range ratings, sorts descending, and omits empty datePublished', () => {
    const result = buildProductSchemaReviews({
      review_count: 4,
      reviews: [
        {
          author: '  Chinedu  ',
          datePublished: '2026-07-10',
          reviewBody: '  Solid battery life  ',
          reviewRating: 4,
        },
        {
          author: '   ',
          datePublished: '   ',
          reviewBody: 'Crisp OLED display',
          reviewRating: 5,
        },
        {
          author: 'EmptyBody',
          datePublished: '2026-07-11',
          reviewBody: '   ',
          reviewRating: 5,
        },
        {
          author: 'InvalidRating',
          datePublished: '2026-07-12',
          reviewBody: 'Out of range rating',
          reviewRating: 6,
        },
      ],
    });

    expect(result).toEqual([
      {
        '@type': 'Review',
        author: { '@type': 'Person', name: 'Anonymous' },
        reviewBody: 'Crisp OLED display',
        reviewRating: {
          '@type': 'Rating',
          ratingValue: 5,
          bestRating: '5',
          worstRating: '1',
        },
      },
      {
        '@type': 'Review',
        author: { '@type': 'Person', name: 'Chinedu' },
        datePublished: '2026-07-10',
        reviewBody: 'Solid battery life',
        reviewRating: {
          '@type': 'Rating',
          ratingValue: 4,
          bestRating: '5',
          worstRating: '1',
        },
      },
    ]);
  });
});
