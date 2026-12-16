import { cacheLife, cacheTag } from 'next/cache';
import {
  PLATFORM_BLOG_CACHE_TAG,
  PLATFORM_BLOG_SITEMAP_CACHE_TAG,
} from '@/lib/platform-blog';
import { isBlogPostIndexable } from '@/lib/storefront-seo/is-blog-post-indexable';
import { createPublicClient } from '@/lib/supabase/public';

const PLATFORM_BLOG_CLIENT_INFO = 'baci-web-platform-blog';
const PLATFORM_BLOG_QUERY_TIMEOUT_MS = 4000;
const PLATFORM_BLOG_SITEMAP_LIMIT = 5000;

export interface PlatformBlogSitemapPost {
  published_at: string | null;
  seo_noindex?: boolean | null;
  slug: string;
  updated_at: string | null;
}

export async function getPlatformBlogSitemapPosts(): Promise<
  PlatformBlogSitemapPost[]
> {
  // PR4b review (Codex, PR #3108): stays `'use cache: remote'` — same
  // cross-instance revalidateTag contract as getPlatformBlogPost.
  'use cache: remote';

  cacheLife('merchant');
  cacheTag(PLATFORM_BLOG_CACHE_TAG, PLATFORM_BLOG_SITEMAP_CACHE_TAG);

  const supabase = createPublicClient({
    clientInfo: PLATFORM_BLOG_CLIENT_INFO,
    timeoutMs: PLATFORM_BLOG_QUERY_TIMEOUT_MS,
  });

  const { data, error } = await supabase
    .from('blog_posts')
    .select('slug, published_at, updated_at, seo_noindex')
    .eq('is_platform_post', true)
    .is('merchant_id', null)
    .eq('status', 'published')
    .not('published_at', 'is', null)
    .order('published_at', { ascending: false })
    .limit(PLATFORM_BLOG_SITEMAP_LIMIT);

  if (error) {
    console.error('Failed to load platform blog sitemap posts', { error });
    throw error;
  }

  return ((data as PlatformBlogSitemapPost[] | null) ?? []).filter(
    isBlogPostIndexable
  );
}
