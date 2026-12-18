import type { SupabaseClient } from '@supabase/supabase-js';
import { cacheLife, cacheTag } from 'next/cache';
import { getBlogContentLinksCacheTag } from '@/lib/blog-content-link-cache-tags';
import { SingleFlight } from '@/lib/single-flight';
import { createPublicClient } from '@/lib/supabase/public';
import type { PublishedClusterPost } from './content-cluster-types';
import { getStorefrontClusterGuideRules } from './get-storefront-cluster-guide-rules';
import type { StorefrontClusterRule } from './storefront-cluster-guide-request';

const pendingGuides = new SingleFlight<PublishedClusterPost[]>(128);
const CLUSTER_GUIDE_CANDIDATE_LIMIT = 64;

// Optional overlay read: bound it and disable PostgREST auto-retry so a slow
// response cannot fan out into 4 attempts (~34s). See the retry note below.
const CLUSTER_GUIDE_TIMEOUT_MS = 5_000;
type StorefrontClusterGuideDatabase = {
  public: {
    Tables: Record<string, never>;
    Views: Record<string, never>;
    Functions: {
      get_storefront_cluster_guide_candidates_v2: {
        Args: {
          p_category_slug: string;
          p_cluster_rules: StorefrontClusterRule[];
          p_merchant_id: string;
          p_search_query: string;
          p_limit?: number;
        };
        Returns: PublishedClusterPost[];
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};

/**
 * Share the bounded candidate list when merchant, category, and normalized
 * search query match. The category determines the static classifier rules.
 * Use the local cache to avoid the remote write failures seen in PR #3017.
 * Errors escape so the page can fall back without caching an empty result.
 */
export async function getCachedClusterGuideCandidates(
  merchantId: string,
  categorySlug: string,
  searchQuery: string
): Promise<PublishedClusterPost[]> {
  'use cache';
  try {
    // 'blog' (revalidate 3600, expire 86400): matches getCachedBlogPost — this
    // read is bounded and index-backed, so the merchant-wide unbounded-payload
    // condition that forced the old cache off a long revalidate window no
    // longer applies. Tag parity with getCachedBlogPost/revalidateBlogPosts
    // (`blog-posts`), revalidateProducts (`products-${merchantId}`), and
    // revalidateFeatures (`features-${merchantId}`, since the blog_enabled
    // gate now lives inside the RPC instead of a nested cached call) so a
    // post publish/edit or a blog_enabled toggle busts every cached context
    // for this merchant instead of waiting out the TTL.
    cacheLife('blog');
    cacheTag(
      'blog-posts',
      getBlogContentLinksCacheTag(merchantId),
      `products-${merchantId}`,
      `features-${merchantId}`
    );
  } catch {
    // Unit tests do not run with Next cacheComponents enabled.
  }

  // Only collapse overlapping public RPCs. Every cache fill registers its
  // own tags above. Settled rows and failures never outlive the in-flight read.
  return await pendingGuides.run(
    JSON.stringify([merchantId, categorySlug, searchQuery]),
    () => readGuideCandidates(merchantId, categorySlug, searchQuery)
  );
}

async function readGuideCandidates(
  merchantId: string,
  categorySlug: string,
  searchQuery: string
): Promise<PublishedClusterPost[]> {
  // The repository has not generated a global Database type yet. Keep the
  // assertion at this RPC adapter boundary so Supabase can type the set-return
  // contract correctly; overrideTypes() cannot turn the default scalar Json
  // fallback for an unknown RPC into an array on current postgrest-js.
  const supabase = createPublicClient({
    clientInfo: 'baci-web-storefront-cluster-guides',
    timeoutMs: CLUSTER_GUIDE_TIMEOUT_MS,
  }) as SupabaseClient<StorefrontClusterGuideDatabase>;
  const guideQuery = supabase
    .rpc('get_storefront_cluster_guide_candidates_v2', {
      p_category_slug: categorySlug,
      p_cluster_rules: getStorefrontClusterGuideRules(categorySlug),
      p_merchant_id: merchantId,
      p_search_query: searchQuery,
      p_limit: CLUSTER_GUIDE_CANDIDATE_LIMIT,
    })
    .abortSignal(AbortSignal.timeout(CLUSTER_GUIDE_TIMEOUT_MS));

  // Disable PostgREST auto-retry. The shared client bounds each fetch with
  // AbortSignal.timeout(), which rejects with a native `TimeoutError` (not
  // `AbortError`); postgrest-js 2.108.2 only suppresses retries for AbortError,
  // so a timeout on this optional per-request read would otherwise become 4
  // attempts with 1/2/4s backoff (~34s). One bounded attempt, then the caller's
  // optional-content boundary fails open. See getCachedProductSemanticInventory.
  const boundedGuideQuery =
    typeof guideQuery.retry === 'function'
      ? guideQuery.retry(false)
      : guideQuery;

  const { data, error } = await boundedGuideQuery;

  if (error) {
    throw error;
  }

  return data ?? [];
}
