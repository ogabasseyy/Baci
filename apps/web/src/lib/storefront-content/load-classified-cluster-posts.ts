import type { SupabaseClient } from '@supabase/supabase-js';
import { cacheLife, cacheTag } from 'next/cache';
import { getBlogContentLinksCacheTag } from '@/lib/blog-content-link-cache-tags';
import { resolveBlogPostKeywords } from '@/lib/resolve-blog-post-keywords';
import {
  createStorefrontPreflightCircuitBreaker,
  type StorefrontPreflightCircuitBreaker,
} from '@/lib/storefront-preflight-circuit-breaker';
import { classifyRpcErrorReason } from '@/lib/storefront-preflight-rpc-error';
import { createPublicClient } from '@/lib/supabase/public';
import type {
  MerchantBlogIntent,
  MerchantBlogIntentSource,
  PublishedClusterPost,
} from './content-cluster-types';

const CLASSIFICATION_BATCH_LIMIT = 200;
const CLASSIFICATION_TIMEOUT_MS = 3_000;
const MAX_BREAKER_ENTRIES = 500;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const merchantClassificationBreakers = new Map<
  string,
  StorefrontPreflightCircuitBreaker
>();

function getMerchantClassificationBreaker(
  merchantId: string
): StorefrontPreflightCircuitBreaker {
  const existing = merchantClassificationBreakers.get(merchantId);
  if (existing) {
    // Refresh insertion order so active merchants stay resident (LRU).
    merchantClassificationBreakers.delete(merchantId);
    merchantClassificationBreakers.set(merchantId, existing);
    return existing;
  }
  if (merchantClassificationBreakers.size >= MAX_BREAKER_ENTRIES) {
    const now = Date.now();
    let evictKey: string | undefined;
    for (const [key, entry] of merchantClassificationBreakers) {
      if (!entry.peekOpen(now)) {
        evictKey = key;
        break;
      }
    }
    if (!evictKey) {
      evictKey = merchantClassificationBreakers.keys().next().value;
    }
    if (evictKey) {
      merchantClassificationBreakers.delete(evictKey);
    }
  }
  const breaker = createStorefrontPreflightCircuitBreaker({
    threshold: 5,
    cooldownMs: 30_000,
  });
  merchantClassificationBreakers.set(merchantId, breaker);
  return breaker;
}

class BlogClassificationReadError extends Error {
  readonly code?: string;
  readonly reason: string;

  constructor(message: string, reason: string, code?: string) {
    super(message);
    this.name = 'BlogClassificationReadError';
    this.reason = reason;
    this.code = code;
  }
}

export function resetBlogClassificationsCircuitBreaker(): void {
  merchantClassificationBreakers.clear();
}

interface ClusterPostInput
  extends Omit<PublishedClusterPost, 'tags' | 'keywords'> {
  id: string;
  classification_revision?: string | null;
  focus_keyword?: string | null;
  tags?: string[] | null;
  keywords?: string[] | null;
}

interface CurrentClassification {
  post_id: string;
  intent: MerchantBlogIntent;
  source: MerchantBlogIntentSource;
  post_revision: string;
}

type ClassificationDatabase = {
  public: {
    Tables: Record<string, never>;
    Views: Record<string, never>;
    Functions: {
      get_storefront_blog_classifications_v1: {
        Args: { p_merchant_id: string; p_post_ids: string[] };
        Returns: unknown[];
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};

function isCurrentClassification(
  value: unknown
): value is CurrentClassification {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.post_id === 'string' &&
    typeof row.post_revision === 'string' &&
    UUID_REGEX.test(row.post_revision) &&
    (row.intent === 'news' ||
      row.intent === 'comparison' ||
      row.intent === 'repair-guide' ||
      row.intent === 'buying-guide') &&
    (row.source === 'merchant_declared' ||
      row.source === 'verified_receipt' ||
      row.source === 'reviewed')
  );
}

async function fetchCurrentClassificationsFromRpc(
  merchantId: string,
  postIds: string[]
) {
  const breakerAttempt =
    getMerchantClassificationBreaker(merchantId).tryAcquire();
  if (!breakerAttempt) {
    throw new BlogClassificationReadError(
      'Blog classification circuit open',
      'circuit-open'
    );
  }

  try {
    let result: {
      data: unknown;
      error: { code?: string; message?: string; name?: string } | null;
    };
    try {
      const supabase = createPublicClient({
        clientInfo: 'baci-web-blog-classifications',
        timeoutMs: CLASSIFICATION_TIMEOUT_MS,
      }) as SupabaseClient<ClassificationDatabase>;
      const query = supabase
        .rpc('get_storefront_blog_classifications_v1', {
          p_merchant_id: merchantId,
          p_post_ids: postIds,
        })
        .abortSignal(AbortSignal.timeout(CLASSIFICATION_TIMEOUT_MS));
      // A timeout must remain a single optional read, not four retry attempts.
      result = await query.retry(false);
    } catch (error) {
      breakerAttempt.recordFailure();
      throw error;
    }

    if (result.error) {
      const reason = classifyRpcErrorReason(result.error);
      // Only transport/timeout outcomes trip the breaker; deterministic DB
      // errors (missing RPC, permissions, invalid args) must stay visible.
      if (reason === 'timeout' || reason === 'fetch-error') {
        breakerAttempt.recordFailure();
      }
      throw new BlogClassificationReadError(
        'Blog classification read failed',
        reason,
        result.error.code?.trim() || undefined
      );
    }

    breakerAttempt.recordSuccess();
    return (Array.isArray(result.data) ? result.data : []).filter(
      isCurrentClassification
    );
  } finally {
    breakerAttempt.release();
  }
}

async function getCurrentClassifications(
  merchantId: string,
  postIds: string[]
) {
  'use cache';
  try {
    cacheLife('merchant');
    cacheTag(
      'blog-posts',
      getBlogContentLinksCacheTag(merchantId),
      `features-${merchantId}`
    );
  } catch {
    // Unit tests run outside the Next cacheComponents runtime.
  }
  const classifications = await fetchCurrentClassificationsFromRpc(
    merchantId,
    postIds
  );
  return classifications;
}

/**
 * Project listing/detail rows for cluster consumers, then overlay only current
 * classifications returned by the published-only RPC. Failure falls back outside
 * the cache so a transient outage cannot persist an unclassified result.
 */

export async function loadClassifiedClusterPosts(
  merchantId: string,
  posts: ClusterPostInput[]
): Promise<PublishedClusterPost[]> {
  const projected = posts.map(
    (post): PublishedClusterPost => ({
      slug: post.slug,
      title: post.title,
      excerpt: post.excerpt,
      category: post.category,
      tags: post.tags ?? null,
      keywords: resolveBlogPostKeywords(post) ?? post.keywords ?? null,
      featured_image_url: post.featured_image_url,
      published_at: post.published_at,
      reading_time_minutes: post.reading_time_minutes,
    })
  );
  if (posts.length === 0) return projected;
  const postIds = [
    ...new Set(
      posts
        .filter(
          (post) =>
            post.classification_revision &&
            UUID_REGEX.test(post.classification_revision)
        )
        .map((post) => post.id)
    ),
  ].sort();
  if (postIds.length === 0 || postIds.length > CLASSIFICATION_BATCH_LIMIT) {
    return projected;
  }

  try {
    const rows = await getCurrentClassifications(merchantId, postIds);
    const byPost = new Map(rows.map((row) => [row.post_id, row]));
    return projected.map((post, index) => {
      const original = posts[index];
      const classification = byPost.get(original.id);
      // Independently cached content must not receive metadata for a newer
      // content revision. updated_at is intentionally ignored because reads
      // such as view-count increments also update that general-purpose field.
      if (
        !classification ||
        !original.classification_revision ||
        classification.post_revision !== original.classification_revision
      ) {
        return post;
      }
      return {
        ...post,
        merchant_intent: classification.intent,
        merchant_intent_source: classification.source,
      };
    });
  } catch (error) {
    const reason =
      error instanceof BlogClassificationReadError ? error.reason : 'thrown';
    const code =
      error instanceof BlogClassificationReadError
        ? error.code
        : error &&
            typeof error === 'object' &&
            'code' in error &&
            typeof error.code === 'string' &&
            error.code.trim()
          ? error.code.trim()
          : undefined;
    console.warn('Optional merchant blog classification unavailable', {
      merchantId,
      reason,
      ...(code ? { code } : {}),
    });
    return projected;
  }
}
