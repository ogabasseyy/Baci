import type { ReactNode } from 'react';
import { vi } from 'vitest';
import { OGABASSEY_TEMPLATE_ID } from '@/config/templates';
import {
  baseMerchant,
  categorizedDetailedProduct,
  toLegacyCachedProduct,
} from './page.ppr-shell.test-fixtures';

vi.mock('server-only', () => ({}));

const { mockReactCacheResetters, mockResetReactCacheStores } = vi.hoisted(
  () => {
    const resetters: Array<() => void> = [];
    return {
      mockReactCacheResetters: resetters,
      mockResetReactCacheStores: () => {
        for (const reset of resetters) {
          reset();
        }
      },
    };
  }
);

vi.mock('react', async (importActual) => {
  const actual = await importActual<typeof import('react')>();
  return {
    ...actual,
    cache: <Args extends unknown[], Result>(fn: (...args: Args) => Result) => {
      let store = new Map<string, Result>();
      mockReactCacheResetters.push(() => {
        store = new Map<string, Result>();
      });
      return (...args: Args) => {
        const key = JSON.stringify(args);
        if (!store.has(key)) {
          store.set(key, fn(...args));
        }
        return store.get(key) as Result;
      };
    },
  };
});

const {
  mockGetCachedCategoryPageData,
  mockGetCachedLegacyProductRedirectTarget,
  mockGetCachedProductLcpHint,
  mockGetCachedProductWithDetails,
  mockGetRequestScopedMerchant,
  mockGetStorefrontShellSnapshotBase,
  mockNormalizeStorefrontProductVariants,
  mockOgabasseyPdpCriticalCommerceProvider,
  mockOgabasseyPdpCriticalQuerySync,
  mockOgabasseyPdpProductResourceHints,
  mockPermanentRedirect,
  mockPreloadOgabasseyPdpStaticResources,
} = vi.hoisted(() => ({
  mockGetCachedCategoryPageData: vi.fn(),
  mockGetCachedLegacyProductRedirectTarget: vi.fn(),
  mockGetCachedProductLcpHint: vi.fn(),
  mockGetCachedProductWithDetails: vi.fn(),
  mockGetRequestScopedMerchant: vi.fn(),
  mockGetStorefrontShellSnapshotBase: vi.fn(),
  mockNormalizeStorefrontProductVariants: vi.fn<
    (...args: unknown[]) => Record<string, unknown>[]
  >(() => []),
  mockOgabasseyPdpCriticalCommerceProvider: vi.fn<(props: unknown) => void>(),
  mockOgabasseyPdpCriticalQuerySync: vi.fn<(props: unknown) => void>(),
  mockOgabasseyPdpProductResourceHints: vi.fn<(props: unknown) => null>(
    () => null
  ),
  mockPermanentRedirect: vi.fn((_url: string) => {
    throw new Error('NEXT_REDIRECT');
  }),
  mockPreloadOgabasseyPdpStaticResources: vi.fn<() => void>(),
}));

export {
  mockGetCachedCategoryPageData,
  mockGetCachedLegacyProductRedirectTarget,
  mockGetCachedProductLcpHint,
  mockGetCachedProductWithDetails,
  mockGetRequestScopedMerchant,
  mockGetStorefrontShellSnapshotBase,
  mockNormalizeStorefrontProductVariants,
  mockOgabasseyPdpCriticalCommerceProvider,
  mockOgabasseyPdpCriticalQuerySync,
  mockOgabasseyPdpProductResourceHints,
  mockPermanentRedirect,
  mockPreloadOgabasseyPdpStaticResources,
};

vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers()),
}));

vi.mock('next/navigation', () => ({
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  permanentRedirect: (url: string) => mockPermanentRedirect(url),
  redirect: vi.fn((_url: string) => {
    throw new Error('NEXT_REDIRECT');
  }),
}));

vi.mock('next/server', () => ({
  connection: () => Promise.resolve(),
}));

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock('@/app/(storefront)/[slug]/storefront-shell-snapshot', () => ({
  getStorefrontShellSnapshotBase: (...args: unknown[]) =>
    mockGetStorefrontShellSnapshotBase(...args),
}));

vi.mock(
  '@/app/(storefront)/ogabassey/ogabassey-pdp-static-resource-hints',
  () => ({
    OgabasseyPdpStaticResourceHints: () => null,
    preloadOgabasseyPdpStaticResources: () =>
      mockPreloadOgabasseyPdpStaticResources(),
  })
);

vi.mock(
  '@/app/(storefront)/ogabassey/ogabassey-pdp-product-resource-hints',
  () => ({
    OgabasseyPdpProductResourceHints: (props: unknown) =>
      mockOgabasseyPdpProductResourceHints(props),
    preloadOgabasseyPdpProductResources: (props: unknown) =>
      mockOgabasseyPdpProductResourceHints(props),
  })
);

vi.mock('@/components/seo/json-ld', () => ({ JsonLd: () => null }));

vi.mock('@/components/storefront/ogabassey/pdp/critical-commerce', () => ({
  OgabasseyPdpCriticalCommerce: () => (
    <aside aria-label="Purchase options">
      <button type="button">Mock Add to Cart</button>
    </aside>
  ),
}));

vi.mock(
  '@/components/storefront/ogabassey/pdp/critical-product-image',
  async () => {
    const fixtures = await vi.importMock<Record<string, unknown>>(
      '@/components/storefront/ogabassey/pdp/critical-commerce-entry.client'
    );
    return {
      OgabasseyPdpCriticalProductImage:
        fixtures.OgabasseyPdpCriticalProductImage,
    };
  }
);

vi.mock(
  '@/components/storefront/ogabassey/pdp/critical-commerce-condition.client',
  async () => {
    const fixtures = await vi.importMock<Record<string, unknown>>(
      '@/components/storefront/ogabassey/pdp/critical-commerce-entry.client'
    );
    return {
      OgabasseyPdpCriticalConditionBadge:
        fixtures.OgabasseyPdpCriticalConditionBadge,
    };
  }
);

vi.mock(
  '@/components/storefront/ogabassey/pdp/critical-commerce-entry.client',
  () => ({
    OgabasseyPdpCriticalProductImage: ({
      alt,
      fallbackImage,
    }: {
      alt: string;
      fallbackImage: string;
    }) => (
      // biome-ignore lint/performance/noImgElement: critical image test double
      <img alt={alt} src={fallbackImage} />
    ),
    OgabasseyPdpCriticalCommerceProvider: ({
      children,
      ...props
    }: {
      children: ReactNode;
    }) => {
      mockOgabasseyPdpCriticalCommerceProvider(props);
      return <div data-testid="critical-commerce-provider">{children}</div>;
    },
    OgabasseyPdpCriticalConditionBadge: ({
      fallbackCondition,
    }: {
      fallbackCondition?: string | null;
    }) => <span>{fallbackCondition}</span>,
    OgabasseyPdpCriticalCommerceSummary: () => (
      <div data-testid="critical-commerce-summary" />
    ),
    OgabasseyPdpCriticalQuerySync: (props: unknown) => {
      mockOgabasseyPdpCriticalQuerySync(props);
      return null;
    },
  })
);

vi.mock('@/components/storefront/ogabassey/pdp/client-islands', () => ({
  OgabasseyPdpBelowFoldIsland: () => <section aria-label="Product details" />,
}));

vi.mock('./ogabassey-pdp-request-scoped-semantic-sections', () => ({
  OgabasseyPdpRequestScopedSemanticSections: () => null,
}));

vi.mock(
  '@/components/storefront/ogabassey/seo/semantic-sections-error-boundary',
  () => ({
    SemanticSectionsErrorBoundary: () => null,
  })
);

vi.mock('@/lib/cached-data', () => ({
  getRequestScopedMerchant: (...args: unknown[]) =>
    mockGetRequestScopedMerchant(...args),
  getCachedLegacyProductRedirectTarget: (...args: unknown[]) =>
    mockGetCachedLegacyProductRedirectTarget(...args),
  getCachedProductLcpHint: (...args: unknown[]) =>
    mockGetCachedProductLcpHint(...args),
  getCachedProductWithDetails: (...args: unknown[]) =>
    mockGetCachedProductWithDetails(...args),
  getCachedCategoryPageData: (...args: unknown[]) =>
    mockGetCachedCategoryPageData(...args),
  sanitizeLookupLogValue: (value: unknown) => String(value ?? ''),
}));

vi.mock('@/lib/storefront-product-variants', () => ({
  normalizeStorefrontProductVariants: mockNormalizeStorefrontProductVariants,
}));

vi.mock('@/lib/storefront-content/get-published-cluster-posts', () => ({
  getPublishedClusterPosts: vi.fn().mockResolvedValue([]),
}));

vi.mock(
  '@/lib/storefront-product/load-category-scoped-semantic-inventory-safely',
  () => ({
    loadCategoryScopedSemanticInventorySafely: vi.fn().mockResolvedValue({
      isCollection: false,
      categoryName: 'Products',
      products: [],
    }),
  })
);

vi.mock('@/lib/storefront-product/build-product-semantic-model', () => ({
  buildProductSemanticModel: vi.fn().mockReturnValue({
    trustBullets: [],
    supportLinks: [],
    guideLinks: [],
    alternatives: null,
    sameBrand: null,
    samePrice: null,
  }),
}));

export const { default: CategoryProductPage, generateMetadata } = await import(
  './page'
);

export function resetPdpPprShellMocks() {
  mockResetReactCacheStores();
  vi.clearAllMocks();
  mockGetStorefrontShellSnapshotBase.mockResolvedValue({
    merchant: { ...baseMerchant, template_id: OGABASSEY_TEMPLATE_ID },
    routingMode: 'path',
    basePath: '/teststore',
  });
  mockGetRequestScopedMerchant.mockResolvedValue({
    ...baseMerchant,
    template_id: OGABASSEY_TEMPLATE_ID,
  });
  mockGetCachedProductLcpHint.mockResolvedValue(toLegacyCachedProduct());
  mockGetCachedProductWithDetails.mockResolvedValue(categorizedDetailedProduct);
  mockGetCachedLegacyProductRedirectTarget.mockResolvedValue(null);
  mockGetCachedCategoryPageData.mockResolvedValue(null);
  mockNormalizeStorefrontProductVariants.mockReturnValue([]);
}
