import { describe, expect, it } from 'vitest';
import { PLATFORM_COMPARISON_PAGES } from './platform-comparison-pages';
import { PLATFORM_VERTICAL_PAGES } from './platform-vertical-pages';
import { STATIC_SITEMAP_PAGES } from './static-sitemap-pages';

describe('STATIC_SITEMAP_PAGES', () => {
  it('includes core platform routes plus every vertical and comparison landing page', () => {
    const paths = STATIC_SITEMAP_PAGES.map((entry) => entry.path);
    expect(paths).toContain('/');
    expect(paths).toContain('/pricing');
    for (const page of PLATFORM_VERTICAL_PAGES) {
      expect(paths).toContain(`/for/${page.slug}`);
    }
    for (const page of PLATFORM_COMPARISON_PAGES) {
      expect(paths).toContain(`/compare/${page.slug}`);
    }
  });

  it('has unique paths with valid priorities', () => {
    const paths = STATIC_SITEMAP_PAGES.map((entry) => entry.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const entry of STATIC_SITEMAP_PAGES) {
      expect(entry.priority).toBeGreaterThan(0);
      expect(entry.priority).toBeLessThanOrEqual(1);
    }
  });
});
