import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetCachedMerchant = vi.fn();
const mockGetCachedMerchantByDomain = vi.fn();
const mockLoadFilteredCategoryPageData = vi.fn();
const mockNotFound = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});

vi.mock('next/navigation', () => ({
  notFound: () => mockNotFound(),
}));

vi.mock('@/lib/cached-data', () => ({
  getCachedMerchant: (...args: unknown[]) => mockGetCachedMerchant(...args),
  getCachedMerchantByDomain: (...args: unknown[]) =>
    mockGetCachedMerchantByDomain(...args),
}));

vi.mock('./load-filtered-category-page-data', () => ({
  loadFilteredCategoryPageData: (...args: unknown[]) =>
    mockLoadFilteredCategoryPageData(...args),
}));

const { resolveCategoryPageMetadata } = await import(
  './resolve-category-page-metadata'
);

const ogabasseyMerchant = {
  id: 'merchant-ogabassey',
  business_name: 'Ogabassey',
  slug: 'ogabassey',
  custom_domain: 'ogabassey.com',
  country: 'NG',
  is_published: true,
  logo_url: 'https://cdn.ogabassey.com/logo.png',
};

const dynamicMerchant = {
  id: 'merchant-zorvexa',
  business_name: 'Zorvexa',
  slug: 'zorvexa',
  custom_domain: null,
  country: 'NG',
  is_published: true,
  logo_url: null,
};

const activeCategoryResult = {
  data: {
    isCollection: false,
    category: {
      id: 'cat-1',
      name: 'Smartphones',
      slug: 'smartphones',
      seo_description: null,
    },
    products: [
      {
        id: 'prod-1',
        name: 'iPhone 16 Pro Max',
        slug: 'iphone-16-pro-max',
        price: 1850000,
        images: ['https://cdn.ogabassey.com/iphone-16-pro-max.avif'],
        brand: 'Apple',
        stock: 5,
      },
    ],
    productSlots: [
      {
        id: 'prod-1',
        name: 'iPhone 16 Pro Max',
        slug: 'iphone-16-pro-max',
        price: 1850000,
        images: ['https://cdn.ogabassey.com/iphone-16-pro-max.avif'],
        brand: 'Apple',
        stock: 5,
      },
    ],
    productCount: 1,
    productsArePrePaginated: false,
    fallbackName: 'Smartphones',
    fallbackDescription: '',
    isInactiveCategory: false,
    productsQueryFailed: false,
    productIdsQueryFailed: false,
    categoryQueryFailed: false,
  },
  graphicsOptions: [],
  selectedGraphics: [],
};

describe('resolveCategoryPageMetadata', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLoadFilteredCategoryPageData.mockResolvedValue(activeCategoryResult);
  });

  it.each([
    'ogabassey',
    'ogabassey.com',
    ' OGABASSEY.COM ',
  ])('does not await searchParams for static OgaBassey tenant %s so <meta name="description"> prerenders into <head>', async (slug) => {
    mockGetCachedMerchant.mockResolvedValue(ogabasseyMerchant);
    mockGetCachedMerchantByDomain.mockResolvedValue(ogabasseyMerchant);

    // A never-resolving searchParams promise proves generateMetadata does not
    // postpone on request searchParams for static OgaBassey tenants.
    const pendingSearchParams = new Promise<
      Record<string, string | string[] | undefined>
    >(() => {});

    const metadata = await resolveCategoryPageMetadata({
      params: Promise.resolve({ slug, category: 'smartphones' }),
      searchParams: pendingSearchParams,
    });

    expect(metadata.description).toBeTruthy();
    expect(typeof metadata.description).toBe('string');
    expect((metadata.description as string).length).toBeGreaterThanOrEqual(110);
    expect((metadata.description as string).endsWith('...')).toBe(false);
    expect(metadata.twitter).toMatchObject({
      card: 'summary_large_image',
      description: metadata.description,
    });
    expect(metadata.alternates).toEqual({
      canonical: 'https://ogabassey.com/smartphones',
    });
    expect(metadata.robots).toMatchObject({
      index: true,
      follow: true,
    });
  });

  it('gives page 8 its own canonical and title when the category uses the paginated route', async () => {
    mockGetCachedMerchantByDomain.mockResolvedValue(ogabasseyMerchant);
    mockLoadFilteredCategoryPageData.mockResolvedValue({
      ...activeCategoryResult,
      data: {
        ...activeCategoryResult.data,
        productCount: 320,
        productsArePrePaginated: true,
      },
    });
    const metadata = await resolveCategoryPageMetadata({
      params: Promise.resolve({
        slug: 'ogabassey.com',
        category: 'accessories',
      }),
      searchParams: Promise.resolve({ page: '8' }),
      paginatedRoute: true,
    });
    expect(metadata.alternates?.canonical).toBe(
      'https://ogabassey.com/accessories?page=8'
    );
    expect(metadata.openGraph?.url).toBe(metadata.alternates?.canonical);
    expect(metadata.description).toContain('Page 8 of 16');
    expect(metadata.robots).toMatchObject({ index: true });
  });

  it.each([
    { page: '1' },
    { page: 'bad' },
    { page: ['2', '3'] },
    { page: '99' },
  ])('rejects invalid or out-of-range pagination on the paginated route ($page)', async ({
    page,
  }) => {
    mockGetCachedMerchantByDomain.mockResolvedValue(ogabasseyMerchant);
    await expect(
      resolveCategoryPageMetadata({
        params: Promise.resolve({
          slug: 'ogabassey.com',
          category: 'accessories',
        }),
        searchParams: Promise.resolve({ page }),
        paginatedRoute: true,
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('retains noindex on paginated category filters', async () => {
    mockGetCachedMerchantByDomain.mockResolvedValue(ogabasseyMerchant);
    mockLoadFilteredCategoryPageData.mockResolvedValue({
      ...activeCategoryResult,
      data: {
        ...activeCategoryResult.data,
        productCount: 320,
        productsArePrePaginated: true,
      },
    });
    const metadata = await resolveCategoryPageMetadata({
      params: Promise.resolve({
        slug: 'ogabassey.com',
        category: 'accessories',
      }),
      searchParams: Promise.resolve({ page: '2', sort: 'price-asc' }),
      paginatedRoute: true,
    });
    expect(metadata.robots).toMatchObject({ index: false, follow: true });
  });

  it('awaits searchParams for non-static tenants so filtered queries emit noindex', async () => {
    mockGetCachedMerchant.mockResolvedValue(dynamicMerchant);

    const metadata = await resolveCategoryPageMetadata({
      params: Promise.resolve({ slug: 'zorvexa', category: 'smartphones' }),
      searchParams: Promise.resolve({ brand: 'Apple', sort: 'price-asc' }),
    });

    expect(metadata.robots).toMatchObject({
      index: false,
      follow: true,
    });
  });

  it('calls notFound() for unsafe category slugs before merchant lookups', async () => {
    await expect(
      resolveCategoryPageMetadata({
        params: Promise.resolve({
          slug: 'ogabassey.com',
          category: 'a'.repeat(300),
        }),
        searchParams: Promise.resolve({}),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');

    expect(mockNotFound).toHaveBeenCalledOnce();
    expect(mockGetCachedMerchant).not.toHaveBeenCalled();
    expect(mockGetCachedMerchantByDomain).not.toHaveBeenCalled();
  });

  it('calls notFound() for unknown category slugs with no products', async () => {
    mockGetCachedMerchantByDomain.mockResolvedValue(ogabasseyMerchant);
    mockLoadFilteredCategoryPageData.mockResolvedValue({
      ...activeCategoryResult,
      data: {
        ...activeCategoryResult.data,
        category: null,
        products: [],
        productSlots: [],
        productCount: 0,
      },
    });

    await expect(
      resolveCategoryPageMetadata({
        params: Promise.resolve({
          slug: 'ogabassey.com',
          category: 'does-not-exist-category',
        }),
        searchParams: Promise.resolve({}),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');

    expect(mockNotFound).toHaveBeenCalledOnce();
  });

  it('calls notFound() for dynamic tenants with an invalid page parameter before merchant lookups', async () => {
    await expect(
      resolveCategoryPageMetadata({
        params: Promise.resolve({ slug: 'zorvexa', category: 'smartphones' }),
        searchParams: Promise.resolve({ page: 'invalid' }),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');

    expect(mockNotFound).toHaveBeenCalledOnce();
    expect(mockGetCachedMerchant).not.toHaveBeenCalled();
    expect(mockGetCachedMerchantByDomain).not.toHaveBeenCalled();
  });

  it('calls notFound() for dynamic tenants when requested page exceeds totalPages', async () => {
    mockGetCachedMerchant.mockResolvedValue(dynamicMerchant);

    await expect(
      resolveCategoryPageMetadata({
        params: Promise.resolve({ slug: 'zorvexa', category: 'smartphones' }),
        searchParams: Promise.resolve({ page: '3' }),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');

    expect(mockNotFound).toHaveBeenCalledOnce();
  });

  it('keeps static OgaBassey metadata prerenderable without awaiting invalid or out-of-range page params', async () => {
    mockGetCachedMerchantByDomain.mockResolvedValue(ogabasseyMerchant);

    const metadata = await resolveCategoryPageMetadata({
      params: Promise.resolve({
        slug: 'ogabassey.com',
        category: 'smartphones',
      }),
      searchParams: Promise.resolve({ page: '99' }),
    });

    expect(mockNotFound).not.toHaveBeenCalled();
    expect(metadata.alternates).toEqual({
      canonical: 'https://ogabassey.com/smartphones',
    });
  });
});
