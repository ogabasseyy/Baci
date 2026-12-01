import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { BLOG_LISTING_LCP_CSS } from './blog-listing-lcp-css';

describe('BLOG_LISTING_LCP_CSS', () => {
  it('strips comments and keeps valid blog listing LCP frame and typography CSS', () => {
    expect(BLOG_LISTING_LCP_CSS).not.toContain('/*');
    expect(BLOG_LISTING_LCP_CSS).not.toContain('\n');
    expect(BLOG_LISTING_LCP_CSS).toContain('.ogabassey-blog-lcp-hero');
    expect(BLOG_LISTING_LCP_CSS).toContain('height: 400px;');
    expect(BLOG_LISTING_LCP_CSS).toContain('height: 500px;');
    expect(BLOG_LISTING_LCP_CSS).toContain(
      '.ogabassey-blog-featured-story__scrim'
    );
    expect(() => postcss.parse(BLOG_LISTING_LCP_CSS)).not.toThrow();
  });
});
