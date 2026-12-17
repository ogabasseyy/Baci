import { beforeEach, describe, expect, it, vi } from 'vitest';
import { brandAuthorityPageLoader } from './load-brand-authority-page';

const mockGetMerchant = vi.fn();
const mockGetCategory = vi.fn();
const mockGetCachedBrandAuthorityProducts = vi.fn();
const mockLoadPublishedClusterPostsSafely = vi.fn();
let mockHeaders = new Headers();

const mockHeadersFn = vi.fn(() => Promise.resolve(mockHeaders));

vi.mock('next/headers', () => ({
  headers: () => mockHeadersFn(),
}));

vi.mock('./get-cached-brand-authority-products', () => ({
  getCachedBrandAuthorityProducts: (...args: unknown[]) =>
    mockGetCachedBrandAuthorityProducts(...args),
}));

vi.mock('@/lib/storefront-category/brand-authority-public-data', () => ({
  brandAuthorityPublicData: {
    getMerchant: (...args: unknown[]) => mockGetMerchant(...args),
    getCategory: (...args: unknown[]) => mockGetCategory(...args),
  },
}));

vi.mock('@/lib/normalize-product', async () => ({
  isRawDbProductRecord: (await import('@/lib/raw-db-product'))
    .isRawDbProductRecord,
  normalizeProduct: (product: unknown) => product,
}));

vi.mock('@/lib/store-url', () => ({
  buildStoreUrl: () => 'https://ogabassey.com',
}));

vi.mock('@/lib/storefront-content/load-published-cluster-posts-safely', () => ({
  loadPublishedClusterPostsSafely: (...args: unknown[]) =>
    mockLoadPublishedClusterPostsSafely(...args),
}));

function makeProduct(index: number, brand = 'Samsung') {
  return {
    id: `product-${index}`,
    name: `${brand} Phone ${index}`,
    slug: `${brand.toLowerCase()}-phone-${index}`,
    category: 'Smartphones',
    category_slug: 'smartphones',
    brand,
    price: 100_000 + index,
    condition: 'new',
    stock: 2,
    manage_stock: true,
    availability: 'InStock' as const,
    has_condition_offers: false,
    product_key_specs: null,
    image: 'https://cdn.example.com/phone.jpg',
    description: 'Phone description',
  };
}

describe('loadBrandAuthorityPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockHeaders = new Headers();
    mockGetMerchant.mockResolvedValue({
      id: 'merchant-1',
      slug: 'ogabassey',
      business_name: 'Ogabassey',
      country: 'NG',
      payout_currency: 'NGN',
    });
    mockGetCategory.mockResolvedValue({
      id: 'category-1',
      name: 'Smartphones',
    });
    mockGetCachedBrandAuthorityProducts.mockResolvedValue(
      Array.from({ length: 6 }, (_, index) => makeProduct(index))
    );
    mockLoadPublishedClusterPostsSafely.mockResolvedValue([]);
  });

  it('builds a canonical indexable hub from matching active inventory', async () => {
    const page = await brandAuthorityPageLoader.load(
      {
        merchantSlug: 'ogabassey',
        categorySlug: 'smartphones',
        brandSlug: 'samsung',
      },
      { includeRequestPathPrefix: false }
    );

    expect(page).toMatchObject({
      canonicalUrl: 'https://ogabassey.com/smartphones/brands/samsung',
      heading: 'Samsung Phones and Prices in Nigeria',
      categoryName: 'Smartphones',
      pathPrefix: '',
    });
    expect(page?.products).toHaveLength(6);
    expect(page?.breadcrumbItems).toHaveLength(3);
    expect(mockGetCategory).toHaveBeenCalledWith('merchant-1', 'smartphones');
    expect(mockLoadPublishedClusterPostsSafely).toHaveBeenCalledWith(
      'merchant-1',
      expect.objectContaining({
        pageKind: 'category',
        categorySlug: 'smartphones',
        brands: ['Samsung', 'samsung'],
        productSlugs: Array.from(
          { length: 6 },
          (_, index) => `samsung-phone-${index}`
        ),
      })
    );
  });

  it('passes grouped authority aliases to commercial guide matching', async () => {
    mockGetCachedBrandAuthorityProducts.mockResolvedValue(
      Array.from({ length: 6 }, (_, index) => makeProduct(index, 'Redmi'))
    );

    await brandAuthorityPageLoader.load(
      {
        merchantSlug: 'ogabassey',
        categorySlug: 'smartphones',
        brandSlug: 'xiaomi',
      },
      { includeRequestPathPrefix: false }
    );

    expect(mockLoadPublishedClusterPostsSafely).toHaveBeenCalledWith(
      'merchant-1',
      expect.objectContaining({
        brands: ['Xiaomi and Redmi', 'xiaomi', 'Redmi'],
        productNames: Array.from(
          { length: 6 },
          (_, index) => `Redmi Phone ${index}`
        ),
      })
    );
  });

  it('links the Infinix HOT family when two current models are available', async () => {
    mockGetCachedBrandAuthorityProducts.mockResolvedValue([
      { ...makeProduct(1, 'Infinix'), name: 'Infinix Hot 70' },
      { ...makeProduct(2, 'Infinix'), name: 'Infinix Hot 70 Pro' },
      { ...makeProduct(3, 'Infinix'), name: 'Infinix Note 60' },
      { ...makeProduct(4, 'Infinix'), name: 'Infinix Note 60 Pro' },
      { ...makeProduct(5, 'Infinix'), name: 'Infinix Smart 20' },
    ]);

    const page = await brandAuthorityPageLoader.load({
      merchantSlug: 'ogabassey',
      categorySlug: 'smartphones',
      brandSlug: 'infinix',
    });

    expect(page?.familyLinks).toContainEqual({
      href: 'https://ogabassey.com/smartphones/brands/infinix/families/hot',
      label: 'Infinix HOT phones',
      productCount: 2,
    });
  });

  it('rejects uncurated and thin brand pages', async () => {
    await expect(
      brandAuthorityPageLoader.load({
        merchantSlug: 'ogabassey',
        categorySlug: 'smartphones',
        brandSlug: 'unknown',
      })
    ).resolves.toBeNull();

    mockGetCachedBrandAuthorityProducts.mockResolvedValueOnce(
      Array.from({ length: 4 }, (_, index) => makeProduct(index))
    );

    await expect(
      brandAuthorityPageLoader.load({
        merchantSlug: 'ogabassey',
        categorySlug: 'smartphones',
        brandSlug: 'samsung',
      })
    ).resolves.toBeNull();
  });

  it('counts only in-stock products toward indexability and published copy', async () => {
    mockGetCachedBrandAuthorityProducts.mockResolvedValue([
      ...Array.from({ length: 5 }, (_, index) => makeProduct(index)),
      { ...makeProduct(6), availability: 'OutOfStock' as const, stock: 0 },
    ]);

    const page = await brandAuthorityPageLoader.load({
      merchantSlug: 'ogabassey',
      categorySlug: 'smartphones',
      brandSlug: 'samsung',
    });

    expect(page?.products).toHaveLength(5);
    expect(page?.intro).toContain('a selection of 5 Samsung phones');
    expect(page?.metaDescription).toContain('a selection of 5 Samsung phones');
  });

  it('propagates database failure when brand-scoped product read fails', async () => {
    mockGetCachedBrandAuthorityProducts.mockRejectedValueOnce(
      new Error('database timeout')
    );

    await expect(
      brandAuthorityPageLoader.load({
        merchantSlug: 'ogabassey',
        categorySlug: 'smartphones',
        brandSlug: 'samsung',
      })
    ).rejects.toThrow('database timeout');
  });

  it('includes model families appearing after index 48 in familyLinks while capping page.products at 48', async () => {
    const genericProducts = Array.from({ length: 48 }, (_, index) => ({
      ...makeProduct(index, 'Samsung'),
      name: `Samsung Generic Phone ${index}`,
    }));
    const galaxySProducts = [
      { ...makeProduct(48, 'Samsung'), name: 'Galaxy S24' },
      { ...makeProduct(49, 'Samsung'), name: 'Galaxy S25' },
      { ...makeProduct(50, 'Samsung'), name: 'Galaxy S26' },
    ];
    mockGetCachedBrandAuthorityProducts.mockResolvedValueOnce([
      ...genericProducts,
      ...galaxySProducts,
    ]);

    const page = await brandAuthorityPageLoader.load({
      merchantSlug: 'ogabassey',
      categorySlug: 'smartphones',
      brandSlug: 'samsung',
    });

    expect(page?.products).toHaveLength(48);
    expect(page?.familyLinks).toContainEqual({
      href: 'https://ogabassey.com/smartphones/brands/samsung/families/galaxy-s',
      label: 'Samsung Galaxy S phones',
      productCount: 3,
    });
  });

  it('excludes news-classified posts from guide links while keeping unclassified guides', async () => {
    const guidePost = {
      slug: 'best-samsung-phones-in-nigeria',
      title: 'Best Samsung Phones in Nigeria',
      excerpt: 'Our top Samsung picks for every budget.',
      category: 'Smartphones',
      tags: ['samsung'],
      keywords: ['samsung phones'],
      featured_image_url: null,
      published_at: '2026-04-10T09:00:00.000Z',
      reading_time_minutes: 5,
    };
    mockLoadPublishedClusterPostsSafely.mockResolvedValue([guidePost]);
    const guidePage = await brandAuthorityPageLoader.load(
      {
        merchantSlug: 'ogabassey',
        categorySlug: 'smartphones',
        brandSlug: 'samsung',
      },
      { includeRequestPathPrefix: false }
    );
    expect(guidePage?.guideLinks.length).toBeGreaterThan(0);

    // The RPC only projects classifications with stale_at IS NULL, so a
    // current news classification arrives on the post and must drop it.
    mockLoadPublishedClusterPostsSafely.mockResolvedValue([
      {
        ...guidePost,
        merchant_intent: 'news',
        merchant_intent_source: 'reviewed',
      },
    ]);
    const newsPage = await brandAuthorityPageLoader.load(
      {
        merchantSlug: 'ogabassey',
        categorySlug: 'smartphones',
        brandSlug: 'samsung',
      },
      { includeRequestPathPrefix: false }
    );
    expect(newsPage?.guideLinks).toEqual([]);
  });

  it('skips reading headers() when resolving pathPrefix for a custom domain', async () => {
    const prefix = await brandAuthorityPageLoader.getStorefrontPathPrefix(
      'ogabassey.com',
      'ogabassey'
    );

    expect(prefix).toBe('');
    expect(mockHeadersFn).not.toHaveBeenCalled();
  });
});
