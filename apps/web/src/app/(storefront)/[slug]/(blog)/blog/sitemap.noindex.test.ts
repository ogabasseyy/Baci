import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';
process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'usebaci.com';

let mockHeaders = new Map<string, string>();

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => mockHeaders),
}));

const mockGetMerchantByIdentifier = vi.fn();

interface SitemapBlogRow {
  slug: string;
  title: string;
  category?: string | null;
  author_name?: string | null;
  published_at: string;
  updated_at: string;
  featured_image_url: string | null;
  seo_noindex?: boolean | null;
}

interface SitemapQueryResult {
  data: SitemapBlogRow[] | null;
  error: Error | null;
}

interface EqChain {
  eq: (key: string, value: string) => EqChain;
  not: (key: string, operator: string, value: null) => SitemapQueryResult;
}

const mockNot =
  vi.fn<(key: string, operator: string, value: null) => SitemapQueryResult>();
const mockEq = vi.fn<(key: string, value: string) => EqChain>();
mockEq.mockImplementation(() => ({ eq: mockEq, not: mockNot }));
const mockSelect = vi.fn<(cols: string) => EqChain>(() => ({
  eq: mockEq,
  not: mockNot,
}));
const mockFrom = vi.fn(() => ({ select: mockSelect }));

vi.mock('../../sitemap-data', () => ({
  resolveStorefrontSitemapContext: async (headersList: Headers) => {
    const identifier = headersList.get('x-custom-domain') ?? '';
    const merchant = await mockGetMerchantByIdentifier(identifier);
    if (!merchant) return null;

    return {
      merchant,
      storeUrl: 'https://ogabassey.com',
      supabase: { from: mockFrom },
    };
  },
}));

let sitemap: typeof import('./sitemap').default;

describe('blog sitemap seo_noindex exclusion', () => {
  beforeAll(async () => {
    ({ default: sitemap } = await import('./sitemap'));
  }, 30_000);

  beforeEach(() => {
    vi.clearAllMocks();
    mockHeaders = new Map([['x-custom-domain', 'ogabassey.com']]);
    mockGetMerchantByIdentifier.mockResolvedValue({
      id: 'merchant-1',
      slug: 'ogabassey',
      custom_domain: 'ogabassey.com',
      is_published: true,
      feature_settings: { blog_enabled: true },
    });
    mockEq.mockImplementation(() => ({ eq: mockEq, not: mockNot }));
  });

  it('excludes seo_noindex posts from post URLs and category hub counts', async () => {
    mockNot.mockReturnValue({
      data: [
        {
          slug: 'iphone-16-buyer-guide',
          title: 'iPhone 16 Buyer Guide',
          category: 'Smartphones',
          published_at: '2026-06-01T00:00:00Z',
          updated_at: '2026-06-02T00:00:00Z',
          featured_image_url: null,
          seo_noindex: false,
        },
        {
          slug: 'galaxy-s25-buyer-guide',
          title: 'Galaxy S25 Buyer Guide',
          category: 'Smartphones',
          published_at: '2026-06-03T00:00:00Z',
          updated_at: '2026-06-04T00:00:00Z',
          featured_image_url: null,
        },
        {
          slug: 'zero-impression-pruned-post-1787118852',
          title: 'Pruned AI Post',
          category: 'Smartphones',
          published_at: '2026-06-05T00:00:00Z',
          updated_at: '2026-06-10T00:00:00Z',
          featured_image_url: null,
          seo_noindex: true,
        },
      ],
      error: null,
    });

    const entries = await sitemap();
    const urls = entries.map((entry) => entry.url);

    expect(mockSelect).toHaveBeenCalledWith(
      expect.stringContaining('seo_noindex')
    );
    expect(urls).toContain('https://ogabassey.com/blog');
    expect(urls).toContain('https://ogabassey.com/blog/iphone-16-buyer-guide');
    expect(urls).toContain('https://ogabassey.com/blog/galaxy-s25-buyer-guide');
    expect(urls).not.toContain(
      'https://ogabassey.com/blog/zero-impression-pruned-post-1787118852'
    );
    // Only 2 indexable Smartphones posts remain (below MIN_CATEGORY_HUB_POSTS = 3)
    expect(urls).not.toContain(
      'https://ogabassey.com/blog/category/smartphones'
    );
    // Blog hub lastModified uses the newest indexable post, not the pruned post
    expect((entries[0].lastModified as Date).toISOString()).toBe(
      '2026-06-04T00:00:00.000Z'
    );
  });
});
