import { beforeEach, describe, expect, it, vi } from 'vitest';

const getMerchantByIdentifier = vi.fn();
const getCachedBlogPost = vi.fn();
const getCachedCategoryPageData = vi.fn();
const getCachedProductWithDetails = vi.fn();
const buildBlogPostMarkdown = vi.fn();
const buildCategoryMarkdown = vi.fn();
const buildProductMarkdown = vi.fn();
const buildStorefrontFaqMarkdown = vi.fn();
const buildStorefrontHomeMarkdown = vi.fn();
const buildProductCanonicalUrl = vi.fn();
const markdownResponse = vi.fn();
const notFoundMarkdownResponse = vi.fn();
const unavailableMarkdownResponse = vi.fn();

vi.mock('@/lib/cached-data', () => ({
  getMerchantByIdentifier,
  getCachedBlogListing: vi.fn(),
  getCachedBlogPost,
  getCachedCategoryPageData,
  getCachedProductWithDetails,
}));

vi.mock('@/lib/slug-alias-cache', () => ({
  getCurrentSlugForAlias: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/lib/storefront-product-canonical-url', () => ({
  buildProductCanonicalUrl,
}));

vi.mock('@/lib/llms-markdown', () => ({
  buildBlogIndexMarkdown: vi.fn(),
  buildBlogPostMarkdown,
  buildCategoryMarkdown,
  buildProductMarkdown,
  buildStorefrontAboutMarkdown: vi.fn(),
  buildStorefrontContactMarkdown: vi.fn(),
  buildStorefrontFaqMarkdown,
  buildStorefrontHomeMarkdown,
  markdownResponse,
  notFoundMarkdownResponse,
  unavailableMarkdownResponse,
}));

const HOST = 'ogabassey.com';
const ORIGIN = `https://${HOST}`;
const baseMerchant = {
  id: 'm1',
  business_name: 'Ogabassey',
  slug: 'ogabassey',
  custom_domain: HOST,
  is_published: true,
  payout_currency: 'NGN',
};

function makeRequest(
  path: string,
  mirrorMarker?: string,
  host = HOST
): Request {
  return new Request(`https://${host}${path}`, {
    headers: {
      host,
      ...(mirrorMarker ? { 'x-baci-markdown-mirror': mirrorMarker } : {}),
    },
  });
}

function makeParams(segments: string[]) {
  return { params: Promise.resolve({ segments }) };
}

describe('GET /api/llm/[...segments] mirror indexing', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    getMerchantByIdentifier.mockResolvedValue({ ...baseMerchant });
    markdownResponse.mockImplementation(
      (body: string) => new Response(body, { status: 200 })
    );
    notFoundMarkdownResponse.mockImplementation(
      (body: string) => new Response(body, { status: 404 })
    );
    unavailableMarkdownResponse.mockImplementation(
      (body: string) => new Response(body, { status: 503 })
    );
  });

  it('passes the HTML canonical URL for an explicit home mirror', async () => {
    buildStorefrontHomeMarkdown.mockReturnValue('# Ogabassey\n');

    const { GET } = await import('./route');
    await GET(
      makeRequest('/api/llm/ogabassey', 'explicit'),
      makeParams(['ogabassey'])
    );

    expect(markdownResponse).toHaveBeenCalledWith('# Ogabassey\n', {
      noStore: true,
      mirrorCanonicalUrl: ORIGIN,
    });
  });

  it('passes the product canonical URL for an explicit product mirror', async () => {
    const product = { id: 'p1', name: 'iPhone 15', slug: 'iphone-15' };
    getCachedProductWithDetails.mockResolvedValue(product);
    buildProductMarkdown.mockReturnValue('# iPhone 15\n');
    buildProductCanonicalUrl.mockReturnValue(`${ORIGIN}/phones/iphone-15`);

    const { GET } = await import('./route');
    await GET(
      makeRequest('/api/llm/ogabassey/products/iphone-15', 'explicit'),
      makeParams(['ogabassey', 'products', 'iphone-15'])
    );

    expect(buildProductCanonicalUrl).toHaveBeenCalledWith(
      ORIGIN,
      product,
      'ogabassey'
    );
    expect(markdownResponse).toHaveBeenCalledWith('# iPhone 15\n', {
      noStore: true,
      mirrorCanonicalUrl: `${ORIGIN}/phones/iphone-15`,
    });
  });

  it('resolves platform-host explicit mirrors against the merchant custom domain canonical host', async () => {
    const product = { id: 'p1', name: 'iPhone 15', slug: 'iphone-15' };
    getCachedProductWithDetails.mockResolvedValue(product);
    buildProductMarkdown.mockReturnValue('# iPhone 15\n');
    buildProductCanonicalUrl.mockReturnValue(`${ORIGIN}/phones/iphone-15`);

    const { GET } = await import('./route');
    await GET(
      makeRequest(
        '/api/llm/ogabassey/products/iphone-15',
        'explicit',
        'usebaci.com'
      ),
      makeParams(['ogabassey', 'products', 'iphone-15'])
    );

    expect(buildProductMarkdown).toHaveBeenCalledWith(
      baseMerchant,
      'https://usebaci.com/ogabassey',
      product
    );
    expect(buildProductCanonicalUrl).toHaveBeenCalledWith(
      ORIGIN,
      product,
      'ogabassey'
    );
    expect(markdownResponse).toHaveBeenCalledWith('# iPhone 15\n', {
      noStore: true,
      mirrorCanonicalUrl: `${ORIGIN}/phones/iphone-15`,
    });
  });

  it('resolves platform-host explicit mirrors against the merchant subdomain when no custom domain is configured', async () => {
    const subdomainMerchant = {
      ...baseMerchant,
      slug: 'gadgets-ng',
      custom_domain: null,
    };
    getMerchantByIdentifier.mockResolvedValue(subdomainMerchant);
    buildStorefrontHomeMarkdown.mockReturnValue('# Gadgets NG\n');

    const { GET } = await import('./route');
    await GET(
      makeRequest('/api/llm/gadgets-ng', 'explicit', 'usebaci.com'),
      makeParams(['gadgets-ng'])
    );

    expect(buildStorefrontHomeMarkdown).toHaveBeenCalledWith(
      subdomainMerchant,
      'https://usebaci.com/gadgets-ng'
    );
    expect(markdownResponse).toHaveBeenCalledWith('# Gadgets NG\n', {
      noStore: true,
      mirrorCanonicalUrl: 'https://gadgets-ng.usebaci.com',
    });
  });

  it('passes the category and blog post canonical URLs for explicit mirrors', async () => {
    getCachedCategoryPageData.mockResolvedValue({
      isCollection: false,
      products: [{ id: 'p1' }],
    });
    buildCategoryMarkdown.mockReturnValue('# Phones\n');
    getCachedBlogPost.mockResolvedValue({
      merchant: baseMerchant,
      post: { slug: 'best-phones' },
    });
    buildBlogPostMarkdown.mockReturnValue('# Best phones\n');

    const { GET } = await import('./route');
    await GET(
      makeRequest('/api/llm/ogabassey/phones', 'explicit'),
      makeParams(['ogabassey', 'phones'])
    );
    await GET(
      makeRequest('/api/llm/ogabassey/blog/best-phones', 'explicit'),
      makeParams(['ogabassey', 'blog', 'best-phones'])
    );

    expect(markdownResponse).toHaveBeenCalledWith('# Phones\n', {
      noStore: true,
      mirrorCanonicalUrl: `${ORIGIN}/phones`,
    });
    expect(markdownResponse).toHaveBeenCalledWith('# Best phones\n', {
      noStore: true,
      mirrorCanonicalUrl: `${ORIGIN}/blog/best-phones`,
    });
  });

  it.each([
    ['negotiated markdown without a marker', undefined],
    ['an unknown marker value', '1'],
  ])('never noindexes %s on the canonical URL', async (_label, marker) => {
    buildStorefrontFaqMarkdown.mockReturnValue('# FAQ\n');

    const { GET } = await import('./route');
    await GET(
      makeRequest('/api/llm/ogabassey/faq', marker),
      makeParams(['ogabassey', 'faq'])
    );

    expect(markdownResponse).toHaveBeenCalledTimes(1);
    expect(markdownResponse.mock.calls[0]?.[1]).toEqual({
      noStore: true,
      mirrorCanonicalUrl: undefined,
    });
  });
});
