import type { MerchantTrustProfile } from './storefront-trust/merchant-trust-profile-types';

export interface MerchantAggregateRatingInput {
  ratingValue: number;
  reviewCount: number;
}

/**
 * Builds a schema.org `AggregateRating` object only when backed by valid
 * verified merchant rating data (explicit input or trust profile review
 * authority). Returns `undefined` when rating or review count is absent or out
 * of bounds so unverified/zero ratings are never emitted in JSON-LD.
 */
export function buildVerifiedMerchantAggregateRating(
  rating: MerchantAggregateRatingInput | undefined,
  trustProfile: MerchantTrustProfile | undefined
): Record<string, unknown> | undefined {
  const ratingValue =
    rating?.ratingValue ?? trustProfile?.merchantReviewAuthority?.rating;
  const reviewCount =
    rating?.reviewCount ?? trustProfile?.merchantReviewAuthority?.totalReviews;

  if (
    typeof ratingValue !== 'number' ||
    !Number.isFinite(ratingValue) ||
    ratingValue < 1 ||
    ratingValue > 5 ||
    typeof reviewCount !== 'number' ||
    !Number.isInteger(reviewCount) ||
    reviewCount <= 0
  ) {
    return undefined;
  }

  return {
    '@type': 'AggregateRating',
    ratingValue: Math.round(ratingValue * 10) / 10,
    reviewCount,
    bestRating: 5,
    worstRating: 1,
  };
}
