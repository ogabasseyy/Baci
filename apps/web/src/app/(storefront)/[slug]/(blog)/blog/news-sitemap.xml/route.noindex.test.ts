import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewsSitemapRouteContext } from './route';

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';
process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'usebaci.com';

let mockHeaders = new Map<string, string>();
let mockBlogPosts: Array<{
  slug: string;
  title: string | null;
  category?: string | null;
  published_at: string | null;
  updated_at: string | null;
  seo_noindex?: boolean | null;
}> = [];

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => mockHeaders),
}));

const mockLimit = vi.fn(() => ({ data: mockBlogPosts, error: null }));
const mockOrder = vi.fn(() => ({ limit: mockLimit }));
const mockGte = vi.fn(() => ({ order: mockOrder }));
const mockNot = vi.fn(() => ({ gte: mockGte }));
const mockFilter = vi.fn(() => ({ not: mockNot }));
const mockEq = vi.fn(() => ({ eq: mockEq, filter: mockFilter, not: mockNot }));
const mockSelect = vi.fn(() => ({ eq: mockEq }));
const mockFrom = vi.fn(() => ({ select: mockSelect }));

vi.mock('../../../sitemap-data', () => ({
  createSitemapUnavailableResponse: () => new Response('', { status: 503 }),
  resolveStorefrontSitemapContext: vi.fn(async () => ({
    merchant: {
      business_name: 'Ogabassey Easybuy Gadgets',
      custom_domain: 'ogabassey.com',
      id: 'merchant-1',
      is_published: true,
      slug: 'ogabassey',
      feature_settings: { blog_enabled: true },
    },
    storeUrl: 'https://ogabassey.com',
    supabase: { from: mockFrom },
  })),
}));

let GET: typeof import('./route').GET;
let buildNewsSitemapEntries: typeof import('./route').buildNewsSitemapEntries;

describe('GET /blog/news-sitemap.xml seo_noindex exclusion', () => {
  beforeAll(async () => {
    ({ GET, buildNewsSitemapEntries } = await import('./route'));
  }, 30_000);

  beforeEach(() => {
    vi.clearAllMocks();
    mockHeaders = new Map([['host', 'ogabassey.com']]);
    mockBlogPosts = [];
  });

  it('filters seo_noindex=false in SQL and omits seo_noindex posts in buildNewsSitemapEntries', async () => {
    const nowIso = new Date().toISOString();
    mockBlogPosts = [
      {
        slug: 'galaxy-s26-launch-nigeria',
        title: 'Galaxy S26 Launch in Nigeria',
        category: 'News',
        published_at: nowIso,
        updated_at: nowIso,
        seo_noindex: false,
      },
      {
        slug: 'pruned-news-item-1788000000',
        title: 'Pruned Low-Signal News Item',
        category: 'News',
        published_at: nowIso,
        updated_at: nowIso,
        seo_noindex: true,
      },
    ];

    const entries = buildNewsSitemapEntries({
      posts: mockBlogPosts,
      publicationName: 'Ogabassey Easybuy Gadgets',
      storeUrl: 'https://ogabassey.com',
    });

    expect(entries.map((entry) => entry.loc)).toEqual([
      'https://ogabassey.com/blog/galaxy-s26-launch-nigeria',
    ]);

    const context: NewsSitemapRouteContext = {
      params: Promise.resolve({ slug: 'ogabassey' }),
    };
    const response = await GET(
      new Request('https://ogabassey.com/blog/news-sitemap.xml', {
        headers: { host: 'ogabassey.com' },
      }),
      context
    );
    const xml = await response.text();

    expect(mockSelect).toHaveBeenCalledWith(
      expect.stringContaining('seo_noindex')
    );
    expect(mockEq).toHaveBeenCalledWith('seo_noindex', false);
    expect(xml).toContain('galaxy-s26-launch-nigeria');
    expect(xml).not.toContain('pruned-news-item-1788000000');
  });
});
