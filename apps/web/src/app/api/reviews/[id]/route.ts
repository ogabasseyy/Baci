import { cookies } from 'next/headers';
import { type NextRequest, NextResponse } from 'next/server';
import { hasPermission } from '@/lib/api-auth';
import { checkCsrfProtection } from '@/lib/csrf';
import {
  getMerchantForApiRequest,
  type MerchantContext,
  toUserAccess,
} from '@/lib/get-merchant-for-api-request';
import { invalidateModeratedProductReviewCache } from '@/lib/storefront-product/invalidate-moderated-product-review-cache';
import type { ProductPurgeCategoryRow } from '@/lib/storefront-product-purge-urls';
import { createClient } from '@/lib/supabase/server';

interface ReviewUpdate {
  status?: 'pending' | 'approved' | 'rejected';
  merchantResponse?: string;
}

interface ReviewModerationLookupRow {
  id: string;
  merchant_id: string;
  product_id: string | null;
  status?: string | null;
  products?: ProductPurgeCategoryRow | ProductPurgeCategoryRow[] | null;
}

const REVIEW_MODERATION_LOOKUP_SELECT = `id, merchant_id, product_id, status, products:product_id (id, slug, category, categories:category_id (slug, is_active), product_categories (category_id, categories (slug, is_active)))`;

const REVIEW_DETAIL_SELECT = `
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

async function authorizeReviewModeration(
  request: NextRequest,
  id: string
): Promise<
  | { response: NextResponse }
  | {
      merchantContext: MerchantContext;
      review: ReviewModerationLookupRow;
      supabase: ReturnType<typeof createClient>;
    }
> {
  const { valid: csrfValid, response: csrfResponse } =
    await checkCsrfProtection(request);
  if (!csrfValid) {
    return {
      response:
        csrfResponse ??
        NextResponse.json({ error: 'CSRF validation failed' }, { status: 403 }),
    };
  }

  const cookieStore = await cookies();
  const supabase = createClient(cookieStore);
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return {
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    };
  }

  const { data: reviewData, error: reviewError } = await supabase
    .from('product_reviews')
    .select(REVIEW_MODERATION_LOOKUP_SELECT)
    .eq('id', id)
    .single();
  const review = reviewData as ReviewModerationLookupRow | null;
  if (reviewError || !review) {
    return {
      response: NextResponse.json(
        { error: 'Review not found' },
        { status: 404 }
      ),
    };
  }

  const merchantContext = await getMerchantForApiRequest(supabase, user.id);
  if (!merchantContext || merchantContext.merchantId !== review.merchant_id) {
    return {
      response: NextResponse.json({ error: 'Access denied' }, { status: 403 }),
    };
  }

  if (!hasPermission(toUserAccess(merchantContext), 'orders', 'edit')) {
    return {
      response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }),
    };
  }

  return { merchantContext, review, supabase };
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const cookieStore = await cookies();
    const supabase = createClient(cookieStore);
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const merchantContext = await getMerchantForApiRequest(supabase, user.id);
    if (!merchantContext) {
      return NextResponse.json(
        { error: 'Merchant not found' },
        { status: 404 }
      );
    }

    if (!hasPermission(toUserAccess(merchantContext), 'orders', 'view')) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { data: review, error } = await supabase
      .from('product_reviews')
      .select(REVIEW_DETAIL_SELECT)
      .eq('id', id)
      .eq('merchant_id', merchantContext.merchantId)
      .single();

    if (error || !review) {
      return NextResponse.json({ error: 'Review not found' }, { status: 404 });
    }

    return NextResponse.json({ review });
  } catch (error) {
    console.error('Review GET error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const authResult = await authorizeReviewModeration(request, id);
    if ('response' in authResult) {
      return authResult.response;
    }

    const { merchantContext, review, supabase } = authResult;
    const { status, merchantResponse } = (await request.json()) as ReviewUpdate;
    const updates: Record<string, unknown> = {};

    if (status && ['pending', 'approved', 'rejected'].includes(status)) {
      updates.status = status;
    }
    if (merchantResponse !== undefined) {
      updates.merchant_response = merchantResponse || null;
      updates.merchant_response_at = merchantResponse
        ? new Date().toISOString()
        : null;
    }
    if (Object.keys(updates).length === 0) {
      return NextResponse.json(
        { error: 'No valid updates provided' },
        { status: 400 }
      );
    }

    const { data: updatedReview, error: updateError } = await supabase
      .from('product_reviews')
      .update(updates)
      .eq('id', id)
      .eq('merchant_id', review.merchant_id)
      .select('id, status, merchant_response, merchant_response_at')
      .single();

    if (updateError) {
      console.error('Error updating review:', updateError);
      return NextResponse.json(
        { error: 'Failed to update review' },
        { status: 500 }
      );
    }

    const cacheHandoff = await invalidateModeratedProductReviewCache({
      merchantId: review.merchant_id,
      merchantSlug: merchantContext.merchantSlug,
      previousStatus: review.status,
      nextStatus: updatedReview.status,
      productId: review.product_id,
      product: review.products,
    });

    return NextResponse.json({
      success: true,
      review: updatedReview,
      publicationCacheInvalidated: cacheHandoff.publicationCacheInvalidated,
      markupWithdrawalConfirmed: cacheHandoff.markupWithdrawalConfirmed,
    });
  } catch (error) {
    console.error('Review PATCH error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const authResult = await authorizeReviewModeration(request, id);
    if ('response' in authResult) {
      return authResult.response;
    }

    const { merchantContext, review, supabase } = authResult;
    const { error: deleteError } = await supabase
      .from('product_reviews')
      .delete()
      .eq('id', id)
      .eq('merchant_id', review.merchant_id);

    if (deleteError) {
      console.error('Error deleting review:', deleteError);
      return NextResponse.json(
        { error: 'Failed to delete review' },
        { status: 500 }
      );
    }

    const cacheHandoff = await invalidateModeratedProductReviewCache({
      merchantId: review.merchant_id,
      merchantSlug: merchantContext.merchantSlug,
      previousStatus: review.status,
      nextStatus: null,
      productId: review.product_id,
      product: review.products,
    });

    return NextResponse.json({
      success: true,
      publicationCacheInvalidated: cacheHandoff.publicationCacheInvalidated,
      markupWithdrawalConfirmed: cacheHandoff.markupWithdrawalConfirmed,
    });
  } catch (error) {
    console.error('Review DELETE error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
