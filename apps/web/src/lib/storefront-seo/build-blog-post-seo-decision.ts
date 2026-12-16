import type { Metadata } from 'next';
import { buildSeoIndexingDecision } from './build-seo-indexing-decision';
import { isValidStorefrontCanonicalUrl } from './is-valid-storefront-canonical-url';
import type { SeoIndexBlocker } from './seo-index-blocker';
import type { SeoIndexingDecision } from './seo-indexing-decision';
import { toNextRobotsMetadata } from './to-next-robots-metadata';

export interface BlogPostIndexingFacts {
  isStorePublished: boolean;
  isPublished: boolean;
  seoNoindex?: boolean | null;
  title: string | null;
  canonicalUrl: string | null;
}

export function isBlogPostIndexable(post: {
  seo_noindex?: boolean | null;
}): boolean {
  return post.seo_noindex !== true;
}

export function buildBlogPostSeoDecision({
  isStorePublished,
  isPublished,
  seoNoindex,
  title,
  canonicalUrl,
}: BlogPostIndexingFacts): SeoIndexingDecision {
  const blockers: SeoIndexBlocker[] = [];
  if (isStorePublished !== true) blockers.push('store_unpublished');
  if (isPublished !== true) blockers.push('blog_post_unpublished');
  if (seoNoindex === true) blockers.push('blog_post_noindex');
  if (!title?.trim()) blockers.push('missing_blog_post_title');
  if (!isValidStorefrontCanonicalUrl(canonicalUrl)) {
    blockers.push('missing_blog_post_canonical_url');
  }
  return buildSeoIndexingDecision({ pageKind: 'blog_post', blockers });
}

export function toBlogPostRobotsMetadata(
  decision: SeoIndexingDecision
): Metadata['robots'] {
  if (!decision.index) {
    return toNextRobotsMetadata(decision);
  }

  return {
    index: true,
    follow: true,
    'max-image-preview': 'large',
    'max-snippet': -1,
    'max-video-preview': -1,
  };
}
