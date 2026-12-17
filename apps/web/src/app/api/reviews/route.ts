import { cookies } from 'next/headers';
import { type NextRequest, NextResponse } from 'next/server';
import { hasPermission } from '@/lib/api-auth';
import { notifyNewReview } from '@/lib/expo-push';
import {
  getMerchantForApiRequest,
  toUserAccess,
} from '@/lib/get-merchant-for-api-request';
import { createClient } from '@/lib/supabase/server';
import { reviewSubmissionSchema } from '@/schemas/reviews';
import { applyReviewSort } from './apply-review-sort';
import { getReviewsReadClient } from './get-reviews-read-client';
import { normalizeProductReviewStats } from './normalize-product-review-stats';
import { parseReviewsGetParams } from './parse-reviews-get-params';
import { parseSubmitReviewRpcResult } from './parse-submit-review-rpc-result';

const PUBLIC_REVIEW_LIST_SELECT = `
  id,
  product_id,
  merchant_id,
  customer_name,
  rating,
  title,
  body,
  status,
  verified_purchase,
  helpful_count,
  merchant_response,
  merchant_response_at,
  created_at,
  updated_at,
  products:product_id (
    id,
    name,
    images
  )
`;

const DASHBOARD_REVIEW_LIST_SELECT = `
  id,
  product_id,
  merchant_id,
  order_id,
  customer_email,
  customer_name,
  rating,
  title,
  body,
  status,
  verified_purchase,
  helpful_count,
  merchant_response,
  merchant_response_at,
  created_at,
  updated_at,
  products:product_id (
    id,
    name,
    images
  )
`;

/**
 * Product Reviews API
 *
 * GET /api/reviews?productId=xxx - Get approved reviews for a product (public)
 * GET /api/reviews?merchantId=xxx - Get reviews for merchant (authenticated)
 * POST /api/reviews - Submit a new customer review via least-privilege RPC
 */

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const parsedParams = parseReviewsGetParams(searchParams);
    if (!parsedParams.ok) {
      return NextResponse.json(
        { error: parsedParams.error },
        { status: parsedParams.status }
      );
    }

    const {
      isDashboardRequest,
      productId,
      merchantId,
      status,
      customerEmail,
      sort,
      page,
      limit,
      offset,
    } = parsedParams.params;

    const supabase = await getReviewsReadClient(isDashboardRequest);

    if (isDashboardRequest) {
      const {
        data: { user },
        error: authError,
      } = await supabase.auth.getUser();
      if (authError || !user) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }

      const merchantContext = await getMerchantForApiRequest(supabase, user.id);
      if (!merchantContext || merchantContext.merchantId !== merchantId) {
        return NextResponse.json(
          { error: 'Merchant not found' },
          { status: 404 }
        );
      }

      const access = toUserAccess(merchantContext);
      if (!hasPermission(access, 'orders', 'view')) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }
    }

    const reviewSelect: string = isDashboardRequest
      ? DASHBOARD_REVIEW_LIST_SELECT
      : PUBLIC_REVIEW_LIST_SELECT;

    let query = supabase
      .from('product_reviews')
      .select(reviewSelect, { count: 'exact' });

    if (productId) {
      query = query.eq('product_id', productId);
      if (!isDashboardRequest) {
        query = query.eq('status', 'approved');
      }
    }

    if (isDashboardRequest && merchantId) {
      query = query.eq('merchant_id', merchantId);
      if (status) {
        query = query.eq('status', status);
      }
      if (customerEmail) {
        query = query.eq('customer_email', customerEmail);
      }
    }

    const sortedQuery = applyReviewSort(query, sort);
    const {
      data: reviews,
      error,
      count,
    } = await sortedQuery.range(offset, offset + limit - 1);

    if (error) {
      console.error('Error fetching reviews:', error);
      return NextResponse.json(
        { error: 'Failed to fetch reviews' },
        { status: 500 }
      );
    }

    let stats = null;
    if (productId) {
      const { data: statsData } = await supabase.rpc(
        'get_product_rating_stats',
        { p_product_id: productId }
      );
      stats = normalizeProductReviewStats(statsData);
    }

    const total = count || 0;
    const returnedCount = reviews?.length ?? 0;

    return NextResponse.json({
      reviews: reviews ?? [],
      stats,
      pagination: {
        page,
        limit,
        offset,
        total,
        totalPages: Math.ceil(total / limit),
        hasMore: offset + returnedCount < total,
      },
    });
  } catch (error) {
    console.error('Reviews GET error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    // CSRF: handled by Origin-based middleware in proxy.ts (guest storefront route)
    const rawBody = await request.json();
    const validationResult = reviewSubmissionSchema.safeParse(rawBody);

    if (!validationResult.success) {
      return NextResponse.json(
        {
          error: 'Invalid input',
          details: validationResult.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const {
      productId,
      merchantId,
      orderId,
      reviewToken,
      customerEmail,
      customerName,
      rating,
      title,
      body: reviewBody,
    } = validationResult.data;

    const cookieStore = await cookies();
    const supabase = createClient(cookieStore);

    const { data: rpcData, error: rpcError } = await supabase.rpc(
      'submit_storefront_product_review',
      {
        p_product_id: productId,
        p_customer_email: customerEmail,
        p_rating: rating,
        p_merchant_id: merchantId ?? null,
        p_order_id: orderId ?? null,
        p_customer_name: customerName ?? null,
        p_title: title ?? null,
        p_body: reviewBody ?? null,
        p_review_token: reviewToken ?? null,
      }
    );

    if (rpcError?.code === 'PT409') {
      return NextResponse.json(
        { error: 'You have already reviewed this product' },
        { status: 409 }
      );
    }
    if (rpcError) {
      console.error('Error submitting review via RPC:', rpcError.code);
      return NextResponse.json(
        { error: 'Failed to submit review' },
        { status: 500 }
      );
    }

    const outcome = parseSubmitReviewRpcResult(rpcData);

    if (outcome.code === 'product_not_found') {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }
    if (outcome.code === 'invalid_review_proof') {
      return NextResponse.json({ error: outcome.error }, { status: 403 });
    }
    if (
      outcome.code === 'merchant_mismatch' ||
      outcome.code === 'invalid_input'
    ) {
      return NextResponse.json({ error: outcome.error }, { status: 400 });
    }
    if (outcome.code === 'duplicate_review') {
      return NextResponse.json({ error: outcome.error }, { status: 409 });
    }
    if (outcome.code !== 'created') {
      return NextResponse.json(
        { error: 'Failed to submit review' },
        { status: 500 }
      );
    }

    // Notify merchant of new review (fire-and-forget)
    notifyNewReview(
      outcome.merchantId,
      outcome.productName,
      rating,
      customerName || 'A customer'
    ).catch((err) => console.error('Review notification failed:', err));

    return NextResponse.json({
      success: true,
      review: outcome.review,
      message:
        'Thank you for your review! It will be visible after moderation.',
    });
  } catch (error) {
    console.error('Reviews POST error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
