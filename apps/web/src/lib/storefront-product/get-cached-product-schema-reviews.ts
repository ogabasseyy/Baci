import { cacheLife, cacheTag } from 'next/cache';
import type { Review } from '@/lib/products';
import { getPublicSupabaseClient } from '@/lib/public-supabase-client';
import {
  MAX_PRODUCT_REVIEW_AUTHOR_LENGTH,
  MAX_PRODUCT_REVIEW_BODY_LENGTH,
  normalizePlainReviewText,
  normalizeProductReviewDate,
} from './normalize-product-review-schema-text';
import { merchantZoneSchemaWarming } from './run-merchant-zone-schema-lookup';

const MAX_APPROVED_REVIEWS = 5_000;
const MAX_PRODUCT_SCHEMA_REVIEWS = 5;

export interface ProductSchemaReviewSignals {
  rating: number | null;
  reviewCount: number;
  reviews: Review[];
}

interface ApprovedProductReviewRow {
  id: string;
  rating: number | string | null;
  customer_name?: string | null;
  title?: string | null;
  body?: string | null;
  created_at?: string | null;
}

function toValidStarRating(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && value.trim().length === 0) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 5) {
    return null;
  }
  return parsed;
}

async function fetchCachedApprovedProductSchemaReviews(
  merchantId: string,
  productId: string
): Promise<ProductSchemaReviewSignals> {
  'use cache';

  try {
    cacheLife('products');
    cacheTag(
      'reviews',
      `reviews-${merchantId}`,
      `reviews-${productId}`,
      `rating-stats-${productId}`,
      `products-${merchantId}`,
      `product-${productId}`
    );
  } catch {
    // Unit tests run without Next.js cacheComponents enabled.
  }

  const supabase = getPublicSupabaseClient();
  const result = await supabase
    .from('product_reviews')
    .select('id, rating, customer_name, title, body, created_at', {
      count: 'exact',
    })
    .eq('merchant_id', merchantId)
    .eq('product_id', productId)
    .eq('status', 'approved')
    .order('rating', { ascending: false })
    .order('created_at', { ascending: false })
    .order('id', { ascending: true })
    .range(0, MAX_APPROVED_REVIEWS - 1);

  if (result.error) {
    throw result.error;
  }

  const rows = (result.data ?? []) as ApprovedProductReviewRow[];

  // PostgREST can cap a range below the requested size. Never combine
  // moderation snapshots or publish a rating from a partial result.
  if (result.count !== rows.length) {
    return { rating: null, reviewCount: 0, reviews: [] };
  }

  let validCount = 0;
  let ratingSum = 0;
  const reviews: Review[] = [];

  for (const row of rows) {
    const rating = toValidStarRating(row.rating);
    if (rating === null) continue;
    validCount += 1;
    ratingSum += rating;

    if (reviews.length < MAX_PRODUCT_SCHEMA_REVIEWS) {
      const reviewBody =
        normalizePlainReviewText(row.body, MAX_PRODUCT_REVIEW_BODY_LENGTH) ||
        normalizePlainReviewText(row.title, MAX_PRODUCT_REVIEW_BODY_LENGTH);
      if (reviewBody) {
        const datePublished = normalizeProductReviewDate(row.created_at, {
          dateOnly: true,
        });
        const author =
          normalizePlainReviewText(
            row.customer_name,
            MAX_PRODUCT_REVIEW_AUTHOR_LENGTH
          ) || 'Anonymous';
        reviews.push({
          author,
          datePublished,
          reviewBody,
          reviewRating: rating,
        });
      }
    }
  }

  if (validCount === 0) {
    return {
      rating: null,
      reviewCount: 0,
      reviews: [],
    };
  }

  return {
    rating: Math.round((ratingSum / validCount) * 10) / 10,
    reviewCount: validCount,
    reviews,
  };
}

export interface ResolveProductSchemaReviewsInput {
  merchantId: string;
  productId: string;
  signal?: AbortSignal;
}

/**
 * Resolves verified, approved `product_reviews` (`AggregateRating` + top 5
 * text-bearing `Review` items) for PDP JSON-LD using the public `anon` client
 * under `'use cache'` (`cacheLife('products')`).
 *
 * Detaches via `merchantZoneSchemaWarming` (`after()`) so cold DB reads (>150ms)
 * never block PDP TTFB while still populating `'use cache'`, and fails open to
 * `undefined` on DB/timeout errors without caching transient failures.
 */
export async function getCachedProductSchemaReviews({
  merchantId,
  productId,
  signal,
}: ResolveProductSchemaReviewsInput): Promise<
  ProductSchemaReviewSignals | undefined
> {
  const trimmedMerchantId = merchantId?.trim();
  const trimmedProductId = productId?.trim();
  if (!trimmedMerchantId || !trimmedProductId || signal?.aborted) {
    return undefined;
  }

  try {
    const probeClient = getPublicSupabaseClient();
    if (typeof probeClient?.from !== 'function') {
      return undefined;
    }
  } catch {
    return undefined;
  }

  try {
    return await merchantZoneSchemaWarming.run(
      `product-schema-reviews|${trimmedMerchantId}|${trimmedProductId}`,
      signal,
      () =>
        fetchCachedApprovedProductSchemaReviews(
          trimmedMerchantId,
          trimmedProductId
        )
    );
  } catch (error) {
    if (!merchantZoneSchemaWarming.isCallerBudgetError(error)) {
      console.warn('Failed to resolve cached product schema reviews', {
        merchantId: trimmedMerchantId,
        productId: trimmedProductId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return undefined;
  }
}
