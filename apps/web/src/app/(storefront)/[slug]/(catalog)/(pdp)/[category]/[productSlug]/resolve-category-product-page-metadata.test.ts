import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMerchant } from '@/lib/cached-data';
import type { LcpRouteProduct } from './category-product-lcp-projection';

const mockNotFound = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});
const mockGetRequestScopedMerchant = vi.fn();
const mockGetProductRouteControl = vi.fn();

vi.mock('next/navigation', () => ({
  notFound: () => mockNotFound(),
}));

vi.mock('@/lib/cached-data', () => ({
  getRequestScopedMerchant: (...args: unknown[]) =>
    mockGetRequestScopedMerchant(...args),
}));

vi.mock('./category-product-route-control', () => ({
  getProductRouteControl: (...args: unknown[]) =>
    mockGetProductRouteControl(...args),
}));

import { PRERENDER_PLACEHOLDER_PRODUCT_SLUG } from './product-static-params';
import { resolveCategoryProductPageMetadata } from './resolve-category-product-page-metadata';

const baseMerchant = {
  id: 'merchant-1',
  business_name: 'Ogabassey',
  slug: 'ogabassey',
  custom_domain: 'ogabassey.com',
  template_id: 'ogabassey',
  is_published: true,
  payout_currency: 'NGN',
  country: 'NG',
} as unknown as CachedMerchant;

const baseProduct = {
  id: 'prod-1',
  merchant_id: 'merchant-1',
  name: 'iPhone 17 Pro Max',
  slug: 'iphone-17-pro-max',
  description: 'Flagship smartphone with ProMotion display and A19 Pro chip.',
  status: 'active',
  price: 1500000,
  category: 'Smartphones',
  category_slug: 'smartphones',
  categories: {
    id: 'cat-1',
    name: 'Smartphones',
    slug: 'smartphones',
  },
  variants: [
    {
      id: 'var-1',
      attributes: { storage: '256GB' },
      condition: 'new',
      stock_quantity: 5,
    },
  ],
  offers: [],
} as unknown as LcpRouteProduct;

describe('resolveCategoryProductPageMetadata', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('skips awaiting searchParams for static OgaBassey tenants regardless of slug casing', async () => {
    mockGetProductRouteControl.mockResolvedValue({
      result: {
        product: baseProduct,
        merchant: baseMerchant,
        categoryMismatch: false,
        needsValuesRedirect: false,
      },
      loadProductResult: vi.fn(),
    });

    for (const slug of ['ogabassey.com', 'OGABASSEY.COM', 'ogabassey']) {
      const pendingSearchParams = new Promise<
        Record<string, string | string[] | undefined>
      >(() => {
        // Intentionally unresolved to prove static tenants never await searchParams.
      });
      const thenSpy = vi.spyOn(pendingSearchParams, 'then');

      const metadata = await resolveCategoryProductPageMetadata({
        params: Promise.resolve({
          slug,
          category: 'smartphones',
          productSlug: 'iphone-17-pro-max',
        }),
        searchParams: pendingSearchParams,
      });

      expect(thenSpy).not.toHaveBeenCalled();
      expect(metadata.description).toBeTruthy();
      expect(metadata.alternates).toEqual({
        canonical: 'https://ogabassey.com/smartphones/iphone-17-pro-max',
      });
    }
  });

  it('awaits searchParams for non-static tenants to preserve query-specific noindex metadata', async () => {
    const dynamicMerchant = {
      ...baseMerchant,
      business_name: 'TestStore',
      slug: 'teststore',
      custom_domain: undefined,
      template_id: 'default',
    } as unknown as CachedMerchant;
    mockGetProductRouteControl.mockResolvedValue({
      result: {
        product: baseProduct,
        merchant: dynamicMerchant,
        categoryMismatch: false,
        needsValuesRedirect: false,
      },
      loadProductResult: vi.fn(),
    });

    for (const selectionQuery of [
      { variant_id: 'var-missing' },
      { variantId: 'var-1' },
      { condition: 'used' },
    ]) {
      const metadata = await resolveCategoryProductPageMetadata({
        params: Promise.resolve({
          slug: 'teststore',
          category: 'smartphones',
          productSlug: 'iphone-17-pro-max',
        }),
        searchParams: Promise.resolve(selectionQuery),
      });

      expect(metadata.robots).toMatchObject({
        index: false,
        follow: true,
      });
    }
  });

  it('returns soft-404 metadata for prerender placeholder product slugs without route lookups', async () => {
    const metadata = await resolveCategoryProductPageMetadata({
      params: Promise.resolve({
        slug: 'ogabassey.com',
        category: 'smartphones',
        productSlug: PRERENDER_PLACEHOLDER_PRODUCT_SLUG,
      }),
    });

    expect(metadata.title).toBe('Product not found');
    expect(metadata.robots).toEqual({ index: false, follow: true });
    expect(mockGetProductRouteControl).not.toHaveBeenCalled();
  });

  it('throws notFound for invalid merchant identifiers', async () => {
    await expect(
      resolveCategoryProductPageMetadata({
        params: Promise.resolve({
          slug: 'bad/slug',
          category: 'smartphones',
          productSlug: 'iphone-17-pro-max',
        }),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');

    expect(mockNotFound).toHaveBeenCalledOnce();
  });
});
