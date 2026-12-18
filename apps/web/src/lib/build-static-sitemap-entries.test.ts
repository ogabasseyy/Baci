import { describe, expect, it } from 'vitest';
import { buildStaticSitemapEntries } from './build-static-sitemap-entries';

describe('buildStaticSitemapEntries', () => {
  it('maps static sitemap pages onto the given site origin', () => {
    const entries = buildStaticSitemapEntries('https://usebaci.com');

    expect(entries.length).toBeGreaterThan(0);
    expect(entries[0]).toEqual({
      url: 'https://usebaci.com/',
      changeFrequency: 'weekly',
      priority: 1.0,
    });
    const urls = entries.map((entry) => entry.url);
    expect(urls).toContain('https://usebaci.com/pricing');
    expect(urls).toContain('https://usebaci.com/for/fashion');
    expect(urls).toContain('https://usebaci.com/for/hair');
    expect(urls).toContain('https://usebaci.com/compare/bumpa');
    expect(urls).toContain('https://usebaci.com/compare/shopify');
  });
});
