import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

vi.mock('next/headers', () => ({
  cookies: vi.fn().mockResolvedValue({ get: vi.fn() }),
}));

vi.mock('@/lib/expo-push', () => ({
  notifyNewReview: vi.fn(() => Promise.resolve()),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}));

const PRODUCT_ID = '11111111-1111-4111-8111-111111111111';
const MERCHANT_ID = '22222222-2222-4222-8222-222222222222';
const ORDER_ID = '33333333-3333-4333-8333-333333333333';

function buildPostSupabase({
  rpcResult,
}: {
  rpcResult?: { data: unknown; error: unknown };
} = {}) {
  const rpc = vi.fn().mockResolvedValue(
    rpcResult ?? {
      data: {
        code: 'created',
        merchant_id: MERCHANT_ID,
        product_name: 'Test Product',
        review: {
          id: 'review-1',
          product_id: PRODUCT_ID,
          merchant_id: MERCHANT_ID,
          customer_name: 'Test User',
          rating: 5,
          title: 'Great product',
          body: 'Loved it.',
          status: 'pending',
          verified_purchase: true,
          created_at: '2026-05-12T00:00:00.000Z',
        },
      },
      error: null,
    }
  );

  return {
    rpc,
    from: vi.fn(() => {
      throw new Error('POST /api/reviews must use least-privilege RPC');
    }),
  };
}

function buildPostRequest(body: unknown) {
  return new NextRequest('http://localhost/api/reviews', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

describe('POST /api/reviews', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('submits via submit_storefront_product_review RPC and omits PII fields', async () => {
    const supabase = buildPostSupabase();
    const supabaseMod = await import('@/lib/supabase/server');
    const pushMod = await import('@/lib/expo-push');
    vi.mocked(supabaseMod.createClient).mockReturnValue(
      supabase as unknown as never
    );

    const reviewToken = 'f'.repeat(64);
    const res = await POST(
      buildPostRequest({
        product_id: PRODUCT_ID,
        order_id: ORDER_ID,
        review_token: reviewToken,
        customer_email: 'Test@Example.com',
        customer_name: 'Test User',
        rating: 5,
        title: 'Great product',
        body: 'Loved it.',
      })
    );

    expect(res.status).toBe(200);
    expect(supabase.rpc).toHaveBeenCalledWith(
      'submit_storefront_product_review',
      {
        p_product_id: PRODUCT_ID,
        p_customer_email: 'test@example.com',
        p_rating: 5,
        p_merchant_id: null,
        p_order_id: ORDER_ID,
        p_customer_name: 'Test User',
        p_title: 'Great product',
        p_body: 'Loved it.',
        p_review_token: reviewToken,
      }
    );
    expect(pushMod.notifyNewReview).toHaveBeenCalledWith(
      MERCHANT_ID,
      'Test Product',
      5,
      'Test User'
    );

    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.review.verified_purchase).toBe(true);
    expect(body.review).not.toHaveProperty('customer_email');
    expect(body.review).not.toHaveProperty('order_id');
    expect(body.review).not.toHaveProperty('updated_at');
    expect(body.review).not.toHaveProperty('merchant_response');
  });

  it('returns 400 on invalid input or mismatched merchantId', async () => {
    const badEmail = await POST(
      buildPostRequest({
        productId: PRODUCT_ID,
        customerEmail: 'not-an-email',
        rating: 5,
      })
    );
    expect(badEmail.status).toBe(400);

    const supabase = buildPostSupabase({
      rpcResult: {
        data: { code: 'merchant_mismatch', error: 'Invalid merchant' },
        error: null,
      },
    });
    const supabaseMod = await import('@/lib/supabase/server');
    vi.mocked(supabaseMod.createClient).mockReturnValue(
      supabase as unknown as never
    );

    const mismatch = await POST(
      buildPostRequest({
        productId: PRODUCT_ID,
        merchantId: MERCHANT_ID,
        customerEmail: 'test@example.com',
        rating: 5,
      })
    );
    expect(mismatch.status).toBe(400);
  });

  it('returns 404 when product does not exist or merchant is unpublished', async () => {
    const supabase = buildPostSupabase({
      rpcResult: { data: { code: 'product_not_found' }, error: null },
    });
    const supabaseMod = await import('@/lib/supabase/server');
    vi.mocked(supabaseMod.createClient).mockReturnValue(
      supabase as unknown as never
    );

    const res = await POST(
      buildPostRequest({
        productId: PRODUCT_ID,
        customerEmail: 'test@example.com',
        rating: 5,
      })
    );
    expect(res.status).toBe(404);
  });

  it('returns 409 for a conflict with a private buyer rating', async () => {
    const supabase = buildPostSupabase({
      rpcResult: { data: null, error: { code: 'PT409' } },
    });
    const supabaseMod = await import('@/lib/supabase/server');
    vi.mocked(supabaseMod.createClient).mockReturnValue(
      supabase as unknown as never
    );

    const res = await POST(
      buildPostRequest({
        productId: PRODUCT_ID,
        customerEmail: 'test@example.com',
        rating: 5,
      })
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: 'You have already reviewed this product',
    });
  });

  it('returns 409 when customer already reviewed this product', async () => {
    const supabase = buildPostSupabase({
      rpcResult: {
        data: {
          code: 'duplicate_review',
          error: 'You have already reviewed this product',
        },
        error: null,
      },
    });
    const supabaseMod = await import('@/lib/supabase/server');
    vi.mocked(supabaseMod.createClient).mockReturnValue(
      supabase as unknown as never
    );

    const res = await POST(
      buildPostRequest({
        productId: PRODUCT_ID,
        customerEmail: 'test@example.com',
        rating: 5,
      })
    );
    expect(res.status).toBe(409);
  });

  it('returns 403 when verified-purchase buyer proof is invalid or missing', async () => {
    const supabase = buildPostSupabase({
      rpcResult: {
        data: {
          code: 'invalid_review_proof',
          error: 'Invalid review verification link',
        },
        error: null,
      },
    });
    const supabaseMod = await import('@/lib/supabase/server');
    vi.mocked(supabaseMod.createClient).mockReturnValue(
      supabase as unknown as never
    );

    const res = await POST(
      buildPostRequest({
        productId: PRODUCT_ID,
        orderId: ORDER_ID,
        reviewToken: 'd'.repeat(64),
        customerEmail: 'test@example.com',
        rating: 5,
      })
    );
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toEqual({
      error: 'Invalid review verification link',
    });
  });
});
