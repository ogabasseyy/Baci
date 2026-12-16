import { describe, expect, it } from 'vitest';
import {
  buildBlogPostSeoDecision,
  isBlogPostIndexable,
  toBlogPostRobotsMetadata,
} from './build-blog-post-seo-decision';
import { isSeoSitemapEligible } from './is-seo-sitemap-eligible';

describe('buildBlogPostSeoDecision', () => {
  const validFacts = {
    isStorePublished: true,
    isPublished: true,
    seoNoindex: false,
    title: 'iPhone 16 Buyer Guide in Nigeria',
    canonicalUrl: 'https://ogabassey.com/blog/iphone-16-buyer-guide',
  };

  it('marks published indexable posts eligible for search, Discover, and XML sitemaps', () => {
    const decision = buildBlogPostSeoDecision(validFacts);

    expect(decision).toEqual({
      pageKind: 'blog_post',
      index: true,
      follow: true,
      blockers: [],
    });
    expect(isSeoSitemapEligible(decision)).toBe(true);
    expect(toBlogPostRobotsMetadata(decision)).toEqual({
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet': -1,
      'max-video-preview': -1,
    });
  });

  it('emits noindex,follow and excludes from sitemaps when seoNoindex is true', () => {
    const decision = buildBlogPostSeoDecision({
      ...validFacts,
      seoNoindex: true,
    });

    expect(decision).toEqual({
      pageKind: 'blog_post',
      index: false,
      follow: true,
      blockers: ['blog_post_noindex'],
    });
    expect(isSeoSitemapEligible(decision)).toBe(false);
    expect(toBlogPostRobotsMetadata(decision)).toEqual({
      index: false,
      follow: true,
    });
  });

  it('blocks indexing when storefront is unpublished or post metadata is incomplete', () => {
    const decision = buildBlogPostSeoDecision({
      isStorePublished: false,
      isPublished: false,
      seoNoindex: true,
      title: '   ',
      canonicalUrl: '',
    });

    expect(decision.index).toBe(false);
    expect(decision.follow).toBe(true);
    expect(decision.blockers).toEqual([
      'store_unpublished',
      'blog_post_unpublished',
      'blog_post_noindex',
      'missing_blog_post_title',
      'missing_blog_post_canonical_url',
    ]);
  });

  it('treats omitted or null seo_noindex as indexable for backwards compatibility', () => {
    expect(isBlogPostIndexable({})).toBe(true);
    expect(isBlogPostIndexable({ seo_noindex: null })).toBe(true);
    expect(isBlogPostIndexable({ seo_noindex: false })).toBe(true);
    expect(isBlogPostIndexable({ seo_noindex: true })).toBe(false);
  });
});
