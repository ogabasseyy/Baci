import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetCachedCategories = vi.fn();
const mockGetCachedStorefrontProductIndex = vi.fn();
const mockGetRequestScopedMerchant = vi.fn();

vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers()),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
vi.mock('@/lib/cached-data', () => ({
  getCachedCategories: (...args: unknown[]) => mockGetCachedCategories(...args),
  getStorefrontCategories: async (...args: unknown[]) => ({
    categories: await mockGetCachedCategories(...args),
    queryFailed: false,
  }),
  getRequestScopedMerchant: (...args: unknown[]) =>
    mockGetRequestScopedMerchant(...args),
}));
vi.mock('@/lib/cached-storefront-product-index', () => ({
  getCachedStorefrontProductIndex: (...args: unknown[]) =>
    mockGetCachedStorefrontProductIndex(...args),
}));
vi.mock('@/lib/validation', () => ({
  isDomainIdentifier: (value: string) => value.includes('.'),
  isValidMerchantIdentifier: () => true,
}));
vi.mock(
  '@/components/storefront/experience/experience-server-boundary',
  () => ({
    ExperienceServerBoundary: ({ fallback }: { fallback: unknown }) => fallback,
  })
);

const { ProductsPageContent } = await import('./products-page-content');

describe('ProductsPageContent unpublished store guard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('short-circuits unpublished stores before querying or streaming catalog data', async () => {
    mockGetRequestScopedMerchant.mockResolvedValue({
      id: 'merchant-1',
      business_name: 'Demo Store',
      slug: 'demo-store',
      country: 'NG',
      payout_currency: 'NGN',
      site_description: 'Browse products',
      is_published: false,
    });

    const result = await ProductsPageContent({
      params: Promise.resolve({ slug: 'demo-store' }),
      searchParams: Promise.resolve({ page: '1' }),
    });

    expect(result).toBeNull();
    expect(mockGetCachedCategories).not.toHaveBeenCalled();
    expect(mockGetCachedStorefrontProductIndex).not.toHaveBeenCalled();
  });
});
