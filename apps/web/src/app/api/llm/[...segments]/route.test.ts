import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toLlmApiPath } from '@/lib/proxy/machine-responses';
import { StorefrontReadUnavailableError } from '@/lib/storefront-read-result';

/* ------------------------------------------------------------------ */
/*  Hoisted mock fns                                                   */
/* ------------------------------------------------------------------ */
const getMerchantByIdentifier = vi.fn();
const getCachedBlogListing = vi.fn();
const getCachedBlogPost = vi.fn();
const getCachedCategoryPageData = vi.fn();
const getCachedProductWithDetails = vi.fn();

const buildBlogIndexMarkdown = vi.fn();
const buildBlogPostMarkdown = vi.fn();
const buildCategoryMarkdown = vi.fn();
const buildProductMarkdown = vi.fn();
const buildStorefrontAboutMarkdown = vi.fn();
const buildStorefrontContactMarkdown = vi.fn();
const buildStorefrontFaqMarkdown = vi.fn();
const buildStorefrontHomeMarkdown = vi.fn();
const markdownResponse = vi.fn();
const notFoundMarkdownResponse = vi.fn();
const unavailableMarkdownResponse = vi.fn();

const getCurrentSlugForAlias = vi.fn();

vi.mock('@/lib/cached-data', () => ({
  getMerchantByIdentifier,
  getCachedBlogListing,
  getCachedBlogPost,
  getCachedCategoryPageData,
  getCachedProductWithDetails,
}));

vi.mock('@/lib/slug-alias-cache', () => ({
  getCurrentSlugForAlias,
}));

vi.mock('@/lib/llms-markdown', () => ({
  buildBlogIndexMarkdown,
  buildBlogPostMarkdown,
  buildCategoryMarkdown,
  buildProductMarkdown,
  buildStorefrontAboutMarkdown,
  buildStorefrontContactMarkdown,
  buildStorefrontFaqMarkdown,
  buildStorefrontHomeMarkdown,
  markdownResponse,
  notFoundMarkdownResponse,
  unavailableMarkdownResponse,
}));

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */
/** Non-localhost hosts always resolve canonical origins to https: regardless of NODE_ENV */
const HOST = 'ogabassey.com';
const ORIGIN = `https://${HOST}`;

function makeRequest(path: string): Request {
  return new Request(`https://${HOST}${path}`, {
    headers: { host: HOST },
  });
}

function makeParams(segments: string[]) {
  return { params: Promise.resolve({ segments }) };
}

const baseMerchant = {
  id: 'm1',
  business_name: 'Ogabassey',
  slug: 'ogabassey',
  is_published: true,
  payout_currency: 'NGN',
  about_page: null as string | null,
  pages: null as Record<string, string> | null,
  email: null as string | null,
  phone: null as string | null,
  faq_items: null as unknown[] | null,
};

/* ------------------------------------------------------------------ */
/*  Tests                                                              */
/* ------------------------------------------------------------------ */
describe('GET /api/llm/[...segments]', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    getCurrentSlugForAlias.mockResolvedValue(null);
    markdownResponse.mockImplementation(
      (body: string) =>
        new Response(body, {
          status: 200,
          headers: { 'content-type': 'text/markdown; charset=utf-8' },
        })
    );
    notFoundMarkdownResponse.mockImplementation(
      (body: string, options?: { noStore?: boolean }) =>
        new Response(body, {
          status: 404,
          headers: {
            'content-type': 'text/markdown; charset=utf-8',
            vary: 'Accept',
            'x-robots-tag': 'noindex, noarchive',
            ...(options?.noStore
              ? {
                  'cache-control': 'no-store, max-age=0, must-revalidate',
                  'cdn-cache-control': 'no-store',
                  'vercel-cdn-cache-control': 'no-store',
                }
              : {}),
          },
        })
    );
    unavailableMarkdownResponse.mockImplementation(
      (body: string) =>
        new Response(body, {
          status: 503,
          headers: { 'content-type': 'text/markdown; charset=utf-8' },
        })
    );
  });

  /* ------ Empty segments ------ */
  describe('empty segments', () => {
    it('returns 404 when segments array is empty', async () => {
      const { GET } = await import('./route');
      const response = await GET(makeRequest('/api/llm'), makeParams([]));

      expect(response.status).toBe(404);
      expect(getMerchantByIdentifier).not.toHaveBeenCalled();
    });
  });

  /* ------ Merchant not found & host binding ------ */
  describe('merchant not found and host binding', () => {
    it('returns 404 when merchant does not exist on the platform host', async () => {
      getMerchantByIdentifier.mockResolvedValue(null);

      const { GET } = await import('./route');
      const response = await GET(
        new Request('https://usebaci.com/api/llm/unknown-store', {
          headers: { host: 'usebaci.com' },
        }),
        makeParams(['unknown-store'])
      );

      expect(response.status).toBe(404);
      expect(response.headers.get('cache-control')).toBe(
        'no-store, max-age=0, must-revalidate'
      );
      expect(notFoundMarkdownResponse).toHaveBeenCalledWith(
        expect.any(String),
        { noStore: true }
      );
      expect(getMerchantByIdentifier).toHaveBeenCalledWith('unknown-store');
    });

    it('rejects over-long or repeatedly-encoded platform slug segments before cached merchant lookup', async () => {
      const { GET } = await import('./route');
      const overLongSlug = 'a'.repeat(4000);
      const overEncodedSlug = `${'%25252525'.repeat(5)}store`;

      for (const badSlug of [overLongSlug, overEncodedSlug]) {
        const response = await GET(
          new Request('https://usebaci.com/api/llm/bad', {
            headers: { host: 'usebaci.com' },
          }),
          makeParams([badSlug])
        );

        expect(response.status).toBe(404);
        expect(response.headers.get('cache-control')).toBe(
          'no-store, max-age=0, must-revalidate'
        );
      }

      expect(getMerchantByIdentifier).not.toHaveBeenCalled();
    });

    it('rejects cross-tenant path slugs on storefront custom-domain and subdomain hosts with no-store 404', async () => {
      const tenantA = {
        ...baseMerchant,
        id: 'm-tenant-a',
        business_name: 'Tenant A',
        slug: 'tenant-a',
        custom_domain: 'tenant-a.example',
      };
      const tenantB = {
        ...baseMerchant,
        id: 'm-tenant-b',
        business_name: 'Tenant B',
        slug: 'tenant-b',
        custom_domain: 'tenant-b.example',
      };
      getMerchantByIdentifier.mockImplementation(async (identifier: string) => {
        if (identifier === 'tenant-a.example' || identifier === 'tenant-a') {
          return tenantA;
        }
        if (identifier === 'tenant-b.example' || identifier === 'tenant-b') {
          return tenantB;
        }
        return null;
      });
      buildStorefrontHomeMarkdown.mockReturnValue('# Tenant A\n');

      const { GET } = await import('./route');

      for (const req of [
        new Request('https://tenant-a.example/api/llm/tenant-b', {
          headers: { host: 'tenant-a.example' },
        }),
        new Request('https://tenant-a.usebaci.com/api/llm/tenant-b', {
          headers: { host: 'tenant-a.usebaci.com' },
        }),
        new Request('https://unknown-host.example/api/llm/tenant-b', {
          headers: { host: 'unknown-host.example' },
        }),
      ]) {
        const res = await GET(req, makeParams(['tenant-b']));
        expect(res.status).toBe(404);
        expect(res.headers.get('content-type')).toBe(
          'text/markdown; charset=utf-8'
        );
        expect(res.headers.get('cache-control')).toBe(
          'no-store, max-age=0, must-revalidate'
        );
        expect(res.headers.get('cdn-cache-control')).toBe('no-store');
        expect(res.headers.get('vercel-cdn-cache-control')).toBe('no-store');
        expect(res.headers.get('vary')).toBe('Accept');
        expect(res.headers.get('x-robots-tag')).toBe('noindex, noarchive');
      }
      expect(getMerchantByIdentifier).not.toHaveBeenCalledWith('tenant-b');

      // Matching host-to-slug and host-to-domain requests succeed and emit
      // https:// canonical origins even in non-production runtimes.
      for (const segment of ['tenant-a', 'tenant-a.example']) {
        const okRes = await GET(
          new Request(`http://tenant-a.example/api/llm/${segment}`, {
            headers: { host: 'tenant-a.example' },
          }),
          makeParams([segment])
        );
        expect(okRes.status).toBe(200);
        expect(buildStorefrontHomeMarkdown).toHaveBeenCalledWith(
          tenantA,
          'https://tenant-a.example'
        );
      }

      // Platform path-based host continues serving any published tenant slug
      // and passes a tenant-scoped base URL so emitted Markdown links keep
      // `/tenant-b` across home, category, and product pages.
      buildStorefrontHomeMarkdown.mockClear();
      buildStorefrontHomeMarkdown.mockReturnValue('# Tenant B\n');
      const platformRes = await GET(
        new Request('https://usebaci.com/api/llm/tenant-b', {
          headers: { host: 'usebaci.com', accept: 'text/markdown' },
        }),
        makeParams(['tenant-b'])
      );
      expect(platformRes.status).toBe(200);
      expect(buildStorefrontHomeMarkdown).toHaveBeenCalledWith(
        tenantB,
        'https://usebaci.com/tenant-b'
      );

      getCachedCategoryPageData.mockResolvedValueOnce({
        isCollection: false,
        name: 'Phones',
        products: [{ id: 'p-1', name: 'Pixel 9', slug: 'pixel-9', price: 100 }],
      });
      buildCategoryMarkdown.mockReturnValue('# Phones\n');
      const platformCategoryRes = await GET(
        new Request('https://usebaci.com/api/llm/tenant-b/phones', {
          headers: { host: 'usebaci.com', accept: 'text/markdown' },
        }),
        makeParams(['tenant-b', 'phones'])
      );
      expect(platformCategoryRes.status).toBe(200);
      expect(buildCategoryMarkdown).toHaveBeenCalledWith(
        tenantB,
        'https://usebaci.com/tenant-b',
        'phones',
        expect.anything()
      );

      getCachedProductWithDetails.mockResolvedValueOnce({
        id: 'p-1',
        name: 'Pixel 9',
        slug: 'pixel-9',
        category_slug: 'phones',
        price: 100,
      });
      buildProductMarkdown.mockReturnValue('# Pixel 9\n');
      const platformProductRes = await GET(
        new Request('https://usebaci.com/api/llm/tenant-b/phones/pixel-9', {
          headers: { host: 'usebaci.com', accept: 'text/markdown' },
        }),
        makeParams(['tenant-b', 'phones', 'pixel-9'])
      );
      expect(platformProductRes.status).toBe(200);
      expect(buildProductMarkdown).toHaveBeenCalledWith(
        tenantB,
        'https://usebaci.com/tenant-b',
        expect.objectContaining({ slug: 'pixel-9' })
      );

      // Comma-form and non-canonical Host headers normalize origin from the
      // same hostname used for tenant binding (preserving valid ports only).
      buildStorefrontHomeMarkdown.mockClear();
      const commaHostRes = await GET(
        new Request('https://tenant-a.example/api/llm/tenant-a', {
          headers: { host: 'WWW.TENANT-A.EXAMPLE, evil.example' },
        }),
        makeParams(['tenant-a'])
      );
      expect(commaHostRes.status).toBe(200);
      expect(buildStorefrontHomeMarkdown).toHaveBeenCalledWith(
        tenantA,
        'https://tenant-a.example'
      );

      buildStorefrontHomeMarkdown.mockClear();
      const portHostRes = await GET(
        new Request('http://localhost:3000/api/llm/tenant-b', {
          headers: { host: 'localhost:3000, evil.example' },
        }),
        makeParams(['tenant-b'])
      );
      expect(portHostRes.status).toBe(200);
      expect(buildStorefrontHomeMarkdown).toHaveBeenCalledWith(
        tenantB,
        'http://localhost:3000/tenant-b'
      );

      buildStorefrontHomeMarkdown.mockClear();
      getMerchantByIdentifier.mockResolvedValueOnce(tenantB);
      const localSubdomainRes = await GET(
        new Request('http://tenant-b.localhost:3000/api/llm/tenant-b', {
          headers: { host: 'tenant-b.localhost:3000' },
        }),
        makeParams(['tenant-b'])
      );
      expect(localSubdomainRes.status).toBe(200);
      expect(buildStorefrontHomeMarkdown).toHaveBeenCalledWith(
        tenantB,
        'http://tenant-b.localhost:3000'
      );
    });
  });

  /* ------ 1 segment: home ------ */
  describe('home page (1 segment)', () => {
    it('returns storefront home markdown', async () => {
      const merchant = { ...baseMerchant };
      getMerchantByIdentifier.mockResolvedValue(merchant);
      buildStorefrontHomeMarkdown.mockReturnValue('# Ogabassey\n');

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey'),
        makeParams(['ogabassey'])
      );

      expect(response.status).toBe(200);
      expect(buildStorefrontHomeMarkdown).toHaveBeenCalledWith(
        merchant,
        ORIGIN
      );
    });
  });

  /* ------ 2 segments: about ------ */
  describe('about page (2 segments)', () => {
    it('returns about markdown when about_page is set', async () => {
      const merchant = { ...baseMerchant, about_page: 'We sell gadgets.' };
      getMerchantByIdentifier.mockResolvedValue(merchant);
      buildStorefrontAboutMarkdown.mockReturnValue('# About\n');

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/about'),
        makeParams(['ogabassey', 'about'])
      );

      expect(response.status).toBe(200);
      expect(buildStorefrontAboutMarkdown).toHaveBeenCalledWith(
        merchant,
        ORIGIN
      );
    });

    it('returns about markdown when pages.about is set', async () => {
      const merchant = {
        ...baseMerchant,
        pages: { about: 'About us content' },
      };
      getMerchantByIdentifier.mockResolvedValue(merchant);
      buildStorefrontAboutMarkdown.mockReturnValue('# About\n');

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/about'),
        makeParams(['ogabassey', 'about'])
      );

      expect(response.status).toBe(200);
    });

    it('returns fallback about markdown when no about content exists', async () => {
      const merchant = { ...baseMerchant };
      getMerchantByIdentifier.mockResolvedValue(merchant);
      buildStorefrontAboutMarkdown.mockReturnValue('# About\n');

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/about'),
        makeParams(['ogabassey', 'about'])
      );

      expect(response.status).toBe(200);
      expect(buildStorefrontAboutMarkdown).toHaveBeenCalledWith(
        merchant,
        ORIGIN
      );
    });
  });

  /* ------ 2 segments: contact ------ */
  describe('contact page (2 segments)', () => {
    it('returns contact markdown when support_email is set', async () => {
      const merchant = {
        ...baseMerchant,
        support_email: 'support@ogabassey.com',
      };
      getMerchantByIdentifier.mockResolvedValue(merchant);
      buildStorefrontContactMarkdown.mockReturnValue('# Contact\n');

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/contact'),
        makeParams(['ogabassey', 'contact'])
      );

      expect(response.status).toBe(200);
      expect(buildStorefrontContactMarkdown).toHaveBeenCalledWith(
        merchant,
        ORIGIN
      );
    });

    it('returns contact markdown when support_phone is set', async () => {
      const merchant = {
        ...baseMerchant,
        support_phone: '+2348012345678',
      };
      getMerchantByIdentifier.mockResolvedValue(merchant);
      buildStorefrontContactMarkdown.mockReturnValue('# Contact\n');

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/contact'),
        makeParams(['ogabassey', 'contact'])
      );

      expect(response.status).toBe(200);
    });

    it('returns 404 when only personal account email/phone are set without support contacts', async () => {
      const merchant = {
        ...baseMerchant,
        email: 'owner@personal.example',
        phone: '+2348011111111',
        support_email: null,
        support_phone: null,
      };
      getMerchantByIdentifier.mockResolvedValue(merchant);

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/contact'),
        makeParams(['ogabassey', 'contact'])
      );

      expect(response.status).toBe(404);
    });

    it('returns 404 when merchant opts out via allow_agent_discovery: false', async () => {
      getMerchantByIdentifier.mockResolvedValue({
        ...baseMerchant,
        support_email: 'support@ogabassey.com',
        storefront_brand_settings: { allow_agent_discovery: false },
      });

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/contact'),
        makeParams(['ogabassey', 'contact'])
      );

      expect(response.status).toBe(404);
      expect(response.headers.get('content-type')).toBe(
        'text/markdown; charset=utf-8'
      );
      expect(response.headers.get('cache-control')).toBe(
        'no-store, max-age=0, must-revalidate'
      );
      expect(response.headers.get('cdn-cache-control')).toBe('no-store');
      expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
      expect(await response.text()).toContain('# Agent Discovery Disabled');
    });

    it('returns 404 when merchant is unpublished with redacted brand settings', async () => {
      getMerchantByIdentifier.mockResolvedValue({
        ...baseMerchant,
        is_published: false,
        storefront_brand_settings: null,
        pages: { contact: 'Contact details' },
      });

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/contact'),
        makeParams(['ogabassey', 'contact'])
      );

      expect(response.status).toBe(404);
      expect(response.headers.get('cache-control')).toBe(
        'no-store, max-age=0, must-revalidate'
      );
      expect(response.headers.get('cdn-cache-control')).toBe('no-store');
      expect(response.headers.get('vercel-cdn-cache-control')).toBe('no-store');
    });

    it('returns contact markdown when pages.contact is set', async () => {
      const merchant = {
        ...baseMerchant,
        pages: { contact: 'Contact details' },
      };
      getMerchantByIdentifier.mockResolvedValue(merchant);
      buildStorefrontContactMarkdown.mockReturnValue('# Contact\n');

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/contact'),
        makeParams(['ogabassey', 'contact'])
      );

      expect(response.status).toBe(200);
      expect(markdownResponse).toHaveBeenCalledWith('# Contact\n', {
        noStore: true,
      });
    });

    it('returns 404 when no contact info exists', async () => {
      const merchant = { ...baseMerchant };
      getMerchantByIdentifier.mockResolvedValue(merchant);

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/contact'),
        makeParams(['ogabassey', 'contact'])
      );

      expect(response.status).toBe(404);
      expect(buildStorefrontContactMarkdown).not.toHaveBeenCalled();
    });
  });

  /* ------ 2 segments: faq ------ */
  describe('faq page (2 segments)', () => {
    it('returns faq markdown when faq_items has entries', async () => {
      const merchant = {
        ...baseMerchant,
        faq_items: [{ question: 'Q?', answer: 'A.' }],
      };
      getMerchantByIdentifier.mockResolvedValue(merchant);
      buildStorefrontFaqMarkdown.mockReturnValue('# FAQ\n');

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/faq'),
        makeParams(['ogabassey', 'faq'])
      );

      expect(response.status).toBe(200);
      expect(buildStorefrontFaqMarkdown).toHaveBeenCalledWith(merchant, ORIGIN);
    });

    it('returns faq markdown when pages.faq has legacy content', async () => {
      const merchant = {
        ...baseMerchant,
        pages: { faq: 'Q: What?\nA: Something.' },
      };
      getMerchantByIdentifier.mockResolvedValue(merchant);
      buildStorefrontFaqMarkdown.mockReturnValue('# FAQ\n');

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/faq'),
        makeParams(['ogabassey', 'faq'])
      );

      expect(response.status).toBe(200);
    });

    it('returns fallback faq markdown when no faq content exists', async () => {
      const merchant = { ...baseMerchant };
      getMerchantByIdentifier.mockResolvedValue(merchant);
      buildStorefrontFaqMarkdown.mockReturnValue('# FAQ\n');

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/faq'),
        makeParams(['ogabassey', 'faq'])
      );

      expect(response.status).toBe(200);
      expect(buildStorefrontFaqMarkdown).toHaveBeenCalledWith(merchant, ORIGIN);
    });
  });

  /* ------ 2 segments: blog index ------ */
  describe('blog index (2 segments)', () => {
    it('returns blog index markdown when posts exist', async () => {
      const blogMerchant = { business_name: 'Ogabassey', slug: 'ogabassey' };
      getMerchantByIdentifier.mockResolvedValue({ ...baseMerchant });
      getCachedBlogListing.mockResolvedValue({
        merchant: blogMerchant,
        posts: [{ title: 'Guide', slug: 'guide', excerpt: 'Read this' }],
        categories: ['Guides'],
      });
      buildBlogIndexMarkdown.mockReturnValue('# Ogabassey Blog\n');

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/blog'),
        makeParams(['ogabassey', 'blog'])
      );

      expect(response.status).toBe(200);
      expect(getCachedBlogListing).toHaveBeenCalledWith('ogabassey');
      expect(buildBlogIndexMarkdown).toHaveBeenCalledWith(
        blogMerchant,
        ORIGIN,
        expect.any(Array),
        ['Guides']
      );
    });

    it('filters test posts and junk categories from blog index markdown', async () => {
      const blogMerchant = { business_name: 'Ogabassey', slug: 'ogabassey' };
      const publicPost = {
        title: 'Guide',
        slug: 'guide',
        excerpt: 'Read this',
      };
      getMerchantByIdentifier.mockResolvedValue({ ...baseMerchant });
      getCachedBlogListing.mockResolvedValue({
        merchant: blogMerchant,
        posts: [
          publicPost,
          {
            title: 'Test Post: Agent Integration Working',
            slug: 'test-post-agent-integration-working',
            excerpt: 'Internal test',
          },
        ],
        categories: ['Guides', 'gcrblw'],
      });
      buildBlogIndexMarkdown.mockReturnValue('# Ogabassey Blog\n');

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/blog'),
        makeParams(['ogabassey', 'blog'])
      );

      expect(response.status).toBe(200);
      expect(buildBlogIndexMarkdown).toHaveBeenCalledWith(
        blogMerchant,
        ORIGIN,
        [publicPost],
        ['Guides']
      );
    });

    it('returns 404 when no blog posts exist', async () => {
      getMerchantByIdentifier.mockResolvedValue({ ...baseMerchant });
      getCachedBlogListing.mockResolvedValue({
        merchant: { business_name: 'Ogabassey' },
        posts: [],
        categories: [],
      });

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/blog'),
        makeParams(['ogabassey', 'blog'])
      );

      expect(response.status).toBe(404);
    });

    it('returns 404 when blog listing returns null', async () => {
      getMerchantByIdentifier.mockResolvedValue({ ...baseMerchant });
      getCachedBlogListing.mockResolvedValue(null);

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/blog'),
        makeParams(['ogabassey', 'blog'])
      );

      expect(response.status).toBe(404);
    });
  });

  /* ------ 2 segments: category (default) ------ */
  describe('category page (2 segments)', () => {
    it('returns 503 (not 404) when the category catalogue is unavailable (PR4b review r5)', async () => {
      // An unbounded category read now fails CLOSED rather than publishing a
      // truncated catalogue. The route's blanket catch used to convert ANY
      // throw into a 404 — which would tell crawlers/LLM ingesters that a
      // perfectly valid category does not exist, deindexing it on a transient
      // database blip. It must surface a retryable 503 instead.
      getMerchantByIdentifier.mockResolvedValue({ ...baseMerchant });
      getCachedCategoryPageData.mockRejectedValue(
        new StorefrontReadUnavailableError({
          kind: 'database',
          operation: 'category_page_product_ids_complete',
          retryable: true,
        })
      );

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/phones'),
        makeParams(['ogabassey', 'phones'])
      );

      expect(response.status).toBe(503);
      expect(notFoundMarkdownResponse).not.toHaveBeenCalled();
      // And it must never publish a partial catalogue as markdown.
      expect(buildCategoryMarkdown).not.toHaveBeenCalled();
    });

    it('returns category markdown when products exist', async () => {
      const merchant = { ...baseMerchant };
      getMerchantByIdentifier.mockResolvedValue(merchant);
      getCachedCategoryPageData.mockResolvedValue({
        isCollection: false,
        fallbackName: 'Phones',
        fallbackDescription: 'Shop phones.',
        products: [
          { id: 'p1', name: 'iPhone 15', slug: 'iphone-15', price: 1000 },
        ],
      });
      buildCategoryMarkdown.mockReturnValue('# Phones\n');

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/phones'),
        makeParams(['ogabassey', 'phones'])
      );

      expect(response.status).toBe(200);
      expect(getCachedCategoryPageData).toHaveBeenCalledWith(
        'm1',
        'phones',
        'ogabassey'
      );
      expect(buildCategoryMarkdown).toHaveBeenCalledWith(
        merchant,
        ORIGIN,
        'phones',
        expect.objectContaining({ products: expect.any(Array) })
      );
    });

    it('returns 404 when category has no products', async () => {
      getMerchantByIdentifier.mockResolvedValue({ ...baseMerchant });
      getCachedCategoryPageData.mockResolvedValue({
        isCollection: false,
        fallbackName: 'Empty',
        products: [],
      });

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/empty-category'),
        makeParams(['ogabassey', 'empty-category'])
      );

      expect(response.status).toBe(404);
    });

    it('returns 404 when category data is null', async () => {
      getMerchantByIdentifier.mockResolvedValue({ ...baseMerchant });
      getCachedCategoryPageData.mockResolvedValue(null);

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/nonexistent'),
        makeParams(['ogabassey', 'nonexistent'])
      );

      expect(response.status).toBe(404);
    });
  });

  /* ------ 3 segments: blog post ------ */
  describe('blog post (3 segments)', () => {
    it('returns blog post markdown when post exists', async () => {
      const blogMerchant = { business_name: 'Ogabassey' };
      const post = {
        title: 'Guide',
        slug: 'guide',
        excerpt: 'Read this',
        author_name: 'Editor',
      };
      getMerchantByIdentifier.mockResolvedValue({ ...baseMerchant });
      getCachedBlogPost.mockResolvedValue({ merchant: blogMerchant, post });
      buildBlogPostMarkdown.mockReturnValue('# Guide\n');

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/blog/guide'),
        makeParams(['ogabassey', 'blog', 'guide'])
      );

      expect(response.status).toBe(200);
      expect(getCachedBlogPost).toHaveBeenCalledWith('ogabassey', 'guide');
      expect(buildBlogPostMarkdown).toHaveBeenCalledWith(
        blogMerchant,
        ORIGIN,
        post
      );
    });

    it('returns 404 when blog post does not exist', async () => {
      getMerchantByIdentifier.mockResolvedValue({ ...baseMerchant });
      getCachedBlogPost.mockResolvedValue(null);

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/blog/missing'),
        makeParams(['ogabassey', 'blog', 'missing'])
      );

      expect(response.status).toBe(404);
    });
  });

  /* ------ 3 segments: product ------ */
  describe('product page (3 segments)', () => {
    it('returns product markdown when product exists', async () => {
      const merchant = { ...baseMerchant };
      const product = {
        id: 'p1',
        name: 'iPhone 15',
        slug: 'iphone-15',
        description: 'Flagship smartphone',
        price: 1000,
        category: 'Phones',
        brand: 'Apple',
        stock: 3,
        images: ['https://img.test/iphone.jpg'],
      };
      getMerchantByIdentifier.mockResolvedValue(merchant);
      getCachedProductWithDetails.mockResolvedValue(product);
      buildProductMarkdown.mockReturnValue('# iPhone 15\n');

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/phones/iphone-15'),
        makeParams(['ogabassey', 'phones', 'iphone-15'])
      );

      expect(response.status).toBe(200);
      expect(getCachedProductWithDetails).toHaveBeenCalledWith(
        'm1',
        'iphone-15'
      );
      expect(buildProductMarkdown).toHaveBeenCalledWith(
        merchant,
        ORIGIN,
        product
      );
    });

    it('returns product markdown under the canonical /products/{slug} fallback route', async () => {
      const merchant = { ...baseMerchant };
      const product = {
        id: 'p1',
        name: 'iPhone 15',
        slug: 'iphone-15',
        category: 'Phones',
      };
      getMerchantByIdentifier.mockResolvedValue(merchant);
      getCachedProductWithDetails.mockResolvedValue(product);
      buildProductMarkdown.mockReturnValue('# iPhone 15\n');

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/products/iphone-15'),
        makeParams(['ogabassey', 'products', 'iphone-15'])
      );

      expect(response.status).toBe(200);
      expect(buildProductMarkdown).toHaveBeenCalledWith(
        merchant,
        ORIGIN,
        product
      );
    });

    it('returns no-store 404 when a product is requested under a wrong or arbitrary category segment', async () => {
      const merchant = { ...baseMerchant };
      const product = {
        id: 'p1',
        name: 'iPhone 15',
        slug: 'iphone-15',
        category: 'Phones',
        categories: { name: 'Phones', slug: 'phones' },
      };
      getMerchantByIdentifier.mockResolvedValue(merchant);
      getCachedProductWithDetails.mockResolvedValue(product);

      const { GET } = await import('./route');
      for (const wrongSection of ['laptops', 'anything']) {
        const response = await GET(
          makeRequest(`/api/llm/ogabassey/${wrongSection}/iphone-15`),
          makeParams(['ogabassey', wrongSection, 'iphone-15'])
        );

        expect(response.status).toBe(404);
        expect(response.headers.get('cache-control')).toContain('no-store');
      }
      expect(buildProductMarkdown).not.toHaveBeenCalled();
    });

    it('returns 404 when product does not exist', async () => {
      getMerchantByIdentifier.mockResolvedValue({ ...baseMerchant });
      getCachedProductWithDetails.mockResolvedValue(null);

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/phones/missing'),
        makeParams(['ogabassey', 'phones', 'missing'])
      );

      expect(response.status).toBe(404);
    });
  });

  /* ------ Slug safety gate ------ */
  describe('slug safety gate', () => {
    const overEncodedSegment = (() => {
      let value = 'x y';
      for (let index = 0; index < 10; index += 1) {
        value = encodeURIComponent(value);
      }
      return value;
    })();
    const overLongSegment = 'a'.repeat(4000);

    it('returns 404 for a repeatedly percent-encoded category segment without hitting the cached category lookup', async () => {
      getMerchantByIdentifier.mockResolvedValue({ ...baseMerchant });

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest(`/api/llm/ogabassey/${overEncodedSegment}`),
        makeParams(['ogabassey', overEncodedSegment])
      );

      expect(response.status).toBe(404);
      expect(getCachedCategoryPageData).not.toHaveBeenCalled();
    });

    it('returns 404 for an over-long category segment without hitting the cached category lookup', async () => {
      getMerchantByIdentifier.mockResolvedValue({ ...baseMerchant });

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest(`/api/llm/ogabassey/${overLongSegment}`),
        makeParams(['ogabassey', overLongSegment])
      );

      expect(response.status).toBe(404);
      expect(getCachedCategoryPageData).not.toHaveBeenCalled();
    });

    it('returns 404 for an over-long blog post segment without hitting the cached blog post lookup', async () => {
      getMerchantByIdentifier.mockResolvedValue({ ...baseMerchant });

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest(`/api/llm/ogabassey/blog/${overLongSegment}`),
        makeParams(['ogabassey', 'blog', overLongSegment])
      );

      expect(response.status).toBe(404);
      expect(getCachedBlogPost).not.toHaveBeenCalled();
    });

    it('returns 404 for a repeatedly percent-encoded product segment without hitting the cached product lookup', async () => {
      getMerchantByIdentifier.mockResolvedValue({ ...baseMerchant });

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest(`/api/llm/ogabassey/phones/${overEncodedSegment}`),
        makeParams(['ogabassey', 'phones', overEncodedSegment])
      );

      expect(response.status).toBe(404);
      expect(getCachedProductWithDetails).not.toHaveBeenCalled();
    });

    it('still serves a valid short category segment through the cached category lookup', async () => {
      getMerchantByIdentifier.mockResolvedValue({ ...baseMerchant });
      getCachedCategoryPageData.mockResolvedValue({
        isCollection: false,
        fallbackName: 'Phones',
        products: [
          { id: 'p1', name: 'iPhone 15', slug: 'iphone-15', price: 1000 },
        ],
      });
      buildCategoryMarkdown.mockReturnValue('# Phones\n');

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/phones'),
        makeParams(['ogabassey', 'phones'])
      );

      expect(response.status).toBe(200);
      expect(getCachedCategoryPageData).toHaveBeenCalledWith(
        'm1',
        'phones',
        'ogabassey'
      );
    });
  });

  /* ------ 4+ segments: too many ------ */
  describe('too many segments', () => {
    it('returns 404 for 4 or more segments', async () => {
      getMerchantByIdentifier.mockResolvedValue({ ...baseMerchant });

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/a/b/c'),
        makeParams(['ogabassey', 'a', 'b', 'c'])
      );

      expect(response.status).toBe(404);
    });
  });

  /* ------ Error handling ------ */
  describe('error handling', () => {
    it('returns retryable 503 when handleLlmRequest throws an unhandled backend error', async () => {
      getMerchantByIdentifier.mockRejectedValue(new Error('DB error'));

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey'),
        makeParams(['ogabassey'])
      );

      expect(response.status).toBe(503);
      expect(unavailableMarkdownResponse).toHaveBeenCalled();
    });

    it('returns retryable 503 when a cached-data dependency throws a generic error', async () => {
      getMerchantByIdentifier.mockResolvedValue({ ...baseMerchant });
      getCachedBlogListing.mockRejectedValueOnce(new Error('Redis timeout'));

      const { GET } = await import('./route');
      const response = await GET(
        makeRequest('/api/llm/ogabassey/blog'),
        makeParams(['ogabassey', 'blog'])
      );

      expect(response.status).toBe(503);
      expect(unavailableMarkdownResponse).toHaveBeenCalled();
    });
  });
});

/* ------------------------------------------------------------------ */
/*  toLlmApiPath unit tests                                            */
/*                                                                     */
/*  The function lives in proxy.ts (protected file), so we test it     */
/*  indirectly by reimplementing the same logic here and verifying      */
/*  expected transformations. This keeps the test suite self-contained  */
/*  while documenting the contract between proxy and the route handler. */
/* ------------------------------------------------------------------ */
describe('toLlmApiPath (contract tests)', () => {
  it('maps /index.html.md to home', () => {
    expect(toLlmApiPath('/index.html.md', 'ogabassey')).toBe(
      '/api/llm/ogabassey'
    );
  });

  it('maps /about.md to about page', () => {
    expect(toLlmApiPath('/about.md', 'ogabassey')).toBe(
      '/api/llm/ogabassey/about'
    );
  });

  it('maps /contact.md to contact page', () => {
    expect(toLlmApiPath('/contact.md', 'ogabassey')).toBe(
      '/api/llm/ogabassey/contact'
    );
  });

  it('maps /faq.md to faq page', () => {
    expect(toLlmApiPath('/faq.md', 'ogabassey')).toBe('/api/llm/ogabassey/faq');
  });

  it('maps /blog/my-post.md to blog post', () => {
    expect(toLlmApiPath('/blog/my-post.md', 'ogabassey')).toBe(
      '/api/llm/ogabassey/blog/my-post'
    );
  });

  it('maps /shoes/index.html.md to category', () => {
    expect(toLlmApiPath('/shoes/index.html.md', 'ogabassey')).toBe(
      '/api/llm/ogabassey/shoes'
    );
  });

  it('maps /shoes/nike-air.md to product', () => {
    expect(toLlmApiPath('/shoes/nike-air.md', 'ogabassey')).toBe(
      '/api/llm/ogabassey/shoes/nike-air'
    );
  });

  it('maps /blog/index.html.md to blog index', () => {
    expect(toLlmApiPath('/blog/index.html.md', 'ogabassey')).toBe(
      '/api/llm/ogabassey/blog'
    );
  });

  it('preserves nested path segments', () => {
    expect(toLlmApiPath('/electronics/laptops/macbook.md', 'store')).toBe(
      '/api/llm/store/electronics/laptops/macbook'
    );
  });

  it('lowercases known static first segments while preserving dynamic slug case', () => {
    expect(toLlmApiPath('/About.MD', 'ogabassey')).toBe(
      '/api/llm/ogabassey/about'
    );
    expect(toLlmApiPath('/Blog/My-Post.MD', 'ogabassey')).toBe(
      '/api/llm/ogabassey/blog/My-Post'
    );
    expect(toLlmApiPath('/Products/iPhone-16.md', 'ogabassey')).toBe(
      '/api/llm/ogabassey/products/iPhone-16'
    );
  });
});
