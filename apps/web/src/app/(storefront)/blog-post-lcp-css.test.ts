import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { BLOG_POST_LCP_CSS } from './blog-post-lcp-css';

describe('BLOG_POST_LCP_CSS', () => {
  it('compacts CSS while preserving blog post LCP typography and hero image geometry', () => {
    expect(BLOG_POST_LCP_CSS).not.toContain('/*');
    expect(BLOG_POST_LCP_CSS).not.toContain('\n');
    expect(BLOG_POST_LCP_CSS).toContain('[data-cwv-lcp-copy="blog-post"]');
    expect(BLOG_POST_LCP_CSS).toContain('aspect-ratio: 16 / 9;');
    expect(BLOG_POST_LCP_CSS).toContain('.ogabassey-blog-post-hero-frame img');
    expect(BLOG_POST_LCP_CSS).toContain('object-fit: cover;');
    expect(() => postcss.parse(BLOG_POST_LCP_CSS)).not.toThrow();
  });
});
