import { describe, expect, it } from 'vitest';
import { normalizeProductReviewStats } from './normalize-product-review-stats';

describe('normalizeProductReviewStats', () => {
  it('normalizes get_product_rating_stats for both web and mobile callers', () => {
    expect(
      normalizeProductReviewStats([
        {
          average_rating: '4.6',
          review_count: 5,
          rating_distribution: { '5': 3, '4': 2, '3': 0, '2': 0, '1': 0 },
        },
      ])
    ).toEqual({
      average_rating: 4.6,
      review_count: 5,
      rating_distribution: { '5': 3, '4': 2, '3': 0, '2': 0, '1': 0 },
      averageRating: 4.6,
      reviewCount: 5,
      distribution: { '5': 3, '4': 2, '3': 0, '2': 0, '1': 0 },
    });
  });

  it('returns zeroed stats with null average_rating when reviewCount is 0', () => {
    const empty = normalizeProductReviewStats([]);
    expect(empty.average_rating).toBeNull();
    expect(empty.averageRating).toBe(0);
    expect(empty.reviewCount).toBe(0);
    expect(empty.distribution).toEqual({
      '5': 0,
      '4': 0,
      '3': 0,
      '2': 0,
      '1': 0,
    });
  });
});
