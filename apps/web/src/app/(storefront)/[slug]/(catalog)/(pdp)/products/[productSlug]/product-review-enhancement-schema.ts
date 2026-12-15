import {
  type AggregateRatingSchema,
  generateAggregateRating,
} from '@/lib/seo-utils';
import {
  MAX_PRODUCT_REVIEW_AUTHOR_LENGTH,
  MAX_PRODUCT_REVIEW_BODY_LENGTH,
  normalizePlainReviewText,
  normalizeProductReviewDate,
} from '@/lib/storefront-product/normalize-product-review-schema-text';

interface PdpReviewStats {
  averageRating: number;
  totalReviews: number;
}

interface PdpRecentReview {
  rating: number;
  reviewer_name: string | null;
  review_title?: string | null;
  review_text: string | null;
  created_at?: string | null;
}

interface ProductReviewSchema {
  '@type': 'Review';
  author: { '@type': 'Person'; name: string };
  datePublished?: string;
  reviewBody: string;
  reviewRating: {
    '@type': 'Rating';
    ratingValue: number;
    bestRating: string;
    worstRating: string;
  };
}

export interface ProductReviewEnhancementSchema {
  '@context': 'https://schema.org';
  '@type': 'Product';
  name: string;
  url: string;
  aggregateRating?: AggregateRatingSchema;
  review?: ProductReviewSchema[];
}

/**
 * Builds a lean, url-matched Product structured-data block carrying ONLY the
 * live review signals (aggregateRating + text-bearing review list).
 *
 * Strips HTML tags, omits star-only entries with empty review text so Google
 * Rich Results never flags empty `reviewBody: ""`, and guards optional
 * `datePublished`. Returns null when there is nothing to enrich.
 */
export function buildProductReviewEnhancementSchema(input: {
  productName: string;
  productUrl: string;
  reviewStats: PdpReviewStats | null;
  recentReviews: PdpRecentReview[] | null;
}): ProductReviewEnhancementSchema | null {
  const aggregateRating =
    input.reviewStats && input.reviewStats.totalReviews > 0
      ? generateAggregateRating({
          averageRating: input.reviewStats.averageRating,
          reviewCount: input.reviewStats.totalReviews,
        })
      : null;

  const textBearingReviews =
    input.recentReviews && input.recentReviews.length > 0
      ? [...input.recentReviews]
          .filter(
            (entry) =>
              Number.isFinite(entry.rating) &&
              entry.rating >= 1 &&
              entry.rating <= 5
          )
          .sort((left, right) => right.rating - left.rating)
          .flatMap((entry): ProductReviewSchema[] => {
            const reviewBody =
              normalizePlainReviewText(
                entry.review_text,
                MAX_PRODUCT_REVIEW_BODY_LENGTH
              ) ||
              normalizePlainReviewText(
                entry.review_title,
                MAX_PRODUCT_REVIEW_BODY_LENGTH
              );
            if (!reviewBody) {
              return [];
            }
            const datePublished = normalizeProductReviewDate(entry.created_at);
            const authorName =
              normalizePlainReviewText(
                entry.reviewer_name,
                MAX_PRODUCT_REVIEW_AUTHOR_LENGTH
              ) || 'Anonymous';
            return [
              {
                '@type': 'Review',
                author: {
                  '@type': 'Person',
                  name: authorName,
                },
                ...(datePublished && { datePublished }),
                reviewBody,
                reviewRating: {
                  '@type': 'Rating',
                  ratingValue: entry.rating,
                  bestRating: '5',
                  worstRating: '1',
                },
              },
            ];
          })
      : [];

  const review = textBearingReviews.length > 0 ? textBearingReviews : null;

  if (!aggregateRating && !review) {
    return null;
  }

  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: input.productName,
    url: input.productUrl,
    ...(aggregateRating ? { aggregateRating } : {}),
    ...(review ? { review } : {}),
  };
}
