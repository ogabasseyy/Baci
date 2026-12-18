import { describe, expect, it } from 'vitest';
import { buildStorefrontBlogPostPurgeUrls } from './storefront-blog-post-purge-urls';

const BOT_QUERY = '?__baci_metadata_cache_bucket=metadata-blocking';

function htmlPair(url: string): [string, string] {
  return [url, `${url}${BOT_QUERY}`];
}

describe('buildStorefrontBlogPostPurgeUrls', () => {
  it('builds related article (canonical + bot-partition) and social-image URLs for a public storefront', () => {
    const urls = buildStorefrontBlogPostPurgeUrls(
      ['ogabassey'],
      ['Guide-A', 'guide-a', ' guide-b ']
    );

    expect(urls).toEqual([
      ...htmlPair('https://ogabassey.com/blog'),
      ...htmlPair('https://ogabassey.com/blog/Guide-A'),
      'https://ogabassey.com/blog/Guide-A/opengraph-image',
      ...htmlPair('https://ogabassey.com/blog/guide-a'),
      'https://ogabassey.com/blog/guide-a/opengraph-image',
      ...htmlPair('https://ogabassey.com/blog/guide-b'),
      'https://ogabassey.com/blog/guide-b/opengraph-image',
      ...htmlPair('https://www.ogabassey.com/blog'),
      ...htmlPair('https://www.ogabassey.com/blog/Guide-A'),
      'https://www.ogabassey.com/blog/Guide-A/opengraph-image',
      ...htmlPair('https://www.ogabassey.com/blog/guide-a'),
      'https://www.ogabassey.com/blog/guide-a/opengraph-image',
      ...htmlPair('https://www.ogabassey.com/blog/guide-b'),
      'https://www.ogabassey.com/blog/guide-b/opengraph-image',
    ]);
    expect(urls).not.toContain('https://ogabassey.com/products');
    expect(urls).not.toContain(
      `https://ogabassey.com/blog/Guide-A/opengraph-image${BOT_QUERY}`
    );
  });

  it('returns no targets for empty or unknown storefront inputs', () => {
    expect(buildStorefrontBlogPostPurgeUrls(['ogabassey'], [])).toEqual([]);
    expect(
      buildStorefrontBlogPostPurgeUrls(['unknown-store'], ['guide'])
    ).toEqual([]);
  });
});
