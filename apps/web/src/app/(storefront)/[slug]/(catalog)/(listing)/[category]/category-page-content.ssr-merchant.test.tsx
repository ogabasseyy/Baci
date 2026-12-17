import { render, screen } from '@testing-library/react';
import type React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StorefrontMerchantProvider } from '@/hooks/merchant/storefront-merchant-provider';
import { useMerchantSafe } from '@/hooks/use-merchant-client';

const { mockGetMerchantByIdentifier, mockGetCachedCategoryPageData } =
  vi.hoisted(() => ({
    mockGetMerchantByIdentifier: vi.fn(),
    mockGetCachedCategoryPageData: vi.fn(),
  }));

vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers()),
}));

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

vi.mock('@/components/storefront/ogabassey/pages/category-page', () => ({
  CategoryPage: ({
    products,
  }: {
    products?: Array<{ id: string; slug?: string }>;
  }) => {
    const merchantContext = useMerchantSafe();
    const basePath = merchantContext?.basePath || '';
    const firstSlug = products?.[0]?.slug ?? 'phone';
    return (
      <div data-testid="category-ssr-context">
        <span>
          {merchantContext?.merchant?.slug ?? 'none'}:
          {merchantContext?.routingMode ?? 'none'}:{basePath}
        </span>
        <a href={`${basePath}/phones/${firstSlug}`}>First phone</a>
      </div>
    );
  },
}));

vi.mock(
  '@/components/storefront/ogabassey/providers/v2-comparison-scope',
  () => ({
    V2ComparisonScope: ({ children }: { children: React.ReactNode }) => (
      <div>{children}</div>
    ),
  })
);

vi.mock('./category-page-deferred-compare-links', () => ({
  CategoryPageDeferredCompareLinks: () => null,
}));

vi.mock('@/components/storefront/ogabassey/seo/category-hub-sections', () => ({
  CategoryHubSections: () => null,
}));

vi.mock('@/lib/cached-data', () => ({
  getCachedCategoryPageData: (...args: unknown[]) =>
    mockGetCachedCategoryPageData(...args),
  getCachedCategoryPageGraphicsOptionsStrict: vi.fn().mockResolvedValue([]),
  getMerchantByIdentifier: (...args: unknown[]) =>
    mockGetMerchantByIdentifier(...args),
}));

vi.mock('@/lib/storefront-content/get-published-cluster-posts', () => ({
  getPublishedClusterPosts: vi.fn().mockResolvedValue([]),
}));

vi.mock('@/lib/storefront-category/get-cached-brand-authority-entries', () => ({
  getCachedBrandAuthorityEntries: vi.fn().mockResolvedValue([]),
}));

vi.mock(
  '@/lib/storefront-product/get-cached-product-semantic-inventory',
  () => ({
    getCachedProductSemanticInventory: vi.fn().mockResolvedValue([]),
  })
);

vi.mock(
  '@/lib/storefront-compare/load-compare-category-inventory-safely',
  () => ({
    loadCompareCategoryInventorySafely: vi.fn().mockResolvedValue(null),
  })
);

const { CategoryPageContent } = await import('./category-page-content');

describe('CategoryPageContent SSR merchant routing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMerchantByIdentifier.mockResolvedValue({
      id: 'merchant-1',
      business_name: 'OgaBassey',
      slug: 'ogabassey',
      country: 'NG',
      payout_currency: 'NGN',
      custom_domain: 'ogabassey.com',
      is_published: true,
    });
    mockGetCachedCategoryPageData.mockResolvedValue({
      isCollection: false,
      isInactiveCategory: false,
      category: { id: 'cat-1', name: 'Phones', slug: 'phones', parent: null },
      fallbackName: 'Phones',
      fallbackDescription: 'Phones',
      products: [
        {
          id: 'prod-1',
          name: 'iPhone 15',
          slug: 'iphone-15',
          price: 1000000,
          image: 'https://cdn.example.com/iphone-15.jpg',
        },
      ],
    });
  });

  it('seeds path-based and domain-based basePath over an unhydrated root merchant shell', async () => {
    const pathTree = await CategoryPageContent({
      params: Promise.resolve({ slug: 'ogabassey', category: 'phones' }),
      searchParams: Promise.resolve({ page: '1' }),
    });
    const { unmount } = render(
      <StorefrontMerchantProvider loading shellSnapshot={null} slug="">
        {pathTree as React.ReactElement}
      </StorefrontMerchantProvider>
    );

    expect(screen.getByTestId('category-ssr-context')).toHaveTextContent(
      'ogabassey:path:/ogabassey'
    );
    expect(screen.getByRole('link', { name: 'First phone' })).toHaveAttribute(
      'href',
      '/ogabassey/phones/iphone-15'
    );
    unmount();

    const domainTree = await CategoryPageContent({
      params: Promise.resolve({ slug: 'ogabassey.com', category: 'phones' }),
      searchParams: Promise.resolve({ page: '1' }),
    });
    render(
      <StorefrontMerchantProvider loading shellSnapshot={null} slug="">
        {domainTree as React.ReactElement}
      </StorefrontMerchantProvider>
    );

    expect(screen.getByTestId('category-ssr-context')).toHaveTextContent(
      'ogabassey:domain:'
    );
    expect(screen.getByRole('link', { name: 'First phone' })).toHaveAttribute(
      'href',
      '/phones/iphone-15'
    );
  });
});
