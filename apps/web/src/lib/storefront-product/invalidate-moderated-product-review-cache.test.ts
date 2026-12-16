import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockPurgeProductConfirmed,
  mockRevalidateProductSlugs,
  mockRevalidateTag,
} = vi.hoisted(() => ({
  mockPurgeProductConfirmed: vi.fn(),
  mockRevalidateProductSlugs: vi.fn(),
  mockRevalidateTag: vi.fn(),
}));

vi.mock('next/cache', () => ({
  revalidateTag: (...args: unknown[]) => mockRevalidateTag(...args),
}));

vi.mock('@/lib/cache-revalidation', () => ({
  revalidateProductSlugs: (...args: unknown[]) =>
    mockRevalidateProductSlugs(...args),
}));

vi.mock('@/lib/storefront-product-purge', () => ({
  purgeStorefrontProductConfirmed: (...args: unknown[]) =>
    mockPurgeProductConfirmed(...args),
}));

import { invalidateModeratedProductReviewCache } from './invalidate-moderated-product-review-cache';

describe('invalidateModeratedProductReviewCache', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRevalidateProductSlugs.mockReturnValue(true);
    mockPurgeProductConfirmed.mockResolvedValue(true);
  });

  it('skips cache invalidation when neither previous nor next status is approved', async () => {
    const result = await invalidateModeratedProductReviewCache({
      merchantId: 'merchant-1',
      merchantSlug: 'ogabassey',
      previousStatus: 'pending',
      nextStatus: 'rejected',
      productId: 'prod-1',
    });

    expect(result).toEqual({
      affectsPublishedReviews: false,
      markupWithdrawalConfirmed: true,
      publicationCacheInvalidated: true,
    });
    expect(mockRevalidateTag).not.toHaveBeenCalled();
    expect(mockPurgeProductConfirmed).not.toHaveBeenCalled();
  });

  it('hard-expires review + PDP tags and awaits confirmed edge purge when an approved review is rejected or deleted', async () => {
    const result = await invalidateModeratedProductReviewCache({
      merchantId: 'merchant-1',
      merchantSlug: 'ogabassey',
      previousStatus: 'approved',
      nextStatus: 'rejected',
      productId: 'prod-iphone-13',
      product: {
        id: 'prod-iphone-13',
        slug: 'iphone-13',
        categories: { is_active: true, slug: 'smartphones' },
      },
    });

    expect(result).toEqual({
      affectsPublishedReviews: true,
      markupWithdrawalConfirmed: true,
      publicationCacheInvalidated: true,
    });
    expect(mockRevalidateTag).toHaveBeenCalledWith('reviews-prod-iphone-13', {
      expire: 0,
    });
    expect(mockRevalidateTag).toHaveBeenCalledWith(
      'rating-stats-prod-iphone-13',
      { expire: 0 }
    );
    expect(mockRevalidateProductSlugs).toHaveBeenCalledWith(
      'merchant-1',
      ['iphone-13'],
      { expireImmediately: true }
    );
    expect(mockPurgeProductConfirmed).toHaveBeenCalledWith('ogabassey', [
      { categorySegment: 'smartphones', slug: 'iphone-13' },
    ]);
  });

  it('reports markupWithdrawalConfirmed=false when outer CDN purge fails on withdrawal', async () => {
    mockPurgeProductConfirmed.mockResolvedValueOnce(false);

    const result = await invalidateModeratedProductReviewCache({
      merchantId: 'merchant-1',
      merchantSlug: 'ogabassey',
      previousStatus: 'approved',
      nextStatus: null,
      productId: 'prod-iphone-13',
      product: {
        id: 'prod-iphone-13',
        slug: 'iphone-13',
        categories: { is_active: true, slug: 'smartphones' },
      },
    });

    expect(result).toEqual({
      affectsPublishedReviews: true,
      markupWithdrawalConfirmed: false,
      publicationCacheInvalidated: true,
    });
  });
});
it('never confirms a withdrawal without a merchant slug or after an edge exception', async () => {
  const input = {
    merchantId: 'm',
    productId: 'p',
    product: { slug: 'one' },
    previousStatus: 'approved',
    nextStatus: 'rejected',
  };
  expect(
    (await invalidateModeratedProductReviewCache(input))
      .markupWithdrawalConfirmed
  ).toBe(false);
  mockPurgeProductConfirmed.mockRejectedValueOnce(
    new Error('edge unavailable')
  );
  expect(
    (
      await invalidateModeratedProductReviewCache({
        ...input,
        merchantSlug: 'store',
      })
    ).markupWithdrawalConfirmed
  ).toBe(false);
});
