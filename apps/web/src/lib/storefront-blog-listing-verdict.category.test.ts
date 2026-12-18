import { describe, expect, it } from 'vitest';
import type { BlogListingStatusIntent } from './cached-storefront-blog-listing-status';
import { makeBlogListingRow as makeRow } from './storefront-blog-listing-status.test-utils';
import { resolveBlogListingVerdict } from './storefront-blog-listing-verdict';

describe('resolveBlogListingVerdict — category-page document status', () => {
  it('clamps an out-of-range clean-category page to the category query URL', () => {
    const intent: BlogListingStatusIntent = {
      kind: 'category-page',
      categorySlug: 'smartphones',
      page: 999,
    };
    expect(resolveBlogListingVerdict(intent, makeRow())).toEqual({
      kind: 'redirect',
      redirectPath: '/blog?category=Smartphones&page=19',
      status: 307,
    });
  });

  it('clamps an empty clean-category to page 1 of the category query URL', () => {
    const intent: BlogListingStatusIntent = {
      kind: 'category-page',
      categorySlug: 'laptops',
      page: 2,
    };
    const row = makeRow({ categories: ['Laptops'], category_counts: [0] });
    expect(resolveBlogListingVerdict(intent, row)).toEqual({
      kind: 'redirect',
      redirectPath: '/blog?category=Laptops',
      status: 307,
    });
  });

  it('returns a 404 verdict for an unknown clean category slug', () => {
    const intent: BlogListingStatusIntent = {
      kind: 'category-page',
      categorySlug: 'nonexistent',
      page: 1,
    };
    expect(resolveBlogListingVerdict(intent, makeRow())).toEqual({
      kind: 'notFound',
    });
  });

  it.each([
    'news',
    'TECH-NEWS',
  ])('canonicalizes the published category path %s before pagination', (categorySlug) => {
    const intent: BlogListingStatusIntent = {
      kind: 'category-page',
      categorySlug,
      page: 99,
    };
    const row = makeRow({ categories: ['Tech News'], category_counts: [5] });
    expect(resolveBlogListingVerdict(intent, row, 'ogabassey.com')).toEqual({
      kind: 'redirect',
      redirectPath: '/blog/category/tech-news',
      status: 308,
    });
  });

  it('only resolves category aliases for the configured storefront', () => {
    const intent: BlogListingStatusIntent = {
      kind: 'category-page',
      categorySlug: 'news',
      page: 1,
    };
    const row = makeRow({ categories: ['Tech News'], category_counts: [5] });
    expect(resolveBlogListingVerdict(intent, row, 'other-store')).toEqual({
      kind: 'notFound',
    });
  });

  it('returns a 404 verdict for a clean category with the blog disabled', () => {
    const intent: BlogListingStatusIntent = {
      kind: 'category-page',
      categorySlug: 'reviews',
      page: 1,
    };
    const row = makeRow({ blog_enabled: false });
    expect(resolveBlogListingVerdict(intent, row)).toEqual({
      kind: 'notFound',
    });
  });

  it('leaves an in-range clean-category page alone', () => {
    const intent: BlogListingStatusIntent = {
      kind: 'category-page',
      categorySlug: 'reviews',
      page: 2,
    };
    // Reviews=15 → 2 pages; page 2 is in range.
    expect(resolveBlogListingVerdict(intent, makeRow())).toEqual({
      kind: 'noop',
    });
  });

  it('counts by the RAW category key so an untrimmed DB value clamps like .eq() does', () => {
    // The label match trims (` Reviews ` → `Reviews`) but the count key stays
    // the raw untrimmed value, so the exact-string lookup misses → 0 → clamp,
    // exactly as getCachedBlogListing({ category: 'Reviews' }) would.
    const intent: BlogListingStatusIntent = {
      kind: 'category-page',
      categorySlug: 'reviews',
      page: 2,
    };
    const row = makeRow({ categories: [' Reviews '], category_counts: [15] });
    expect(resolveBlogListingVerdict(intent, row)).toEqual({
      kind: 'redirect',
      redirectPath: '/blog?category=Reviews',
      status: 307,
    });
  });
});
