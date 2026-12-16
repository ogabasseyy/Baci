import { buildSeoIndexingDecision } from './build-seo-indexing-decision';
import { isValidStorefrontCanonicalUrl } from './is-valid-storefront-canonical-url';
import type { SeoIndexBlocker } from './seo-index-blocker';
import type { SeoIndexingDecision } from './seo-indexing-decision';

export interface BlogPostIndexingFacts {
  isStorePublished: boolean;
  isPublished: boolean;
  seoNoindex?: boolean | null;
  title: string | null;
  canonicalUrl: string | null;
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
