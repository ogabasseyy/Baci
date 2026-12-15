import { cacheLife, cacheTag } from 'next/cache';
import type { Review } from '@/lib/products';
import { getPublicSupabaseClient } from '@/lib/public-supabase-client';
import { stripHtmlTags } from '@/lib/sanitize-core';
import { merchantZoneSchemaWarming } from './run-merchant-zone-schema-lookup';

const PRODUCT_SCHEMA_REVIEWS_PAGE_SIZE = 500;
const MAX_PRODUCT_SCHEMA_REVIEW_PAGES = 10;
const MAX_PRODUCT_SCHEMA_REVIEWS = 5;
const MAX_REVIEW_BODY_LENGTH = 280;
const MAX_REVIEW_AUTHOR_LENGTH = 80;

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

interface ApprovedProductRatingOnlyRow {
  id: string;
  rating: number | string | null;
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

function normalizePlainReviewText(
  value: string | null | undefined,
  maxLength: number
): string {
  if (!value) return '';
  const cleaned = stripHtmlTags(value).replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLength) {
    return cleaned;
  }
  const sliced = cleaned.slice(0, maxLength - 3);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > maxLength * 0.6 ? sliced.slice(0, lastSpace) : sliced).trim()}...`;
}

function normalizeIsoReviewDate(value: string | null | undefined): string {
  if (!value) return '';
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    return trimmed.slice(0, 10);
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime())
    ? ''
    : parsed.toISOString().slice(0, 10);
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
  const firstPageResult = await supabase
    .from('product_reviews')
    .select('id, rating, customer_name, title, body, created_at')
    .eq('merchant_id', merchantId)
    .eq('product_id', productId)
    .eq('status', 'approved')
    .order('rating', { ascending: false })
    .order('created_at', { ascending: false })
    .order('id', { ascending: true })
    .range(0, PRODUCT_SCHEMA_REVIEWS_PAGE_SIZE - 1);

  if (firstPageResult.error) {
    throw firstPageResult.error;
  }

  const firstPageRows = (firstPageResult.data ??
    []) as ApprovedProductReviewRow[];

  let validCount = 0;
  let ratingSum = 0;
  const reviews: Review[] = [];

  for (const row of firstPageRows) {
    const rating = toValidStarRating(row.rating);
    if (rating === null) continue;
    validCount += 1;
    ratingSum += rating;

    if (reviews.length < MAX_PRODUCT_SCHEMA_REVIEWS) {
      const reviewBody =
        normalizePlainReviewText(row.body, MAX_REVIEW_BODY_LENGTH) ||
        normalizePlainReviewText(row.title, MAX_REVIEW_BODY_LENGTH);
      if (reviewBody) {
        const datePublished = normalizeIsoReviewDate(row.created_at);
        const author =
          normalizePlainReviewText(
            row.customer_name,
            MAX_REVIEW_AUTHOR_LENGTH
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

  if (firstPageRows.length === PRODUCT_SCHEMA_REVIEWS_PAGE_SIZE) {
    let offset = firstPageRows.length;
    for (let page = 1; page < MAX_PRODUCT_SCHEMA_REVIEW_PAGES; page += 1) {
      const pageResult = await supabase
        .from('product_reviews')
        .select('id, rating')
        .eq('merchant_id', merchantId)
        .eq('product_id', productId)
        .eq('status', 'approved')
        .order('rating', { ascending: false })
        .order('created_at', { ascending: false })
        .order('id', { ascending: true })
        .range(offset, offset + PRODUCT_SCHEMA_REVIEWS_PAGE_SIZE - 1);

      if (pageResult.error) {
        throw pageResult.error;
      }

      const rows = (pageResult.data ?? []) as ApprovedProductRatingOnlyRow[];
      if (rows.length === 0) break;

      for (const row of rows) {
        const rating = toValidStarRating(row.rating);
        if (rating === null) continue;
        validCount += 1;
        ratingSum += rating;
      }

      offset += rows.length;
      if (rows.length < PRODUCT_SCHEMA_REVIEWS_PAGE_SIZE) break;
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
