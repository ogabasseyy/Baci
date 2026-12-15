import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockInvalidateModeratedProductReviewCache } = vi.hoisted(() => ({
  mockInvalidateModeratedProductReviewCache: vi.fn(),
}));

vi.mock('@/lib/csrf', () => ({
  checkCsrfProtection: vi.fn().mockResolvedValue({ valid: true }),
}));

vi.mock('next/headers', () => ({
  cookies: vi.fn().mockResolvedValue({ get: vi.fn() }),
}));

vi.mock('@/lib/api-auth', () => ({
  hasPermission: vi.fn(() => true),
}));

vi.mock('@/lib/get-merchant-for-api-request', () => ({
  getMerchantForApiRequest: vi.fn().mockResolvedValue({
    merchantId: 'merchant-1',
    merchantSlug: 'ogabassey',
    role: 'owner',
    permissions: {},
  }),
  toUserAccess: vi.fn(() => ({})),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}));

vi.mock(
  '@/lib/storefront-product/invalidate-moderated-product-review-cache',
  () => ({
    invalidateModeratedProductReviewCache: (...args: unknown[]) =>
      mockInvalidateModeratedProductReviewCache(...args),
  })
);

import { DELETE, PATCH } from './route';

describe('PATCH & DELETE /api/reviews/[id] moderation cache invalidation handoff', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockInvalidateModeratedProductReviewCache.mockResolvedValue({
      affectsPublishedReviews: true,
      markupWithdrawalConfirmed: true,
      publicationCacheInvalidated: true,
    });
  });

  it('invalidates PDP review cache and surfaces withdrawal confirmation when rejecting an approved review', async () => {
    mockInvalidateModeratedProductReviewCache.mockResolvedValueOnce({
      affectsPublishedReviews: true,
      markupWithdrawalConfirmed: false,
      publicationCacheInvalidated: true,
    });

    const reviewBuilder = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({
        data: {
          id: 'review-1',
          merchant_id: 'merchant-1',
          product_id: 'prod-iphone-13',
          status: 'approved',
          products: {
            id: 'prod-iphone-13',
            slug: 'iphone-13',
            categories: { is_active: true, slug: 'smartphones' },
          },
        },
        error: null,
      }),
    };
    const updateBuilder = {
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({
        data: {
          id: 'review-1',
          status: 'rejected',
          merchant_response: null,
          merchant_response_at: null,
        },
        error: null,
      }),
    };
    const from = vi
      .fn()
      .mockReturnValueOnce(reviewBuilder)
      .mockReturnValueOnce(updateBuilder);

    const supabaseMod = await import('@/lib/supabase/server');
    vi.mocked(supabaseMod.createClient).mockReturnValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: 'user-1' } },
          error: null,
        }),
      },
      from,
    } as unknown as never);

    const req = new NextRequest('http://localhost/api/reviews/review-1', {
      method: 'PATCH',
      body: JSON.stringify({ status: 'rejected' }),
    });
    const res = await PATCH(req, {
      params: Promise.resolve({ id: 'review-1' }),
    });
    const body = JSON.parse(await res.text());

    expect(res.status).toBe(200);
    expect(mockInvalidateModeratedProductReviewCache).toHaveBeenCalledWith(
      expect.objectContaining({
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        previousStatus: 'approved',
        nextStatus: 'rejected',
        productId: 'prod-iphone-13',
      })
    );
    expect(body.success).toBe(true);
    expect(body.publicationCacheInvalidated).toBe(true);
    expect(body.markupWithdrawalConfirmed).toBe(false);
  });

  it('invalidates PDP review cache when deleting a previously approved review', async () => {
    const reviewBuilder = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({
        data: {
          id: 'review-1',
          merchant_id: 'merchant-1',
          product_id: 'prod-iphone-13',
          status: 'approved',
          products: { id: 'prod-iphone-13', slug: 'iphone-13' },
        },
        error: null,
      }),
    };
    const deleteEqFinal = vi.fn().mockResolvedValue({ error: null });
    const deleteBuilder = {
      delete: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnValueOnce({ eq: deleteEqFinal }),
    };
    const from = vi
      .fn()
      .mockReturnValueOnce(reviewBuilder)
      .mockReturnValueOnce(deleteBuilder);

    const supabaseMod = await import('@/lib/supabase/server');
    vi.mocked(supabaseMod.createClient).mockReturnValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: 'user-1' } },
          error: null,
        }),
      },
      from,
    } as unknown as never);

    const req = new NextRequest('http://localhost/api/reviews/review-1', {
      method: 'DELETE',
    });
    const res = await DELETE(req, {
      params: Promise.resolve({ id: 'review-1' }),
    });
    const body = JSON.parse(await res.text());

    expect(res.status).toBe(200);
    expect(mockInvalidateModeratedProductReviewCache).toHaveBeenCalledWith(
      expect.objectContaining({
        merchantId: 'merchant-1',
        merchantSlug: 'ogabassey',
        previousStatus: 'approved',
        nextStatus: null,
        productId: 'prod-iphone-13',
      })
    );
    expect(body).toEqual({
      markupWithdrawalConfirmed: true,
      publicationCacheInvalidated: true,
      success: true,
    });
  });
});
