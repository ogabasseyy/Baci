import { describe, expect, it } from 'vitest';
import { buildVerifiedMerchantAggregateRating } from './organization-aggregate-rating';
import type { MerchantTrustProfile } from './storefront-trust/merchant-trust-profile-types';

describe('buildVerifiedMerchantAggregateRating', () => {
  it('builds AggregateRating from explicit verified rating data rounded to 1 decimal', () => {
    expect(
      buildVerifiedMerchantAggregateRating(
        { ratingValue: 4.86, reviewCount: 142 },
        undefined
      )
    ).toEqual({
      '@type': 'AggregateRating',
      ratingValue: 4.9,
      reviewCount: 142,
      bestRating: 5,
      worstRating: 1,
    });
  });

  it('falls back to trustProfile.merchantReviewAuthority when explicit rating is omitted', () => {
    const trustProfile = {
      merchantReviewAuthority: {
        rating: 4.74,
        totalReviews: 88,
      },
    } as MerchantTrustProfile;

    expect(
      buildVerifiedMerchantAggregateRating(undefined, trustProfile)
    ).toEqual({
      '@type': 'AggregateRating',
      ratingValue: 4.7,
      reviewCount: 88,
      bestRating: 5,
      worstRating: 1,
    });
  });

  it('returns undefined when rating or reviewCount is missing, non-finite, or out of bounds', () => {
    expect(
      buildVerifiedMerchantAggregateRating(undefined, undefined)
    ).toBeUndefined();
    expect(
      buildVerifiedMerchantAggregateRating(
        { ratingValue: 0.9, reviewCount: 10 },
        undefined
      )
    ).toBeUndefined();
    expect(
      buildVerifiedMerchantAggregateRating(
        { ratingValue: 5.1, reviewCount: 10 },
        undefined
      )
    ).toBeUndefined();
    expect(
      buildVerifiedMerchantAggregateRating(
        { ratingValue: Number.NaN, reviewCount: 10 },
        undefined
      )
    ).toBeUndefined();
    expect(
      buildVerifiedMerchantAggregateRating(
        { ratingValue: 4.5, reviewCount: 0 },
        undefined
      )
    ).toBeUndefined();
    expect(
      buildVerifiedMerchantAggregateRating(
        { ratingValue: 4.5, reviewCount: 3.5 },
        undefined
      )
    ).toBeUndefined();
  });
});
