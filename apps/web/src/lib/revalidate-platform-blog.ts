import { revalidatePath, revalidateTag } from 'next/cache';
import {
  getPlatformBlogPostCacheTag,
  PLATFORM_BLOG_CACHE_TAG,
  PLATFORM_BLOG_FEED_CACHE_TAG,
  PLATFORM_BLOG_LIST_CACHE_TAG,
  PLATFORM_BLOG_SITEMAP_CACHE_TAG,
} from '@/lib/platform-blog';

export function revalidatePlatformBlog(slug?: string | readonly string[]) {
  revalidateTag(PLATFORM_BLOG_CACHE_TAG, 'merchant');
  revalidateTag(PLATFORM_BLOG_LIST_CACHE_TAG, 'merchant');
  revalidateTag(PLATFORM_BLOG_SITEMAP_CACHE_TAG, 'merchant');
  revalidateTag(PLATFORM_BLOG_FEED_CACHE_TAG, 'merchant');

  const rawSlugs = Array.isArray(slug) ? slug : slug ? [slug] : [];
  const normalizedSlugs = new Set<string>();
  for (const rawSlug of rawSlugs) {
    const normalizedSlug = rawSlug.trim().toLowerCase();
    if (normalizedSlug) {
      normalizedSlugs.add(normalizedSlug);
    }
  }

  for (const normalizedSlug of normalizedSlugs) {
    revalidateTag(getPlatformBlogPostCacheTag(normalizedSlug), 'merchant');
    revalidatePath(`/blog/${normalizedSlug}`);
    revalidatePath(`/blog/${normalizedSlug}/opengraph-image`);
  }

  revalidatePath('/blog');
  revalidatePath('/blog/feed.xml');
  revalidatePath('/sitemap.xml');
}
