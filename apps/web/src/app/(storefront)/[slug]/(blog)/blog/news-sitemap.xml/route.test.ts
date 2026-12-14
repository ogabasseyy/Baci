import { beforeEach, describe, expect, it, vi } from 'vitest';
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
}> = [];
let mockBlogPostError: Error | null = null;

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => mockHeaders),
}));

const mockGetMerchantByIdentifier = vi.fn();

vi.mock('@/lib/cached-data', () => ({
  getMerchantByIdentifier: (...args: unknown[]) =>
    mockGetMerchantByIdentifier(...args),
}));

const mockLimit = vi.fn(() => ({
  data: mockBlogPosts,
  error: mockBlogPostError,
}));
const mockOrder = vi.fn(() => ({ limit: mockLimit }));
const mockGte = vi.fn(() => ({ order: mockOrder }));
const mockNot = vi.fn(() => ({ gte: mockGte }));
const mockIlike = vi.fn(() => ({ not: mockNot }));
const mockEq = vi.fn(() => ({ eq: mockEq, ilike: mockIlike, not: mockNot }));
const mockSelect = vi.fn(() => ({ eq: mockEq }));
const mockFrom = vi.fn(() => ({ select: mockSelect }));

vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: vi.fn(() => ({
    from: mockFrom,
  })),
}));

function createNewsSitemapRequest(host = 'ogabassey.com') {
  return new Request(`https://${host}/blog/news-sitemap.xml`, {
    headers: { host },
  });
}

function createNewsSitemapRouteContext(
  slug = 'ogabassey'
): NewsSitemapRouteContext {
  return { params: Promise.resolve({ slug }) };
}

const recentDate = '2026-06-11T06:00:00.000Z';
const updatedDate = '2026-06-11T07:00:00.000Z';
const makePost = (slug: string, title: string, category = 'News') => ({
  slug,
  title,
  category,
  published_at: recentDate,
  updated_at: updatedDate,
});

describe('GET /blog/news-sitemap.xml', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-11T09:00:00.000Z'));
    mockHeaders = new Map([['host', 'ogabassey.com']]);
    mockBlogPosts = [];
    mockBlogPostError = null;
    mockGetMerchantByIdentifier.mockResolvedValue({
      business_name: 'Ogabassey Easybuy Gadgets',
      custom_domain: 'ogabassey.com',
      id: 'merchant-1',
      is_published: true,
      slug: 'ogabassey',
      feature_settings: { blog_enabled: true },
    });
  });

  it('returns a Google News sitemap strictly for recent News category posts (including whitespace-padded values)', async () => {
    mockBlogPosts = [
      makePost(
        'infinix-hot-70-nigeria-release',
        'Infinix Hot 70 Nigeria Release: What Buyers Should Know'
      ),
      makePost(
        'padded-news-release',
        'Samsung Galaxy S26 Launch Date in Nigeria Confirmed',
        ' News '
      ),
      makePost('tech-news-roundup', 'Weekly Tech News Roundup', 'Tech News'),
      makePost(
        'best-phones-under-300k-in-nigeria',
        'Best Phones Under 300k in Nigeria (2026 Buyer Guide)',
        'Smartphones'
      ),
      makePost(
        'test-post-agent-integration-working',
        'Test Post: Agent Integration Working'
      ),
    ];

    const { GET } = await import('./route');
    const response = await GET(
      createNewsSitemapRequest(),
      createNewsSitemapRouteContext()
    );
    const xml = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe(
      'application/xml; charset=utf-8'
    );
    expect(response.headers.get('cache-control')).toBe(
      'public, s-maxage=1800, stale-while-revalidate=1800'
    );
    expect(xml).toContain(
      'xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"'
    );
    expect(xml).toContain(
      '<loc>https://ogabassey.com/blog/infinix-hot-70-nigeria-release</loc>'
    );
    expect(xml).toContain(
      '<loc>https://ogabassey.com/blog/padded-news-release</loc>'
    );
    expect(xml).toContain('<news:name>Ogabassey Easybuy Gadgets</news:name>');
    expect(xml).toContain('<news:language>en</news:language>');
    expect(xml).toContain(
      '<news:publication_date>2026-06-11T06:00:00.000Z</news:publication_date>'
    );
    for (const excluded of [
      'tech-news-roundup',
      'best-phones-under-300k-in-nigeria',
      'test-post-agent-integration-working',
    ]) {
      expect(xml).not.toContain(excluded);
    }
    expect(mockIlike).toHaveBeenCalledWith('category', '%news%');
    expect(mockGte).toHaveBeenCalledWith(
      'published_at',
      '2026-06-09T10:05:00.000Z'
    );
    expect(mockOrder).toHaveBeenCalledWith('published_at', {
      ascending: false,
    });
    expect(mockLimit).toHaveBeenCalledWith(1000);
  });

  it.each([
    [
      'blog disabled',
      { is_published: true, feature_settings: { blog_enabled: false } },
    ],
    [
      'unpublished storefront',
      { is_published: false, feature_settings: { blog_enabled: true } },
    ],
  ])('returns an empty sitemap without querying posts when %s', async (_label, overrides) => {
    mockGetMerchantByIdentifier.mockResolvedValueOnce({
      business_name: 'Ogabassey Easybuy Gadgets',
      custom_domain: 'ogabassey.com',
      id: 'merchant-1',
      slug: 'ogabassey',
      ...overrides,
    });

    const { GET } = await import('./route');
    const response = await GET(
      createNewsSitemapRequest(),
      createNewsSitemapRouteContext()
    );
    const xml = await response.text();

    expect(response.status).toBe(200);
    expect(xml).toContain('<urlset');
    expect(xml).not.toContain('<url>');
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('escapes XML text from titles and publication names', async () => {
    mockGetMerchantByIdentifier.mockResolvedValueOnce({
      business_name: 'Ogabassey & Sons',
      custom_domain: 'ogabassey.com',
      id: 'merchant-1',
      is_published: true,
      slug: 'ogabassey',
      feature_settings: { blog_enabled: true },
    });
    mockBlogPosts = [
      {
        slug: 'buyers-guide',
        title: 'Phones < Tablets & "Deals"',
        category: 'News',
        published_at: '2026-06-11T06:00:00.000Z',
        updated_at: null,
      },
    ];
    const { GET } = await import('./route');
    const xml = await (
      await GET(createNewsSitemapRequest(), createNewsSitemapRouteContext())
    ).text();
    expect(xml).toContain('<news:name>Ogabassey &amp; Sons</news:name>');
    expect(xml).toContain(
      '<news:title>Phones &lt; Tablets &amp; &quot;Deals&quot;</news:title>'
    );
  });

  it('returns a no-store 503 when the storefront context cannot be resolved', async () => {
    mockGetMerchantByIdentifier.mockResolvedValue(null);
    const { GET } = await import('./route');
    const response = await GET(
      createNewsSitemapRequest('unknown.example.com'),
      createNewsSitemapRouteContext('unknown')
    );
    const xml = await response.text();
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('retry-after')).toBe('300');
    expect(xml).toContain('<urlset');
    expect(xml).not.toContain('<url>');
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('returns an empty sitemap when there are no recent blog posts', async () => {
    const { GET } = await import('./route');
    const response = await GET(
      createNewsSitemapRequest(),
      createNewsSitemapRouteContext()
    );
    const xml = await response.text();
    expect(response.status).toBe(200);
    expect(xml).toContain('<urlset');
    expect(xml).not.toContain('<url>');
    expect(mockFrom).toHaveBeenCalledWith('blog_posts');
  });

  it('filters posts missing a usable title or publication date', async () => {
    mockBlogPosts = [
      {
        slug: 'missing-title',
        title: '   ',
        category: 'News',
        published_at: '2026-06-11T06:00:00.000Z',
        updated_at: null,
      },
      {
        slug: 'missing-date',
        title: 'Missing date should not appear',
        category: 'News',
        published_at: null,
        updated_at: null,
      },
    ];
    const { GET } = await import('./route');
    const response = await GET(
      createNewsSitemapRequest(),
      createNewsSitemapRouteContext()
    );
    const xml = await response.text();
    expect(response.status).toBe(200);
    expect(xml).not.toContain('missing-title');
    expect(xml).not.toContain('missing-date');
    expect(xml).not.toContain('<url>');
  });

  it('throws a controlled error when the blog post query fails', async () => {
    mockBlogPostError = new Error('db');
    const { GET } = await import('./route');
    await expect(
      GET(createNewsSitemapRequest(), createNewsSitemapRouteContext())
    ).rejects.toThrow('Failed to fetch blog posts for Google News sitemap');
  });

  it('uses the route slug to resolve root-domain path-mode sitemap requests', async () => {
    mockHeaders = new Map([['host', 'usebaci.com']]);
    mockBlogPosts = [
      {
        slug: 'path-mode-news',
        title: 'Path Mode News',
        category: 'news',
        published_at: '2026-06-11T06:00:00.000Z',
        updated_at: null,
      },
    ];
    const { GET } = await import('./route');
    const response = await GET(
      new Request('https://usebaci.com/ogabassey/blog/news-sitemap.xml', {
        headers: { host: 'usebaci.com' },
      }),
      createNewsSitemapRouteContext('ogabassey')
    );
    expect(response.status).toBe(200);
    expect(mockGetMerchantByIdentifier).toHaveBeenCalledWith('ogabassey');
    expect(await response.text()).toContain(
      '<news:title>Path Mode News</news:title>'
    );
  });
});
