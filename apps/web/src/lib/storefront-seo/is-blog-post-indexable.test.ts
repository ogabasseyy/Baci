import { describe, expect, it } from 'vitest';
import { isBlogPostIndexable } from './is-blog-post-indexable';

describe('isBlogPostIndexable', () => {
  it('treats omitted, null, or false seo_noindex as indexable and true as excluded', () => {
    expect(isBlogPostIndexable({})).toBe(true);
    expect(isBlogPostIndexable({ seo_noindex: undefined })).toBe(true);
    expect(isBlogPostIndexable({ seo_noindex: null })).toBe(true);
    expect(isBlogPostIndexable({ seo_noindex: false })).toBe(true);
    expect(isBlogPostIndexable({ seo_noindex: true })).toBe(false);
  });
});
