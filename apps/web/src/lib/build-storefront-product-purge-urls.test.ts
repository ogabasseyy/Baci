import { describe, expect, it } from 'vitest';
import { buildStorefrontProductPurgeUrls } from './storefront-product-purge-urls';

const BOT_QUERY = '?__baci_metadata_cache_bucket=metadata-blocking';

function htmlPair(url: string): [string, string] {
  return [url, `${url}${BOT_QUERY}`];
}

describe('buildStorefrontProductPurgeUrls', () => {
  it('emits canonical PDP, fallback PDP, category listing, and home (with bot-partition siblings) per hostname', () => {
    const urls = buildStorefrontProductPurgeUrls(
      ['ogabassey'],
      [{ slug: 'iphone-15', categorySegment: 'smartphones' }]
    );

    expect(urls).toEqual([
      ...htmlPair('https://ogabassey.com/'),
      ...htmlPair('https://ogabassey.com/products'),
      ...htmlPair('https://ogabassey.com/smartphones/iphone-15'),
      ...htmlPair('https://ogabassey.com/products/iphone-15'),
      'https://ogabassey.com/.baci-variant/v1/iphone-15',
      ...htmlPair('https://ogabassey.com/smartphones'),
      ...htmlPair('https://www.ogabassey.com/'),
      ...htmlPair('https://www.ogabassey.com/products'),
      ...htmlPair('https://www.ogabassey.com/smartphones/iphone-15'),
      ...htmlPair('https://www.ogabassey.com/products/iphone-15'),
      ...htmlPair('https://www.ogabassey.com/smartphones'),
    ]);
  });

  it('emits the /products listing once per hostname for every product mutation', () => {
    const urls = buildStorefrontProductPurgeUrls(
      ['ogabassey'],
      [{ slug: 'iphone-15', categorySegment: 'smartphones' }]
    );

    // The all-products listing is a cacheable public document, so it must be
    // evicted (exactly once per hostname) on any product change.
    expect(
      urls.filter((url) => url === 'https://ogabassey.com/products')
    ).toEqual(['https://ogabassey.com/products']);
    expect(
      urls.filter((url) => url === `https://ogabassey.com/products${BOT_QUERY}`)
    ).toEqual([`https://ogabassey.com/products${BOT_QUERY}`]);
    expect(urls).toContain('https://www.ogabassey.com/products');
    expect(urls).toContain(`https://www.ogabassey.com/products${BOT_QUERY}`);
  });

  it('emits only the fallback PDP, products listing, and home when the category is unknown', () => {
    const urls = buildStorefrontProductPurgeUrls(
      ['ogabassey'],
      [{ slug: 'mystery-box', categorySegment: null }]
    );

    expect(urls).toEqual([
      ...htmlPair('https://ogabassey.com/'),
      ...htmlPair('https://ogabassey.com/products'),
      ...htmlPair('https://ogabassey.com/products/mystery-box'),
      'https://ogabassey.com/.baci-variant/v1/mystery-box',
      ...htmlPair('https://www.ogabassey.com/'),
      ...htmlPair('https://www.ogabassey.com/products'),
      ...htmlPair('https://www.ogabassey.com/products/mystery-box'),
    ]);
  });

  it('emits one listing per distinct category across multiple products', () => {
    const urls = buildStorefrontProductPurgeUrls(
      ['ogabassey.com'],
      [
        { slug: 'iphone-15', categorySegment: 'smartphones' },
        { slug: 'galaxy-s24', categorySegment: 'smartphones' },
        { slug: 'ipad-air', categorySegment: 'tablets' },
      ]
    );

    // The two smartphones collapse to a single /smartphones listing; each PDP
    // (canonical + fallback) is still emitted.
    expect(urls).toEqual([
      ...htmlPair('https://ogabassey.com/'),
      ...htmlPair('https://ogabassey.com/products'),
      ...htmlPair('https://ogabassey.com/smartphones/iphone-15'),
      ...htmlPair('https://ogabassey.com/products/iphone-15'),
      'https://ogabassey.com/.baci-variant/v1/iphone-15',
      ...htmlPair('https://ogabassey.com/smartphones/galaxy-s24'),
      ...htmlPair('https://ogabassey.com/products/galaxy-s24'),
      'https://ogabassey.com/.baci-variant/v1/galaxy-s24',
      ...htmlPair('https://ogabassey.com/tablets/ipad-air'),
      ...htmlPair('https://ogabassey.com/products/ipad-air'),
      'https://ogabassey.com/.baci-variant/v1/ipad-air',
      ...htmlPair('https://ogabassey.com/smartphones'),
      ...htmlPair('https://ogabassey.com/tablets'),
      ...htmlPair('https://www.ogabassey.com/'),
      ...htmlPair('https://www.ogabassey.com/products'),
      ...htmlPair('https://www.ogabassey.com/smartphones/iphone-15'),
      ...htmlPair('https://www.ogabassey.com/products/iphone-15'),
      ...htmlPair('https://www.ogabassey.com/smartphones/galaxy-s24'),
      ...htmlPair('https://www.ogabassey.com/products/galaxy-s24'),
      ...htmlPair('https://www.ogabassey.com/tablets/ipad-air'),
      ...htmlPair('https://www.ogabassey.com/products/ipad-air'),
      ...htmlPair('https://www.ogabassey.com/smartphones'),
      ...htmlPair('https://www.ogabassey.com/tablets'),
    ]);
  });

  it('preserves original slug and category casing (CDN paths are case-sensitive)', () => {
    const urls = buildStorefrontProductPurgeUrls(
      ['ogabassey'],
      [{ slug: 'IPhone-15', categorySegment: 'Smartphones' }]
    );

    expect(urls).toEqual([
      ...htmlPair('https://ogabassey.com/'),
      ...htmlPair('https://ogabassey.com/products'),
      ...htmlPair('https://ogabassey.com/Smartphones/IPhone-15'),
      ...htmlPair('https://ogabassey.com/products/IPhone-15'),
      ...htmlPair('https://ogabassey.com/Smartphones'),
      ...htmlPair('https://www.ogabassey.com/'),
      ...htmlPair('https://www.ogabassey.com/products'),
      ...htmlPair('https://www.ogabassey.com/Smartphones/IPhone-15'),
      ...htmlPair('https://www.ogabassey.com/products/IPhone-15'),
      ...htmlPair('https://www.ogabassey.com/Smartphones'),
    ]);
  });

  it('keeps case-only-distinct entries (distinct CDN cache keys) and drops blanks and exact duplicates', () => {
    const urls = buildStorefrontProductPurgeUrls(
      ['ogabassey', 'ogabassey.com'],
      [
        { slug: 'iphone-15', categorySegment: 'smartphones' },
        { slug: 'IPHONE-15', categorySegment: 'SMARTPHONES' },
        { slug: 'iphone-15', categorySegment: 'smartphones' },
        { slug: '   ', categorySegment: 'smartphones' },
      ]
    );

    // CDN paths are case-sensitive: a case-only rename means the old and new
    // URLs are two distinct cached entries, so BOTH must be purged. Exact
    // duplicates and blank slugs are dropped.
    expect(urls).toEqual([
      ...htmlPair('https://ogabassey.com/'),
      ...htmlPair('https://ogabassey.com/products'),
      ...htmlPair('https://ogabassey.com/smartphones/iphone-15'),
      ...htmlPair('https://ogabassey.com/products/iphone-15'),
      'https://ogabassey.com/.baci-variant/v1/iphone-15',
      ...htmlPair('https://ogabassey.com/SMARTPHONES/IPHONE-15'),
      ...htmlPair('https://ogabassey.com/products/IPHONE-15'),
      ...htmlPair('https://ogabassey.com/smartphones'),
      ...htmlPair('https://ogabassey.com/SMARTPHONES'),
      ...htmlPair('https://www.ogabassey.com/'),
      ...htmlPair('https://www.ogabassey.com/products'),
      ...htmlPair('https://www.ogabassey.com/smartphones/iphone-15'),
      ...htmlPair('https://www.ogabassey.com/products/iphone-15'),
      ...htmlPair('https://www.ogabassey.com/SMARTPHONES/IPHONE-15'),
      ...htmlPair('https://www.ogabassey.com/products/IPHONE-15'),
      ...htmlPair('https://www.ogabassey.com/smartphones'),
      ...htmlPair('https://www.ogabassey.com/SMARTPHONES'),
    ]);
  });

  it('returns an empty list for storefronts without a public cache policy', () => {
    expect(
      buildStorefrontProductPurgeUrls('unknown-store'.split(','), [
        { slug: 'iphone-15', categorySegment: 'smartphones' },
      ])
    ).toEqual([]);
  });

  it('returns an empty list when there are no identifiers', () => {
    expect(
      buildStorefrontProductPurgeUrls([], [{ slug: 'iphone-15' }])
    ).toEqual([]);
  });

  it('returns an empty list when there are no entries', () => {
    expect(buildStorefrontProductPurgeUrls(['ogabassey'], [])).toEqual([]);
  });

  it('returns an empty list when every entry has a blank slug', () => {
    expect(
      buildStorefrontProductPurgeUrls(['ogabassey'], [{ slug: '  ' }])
    ).toEqual([]);
  });

  it('keeps every PDP URL in a high-cardinality batch', () => {
    const entries = Array.from({ length: 51 }, (_, index) => ({
      slug: `product-${index}`,
      categorySegment: 'smartphones',
    }));
    const urls = buildStorefrontProductPurgeUrls(['ogabassey'], entries);

    expect(urls).toEqual(
      expect.arrayContaining([
        'https://ogabassey.com/smartphones/product-0',
        'https://ogabassey.com/products/product-0',
        'https://ogabassey.com/smartphones/product-50',
        'https://ogabassey.com/products/product-50',
        'https://www.ogabassey.com/smartphones/product-50',
        'https://www.ogabassey.com/products/product-50',
      ])
    );
  });
});
