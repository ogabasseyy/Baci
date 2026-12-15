import type { Product } from './products';

export interface ProductSchemaReviewItem {
  '@type': 'Review';
  author: {
    '@type': 'Person';
    name: string;
  };
  datePublished?: string;
  reviewBody: string;
  reviewRating: {
    '@type': 'Rating';
    ratingValue: number;
    bestRating: '5';
    worstRating: '1';
  };
}

/**
 * Builds the validated Schema.org `Review[]` array for `Product` / `ProductGroup`
 * JSON-LD, omitting reviews altogether when `review_count` is explicitly `0`,
 * filtering out empty `reviewBody` or out-of-range ratings, sorting descending
 * by rating, and guarding optional `datePublished`.
 */
export function buildProductSchemaReviews(
  product: Pick<Product, 'review_count' | 'reviews'>
): ProductSchemaReviewItem[] | undefined {
  if (
    (product.review_count !== undefined && product.review_count <= 0) ||
    !product.reviews ||
    product.reviews.length === 0
  ) {
    return undefined;
  }

  const validReviews = product.reviews.filter(
    (review) =>
      typeof review.reviewBody === 'string' &&
      review.reviewBody.trim().length > 0 &&
      Number.isFinite(review.reviewRating) &&
      review.reviewRating >= 1 &&
      review.reviewRating <= 5
  );

  if (validReviews.length === 0) {
    return undefined;
  }

  const sortedReviews = [...validReviews].sort(
    (left, right) => right.reviewRating - left.reviewRating
  );

  return sortedReviews.map((review) => {
    const datePublished = review.datePublished?.trim();
    return {
      '@type': 'Review',
      author: {
        '@type': 'Person',
        name: review.author.trim() || 'Anonymous',
      },
      ...(datePublished && { datePublished }),
      reviewBody: review.reviewBody.trim(),
      reviewRating: {
        '@type': 'Rating',
        ratingValue: review.reviewRating,
        bestRating: '5',
        worstRating: '1',
      },
    };
  });
}
