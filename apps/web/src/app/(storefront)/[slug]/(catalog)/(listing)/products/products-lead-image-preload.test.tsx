import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getRequestScopedMerchant } from '@/lib/cached-data';
import { getCachedStorefrontProductIndex } from '@/lib/cached-storefront-product-index';
import { STOREFRONT_PRODUCTS_PER_PAGE } from '@/lib/storefront-pagination';
import { emitProductIndexLeadImagePreload } from '../emit-listing-lead-image-preload';
import { ProductsLeadImagePreload } from './products-lead-image-preload';

vi.mock('next/navigation', () => ({
  unstable_rethrow: (error: unknown) => {
    if (error instanceof Error && error.message === 'NEXT_NOT_FOUND') {
      throw error;
    }
  },
}));

vi.mock('@/lib/cached-data', () => ({
  getRequestScopedMerchant: vi.fn(),
}));

vi.mock('@/lib/cached-storefront-product-index', () => ({
  getCachedStorefrontProductIndex: vi.fn(),
}));

vi.mock('../emit-listing-lead-image-preload', () => ({
  emitProductIndexLeadImagePreload: vi.fn(),
}));

describe('ProductsLeadImagePreload', () => {
  beforeEach(() => {
    vi.mocked(getRequestScopedMerchant).mockReset();
    vi.mocked(getCachedStorefrontProductIndex).mockReset();
    vi.mocked(emitProductIndexLeadImagePreload).mockClear();
  });

  it('preloads page-1 first product image for static published OgaBassey tenant', async () => {
    vi.mocked(getRequestScopedMerchant).mockResolvedValue({
      id: 'merchant-1',
      slug: 'ogabassey',
      is_published: true,
    } as never);
    vi.mocked(getCachedStorefrontProductIndex).mockResolvedValue({
      hasError: false,
      products: [
        {
          id: 'p-1',
          image:
            'https://cdn.ogabassey.com/core-assets/products/iphone-16.webp',
        },
      ],
      totalCount: 10,
      totalPages: 1,
    } as never);

    const result = await ProductsLeadImagePreload({
      params: Promise.resolve({ slug: 'ogabassey.com' }),
    });

    expect(result).toBeNull();
    expect(getCachedStorefrontProductIndex).toHaveBeenCalledWith('merchant-1', {
      page: 1,
      limit: STOREFRONT_PRODUCTS_PER_PAGE,
    });
    expect(emitProductIndexLeadImagePreload).toHaveBeenCalledWith(
      'https://cdn.ogabassey.com/core-assets/products/iphone-16.webp'
    );
  });

  it('bails for non-static tenants or index errors', async () => {
    await ProductsLeadImagePreload({
      params: Promise.resolve({ slug: 'other-store' }),
    });
    expect(getRequestScopedMerchant).not.toHaveBeenCalled();

    vi.mocked(getRequestScopedMerchant).mockResolvedValueOnce({
      id: 'merchant-1',
      slug: 'ogabassey',
      is_published: true,
    } as never);
    vi.mocked(getCachedStorefrontProductIndex).mockResolvedValueOnce({
      hasError: true,
      products: [],
      totalCount: 0,
      totalPages: 0,
    } as never);
    await ProductsLeadImagePreload({
      params: Promise.resolve({ slug: 'ogabassey' }),
    });

    expect(emitProductIndexLeadImagePreload).not.toHaveBeenCalled();
  });

  it('swallows transient errors without throwing outside Suspense', async () => {
    vi.mocked(getRequestScopedMerchant).mockRejectedValueOnce(new Error('db'));

    await expect(
      ProductsLeadImagePreload({
        params: Promise.resolve({ slug: 'ogabassey.com' }),
      })
    ).resolves.toBeNull();
    expect(emitProductIndexLeadImagePreload).not.toHaveBeenCalled();
  });
});
