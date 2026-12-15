import { describe, expect, it } from 'vitest';
import { getProductSitemapEntries } from './get-product-sitemap-entries';

describe('getProductSitemapEntries', () => {
  it('merges active and verified ever-published standalone archived PDPs while deduplicating URLs and filtering invalid rows', async () => {
    const activeRows = [
      {
        id: 'act-1',
        name: 'iPhone 16 Pro',
        slug: 'iphone-16-pro',
        category: 'Smartphones',
        canonical_url: null,
        images: ['https://ogabassey.com/iphone-16-pro.jpg'],
        updated_at: '2026-12-14T11:00:00Z',
        categories: { slug: 'smartphones', is_active: true },
      },
    ];
    const query = {
      eq: () => query,
      order: () => query,
      range: () => ({ data: activeRows, error: null }),
    };

    const entries = await getProductSitemapEntries({
      merchant: { id: 'merchant-1', slug: 'ogabassey', is_published: true },
      storeUrl: 'https://ogabassey.com',
      supabase: {
        from: () => ({ select: () => query }),
        rpc: () =>
          Promise.resolve({
            data: [
              {
                id: 'arch-dup',
                name: 'Duplicate URL Phone',
                slug: 'iphone-16-pro',
                category: 'Smartphones',
                canonical_url: null,
                images: [],
                updated_at: '2026-12-14T10:00:00Z',
                category_slug: 'smartphones',
              },
              {
                id: 'arch-1',
                name: 'Discontinued iPhone 12 Pro',
                slug: 'iphone-12-pro',
                category: 'Smartphones',
                canonical_url: null,
                images: ['https://ogabassey.com/iphone-12-pro.jpg'],
                updated_at: '2026-12-14T09:00:00Z',
                category_slug: 'smartphones',
              },
              {
                id: 'arch-blank',
                name: '   ',
                slug: 'blank-name',
                category: 'Smartphones',
                canonical_url: null,
                images: [],
                updated_at: null,
                category_slug: 'smartphones',
              },
            ],
            error: null,
          }),
      },
    } as never);

    expect(entries.map((entry) => entry.url)).toEqual([
      'https://ogabassey.com/smartphones/iphone-16-pro',
      'https://ogabassey.com/smartphones/iphone-12-pro',
    ]);
  });
});
