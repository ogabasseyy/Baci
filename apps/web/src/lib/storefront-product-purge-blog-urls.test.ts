import { describe, expect, it } from 'vitest';
import { buildStorefrontProductPurgeUrls } from './storefront-product-purge-urls';

const BOT_QUERY = '?__baci_metadata_cache_bucket=metadata-blocking';

describe('buildStorefrontProductPurgeUrls blog targets', () => {
  it('purges the linked article (canonical + bot-partition) and canonical social image when a product changes', () => {
    const urls = buildStorefrontProductPurgeUrls(
      ['ogabassey'],
      [{ slug: 'iphone-16', categorySegment: 'smartphones' }],
      ['iphone-guide', 'iphone-guide']
    );

    expect(urls).toContain('https://ogabassey.com/blog');
    expect(urls).toContain(`https://ogabassey.com/blog${BOT_QUERY}`);
    expect(urls).toContain('https://ogabassey.com/blog/iphone-guide');
    expect(urls).toContain(
      `https://ogabassey.com/blog/iphone-guide${BOT_QUERY}`
    );
    expect(urls).toContain(
      'https://ogabassey.com/blog/iphone-guide/opengraph-image'
    );
    expect(urls).not.toContain(
      `https://ogabassey.com/blog/iphone-guide/opengraph-image${BOT_QUERY}`
    );
    expect(urls).toContain('https://www.ogabassey.com/blog/iphone-guide');
    expect(urls).toContain(
      `https://www.ogabassey.com/blog/iphone-guide${BOT_QUERY}`
    );
  });

  it('does not purge blog documents when no linked posts are supplied', () => {
    const urls = buildStorefrontProductPurgeUrls(
      ['ogabassey'],
      [{ slug: 'iphone-16', categorySegment: 'smartphones' }]
    );

    expect(urls.some((url) => url.includes('/blog'))).toBe(false);
  });
});
