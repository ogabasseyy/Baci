import type React from 'react';
import { vi } from 'vitest';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';

const {
  mockGenerateBreadcrumbSchema,
  mockGenerateCollectionPageSchema,
  mockGetCachedCategories,
  mockGetCachedProductCanonicalPaths,
  mockGetCachedProductSemanticInventory,
  mockGetCachedStorefrontProductIndex,
  mockGetRequestScopedMerchant,
  mockHeaders,
  mockProductsPageDeferredLinkModules,
} = vi.hoisted(() => ({
  mockGenerateBreadcrumbSchema: vi.fn(() => ({})),
  mockGenerateCollectionPageSchema: vi.fn(() => ({})),
  mockGetCachedCategories: vi.fn(),
  mockGetCachedProductCanonicalPaths: vi.fn(),
  mockGetCachedProductSemanticInventory: vi.fn(),
  mockGetCachedStorefrontProductIndex: vi.fn(),
  mockGetRequestScopedMerchant: vi.fn(),
  mockHeaders: vi.fn(),
  mockProductsPageDeferredLinkModules: vi.fn(),
}));

export {
  mockGenerateBreadcrumbSchema,
  mockGenerateCollectionPageSchema,
  mockGetCachedCategories,
  mockGetCachedProductCanonicalPaths,
  mockGetCachedProductSemanticInventory,
  mockGetCachedStorefrontProductIndex,
  mockGetRequestScopedMerchant,
  mockHeaders,
  mockProductsPageDeferredLinkModules,
};

vi.mock('next/headers', () => ({ headers: () => mockHeaders() }));
vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    prefetch: _prefetch,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & {
    href: string;
    prefetch?: boolean;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
vi.mock(
  '@/components/storefront/ogabassey/components/StorefrontPagination',
  () => ({ StorefrontPagination: () => null })
);
vi.mock('@/lib/cached-data', () => ({
  getCachedCategories: (...args: unknown[]) => mockGetCachedCategories(...args),
  getStorefrontCategories: async (...args: unknown[]) => ({
    categories: await mockGetCachedCategories(...args),
    queryFailed: false,
  }),
  getRequestScopedMerchant: (...args: unknown[]) =>
    mockGetRequestScopedMerchant(...args),
}));
vi.mock('@/lib/cached-product-canonical-paths', () => ({
  getCachedProductCanonicalPaths: (...args: unknown[]) =>
    mockGetCachedProductCanonicalPaths(...args),
}));
vi.mock('@/lib/cached-storefront-product-index', () => ({
  getCachedStorefrontProductIndex: (...args: unknown[]) =>
    mockGetCachedStorefrontProductIndex(...args),
}));
vi.mock(
  '@/lib/storefront-product/get-cached-product-semantic-inventory',
  () => ({
    getCachedProductSemanticInventory: (...args: unknown[]) =>
      mockGetCachedProductSemanticInventory(...args),
  })
);
vi.mock('@/lib/routes', () => ({ asRoute: (path: string) => path }));
vi.mock('@/components/seo/json-ld', () => ({ JsonLd: () => null }));
vi.mock('@/lib/seo-utils', () => ({
  generateSlug: (value: string) =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, ''),
  generateBreadcrumbSchema: mockGenerateBreadcrumbSchema,
  generateCollectionPageSchema: mockGenerateCollectionPageSchema,
}));
vi.mock('@/lib/store-url', () => ({
  buildStoreUrl: () => 'https://ogabassey.com',
}));
vi.mock('@/lib/validation', () => ({
  isDomainIdentifier: (value: string) => value.includes('.'),
  isValidMerchantIdentifier: () => true,
}));
vi.mock('./product-index-card', () => ({ ProductIndexCard: () => null }));
vi.mock('./products-page-deferred-link-modules', () => ({
  ProductsPageDeferredLinkModules: (props: {
    baseUrl: string;
    categories: Array<{ canonicalSlug: string; id: string; name: string }>;
    merchantId: string;
    pathPrefix: string;
    productTotalPages: number;
  }) => {
    mockProductsPageDeferredLinkModules(props);
    return (
      <section aria-label="Deferred maintained products links">
        {props.pathPrefix}
      </section>
    );
  },
}));

export const { ProductsPageContent } = await import('./products-page-content');

export const OGABASSEY_TEST_MERCHANT = {
  id: OGABASSEY_MERCHANT_ID,
  business_name: 'Ogabassey',
  custom_domain: 'ogabassey.com',
  slug: 'ogabassey',
  country: 'NG',
  payout_currency: 'NGN',
  site_description: 'Browse products',
};

export function resetInternalLinksMocks() {
  vi.clearAllMocks();
  mockHeaders.mockResolvedValue(new Headers());
  mockGetCachedCategories.mockResolvedValue([
    {
      id: 'cat-1',
      name: 'Smartphones',
      slug: 'smartphones',
      is_active: true,
      product_count: 120,
    },
    {
      id: 'cat-2',
      name: 'Laptops',
      slug: 'laptops',
      is_active: true,
      product_count: 40,
    },
  ]);
  mockGetCachedProductCanonicalPaths.mockResolvedValue({});
  mockGetCachedProductSemanticInventory.mockImplementation(
    (_merchantId: string, categorySlug: string) =>
      categorySlug === 'smartphones'
        ? Promise.resolve([
            {
              slug: 'xiaomi-13t',
              name: 'Xiaomi 13T',
              brand: 'Xiaomi',
              price: 450_000,
              category_slug: 'smartphones',
              product_key_specs: {
                chipset: 'Dimensity 8200 Ultra',
                ram_gb: 8,
                storage_gb: 256,
              },
            },
          ])
        : Promise.resolve([])
  );
  mockGetCachedStorefrontProductIndex.mockResolvedValue({
    hasError: false,
    products: [],
    totalCount: 0,
    totalPages: 6,
  });
}
