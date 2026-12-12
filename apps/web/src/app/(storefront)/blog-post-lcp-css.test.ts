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

it('reserves a compact first screen for the Ogabassey article answer on mobile', () => {
  const rules: string[] = [];
  postcss.parse(BLOG_POST_LCP_CSS).walkAtRules('media', (rule) => {
    if (rule.params.includes('max-width: 767px')) {
      rule.walkRules((child) => {
        rules.push(child.selector);
      });
    }
  });
  expect(rules).toContain('.ogabassey-blog-article > main');
  expect(rules).toContain(
    '.ogabassey-blog-article .ogabassey-blog-post-hero-frame'
  );
});
