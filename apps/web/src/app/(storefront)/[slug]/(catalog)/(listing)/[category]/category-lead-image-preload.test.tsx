import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getCachedCategoryPageData,
  getCachedMerchant,
  getCachedMerchantByDomain,
} from '@/lib/cached-data';
import { STOREFRONT_PRODUCTS_PER_PAGE } from '@/lib/storefront-pagination';
import { emitListingLeadImagePreload } from '../emit-listing-lead-image-preload';
import { CategoryLeadImagePreload } from './category-lead-image-preload';
import { resolveCategoryLeadPreloadTarget } from './resolve-category-lead-preload-target';

vi.mock('next/navigation', () => ({
  unstable_rethrow: (error: unknown) => {
    if (error instanceof Error && error.message === 'NEXT_NOT_FOUND') {
      throw error;
    }
  },
}));

vi.mock('@/lib/cached-data', () => ({
  getCachedCategoryPageData: vi.fn(),
  getCachedMerchant: vi.fn(),
  getCachedMerchantByDomain: vi.fn(),
}));

vi.mock('../emit-listing-lead-image-preload', () => ({
  emitListingLeadImagePreload: vi.fn(),
}));

vi.mock('./resolve-category-lead-preload-target', () => ({
  resolveCategoryLeadPreloadTarget: vi.fn(() => ({
    src: 'https://cdn.ogabassey.com/lead.webp',
    width: 560,
    height: 256,
    sizes: '(max-width: 480px) 32vw, (min-width: 1400px) 560px, 40vw',
    maxSrcSetWidth: 1920,
  })),
}));

const publishedMerchant = {
  id: 'merchant-1',
  slug: 'ogabassey',
  country: 'NG',
  is_published: true,
};

describe('CategoryLeadImagePreload', () => {
  beforeEach(() => {
    vi.mocked(getCachedMerchant).mockReset();
    vi.mocked(getCachedMerchantByDomain).mockReset();
    vi.mocked(getCachedCategoryPageData).mockReset();
    vi.mocked(emitListingLeadImagePreload).mockClear();
    vi.mocked(resolveCategoryLeadPreloadTarget).mockClear();
  });

  it('preloads page-1 lead image for published static OgaBassey custom domain without reading searchParams', async () => {
    vi.mocked(getCachedMerchantByDomain).mockResolvedValue(
      publishedMerchant as never
    );
    vi.mocked(getCachedCategoryPageData).mockResolvedValue({
      isCollection: false,
      category: { id: 'cat-1' },
      products: [{ id: 'p-1' }],
    } as never);

    const result = await CategoryLeadImagePreload({
      params: Promise.resolve({
        slug: 'ogabassey.com',
        category: 'smartphones',
      }),
    });

    expect(result).toBeNull();
    expect(getCachedMerchantByDomain).toHaveBeenCalledWith('ogabassey.com');
    expect(getCachedCategoryPageData).toHaveBeenCalledWith(
      'merchant-1',
      'smartphones',
      'ogabassey.com',
      0,
      STOREFRONT_PRODUCTS_PER_PAGE
    );
    expect(emitListingLeadImagePreload).toHaveBeenCalledWith({
      src: 'https://cdn.ogabassey.com/lead.webp',
      width: 560,
      height: 256,
      sizes: '(max-width: 480px) 32vw, (min-width: 1400px) 560px, 40vw',
      maxSrcSetWidth: 1920,
    });
  });

  it('bails before cached reads for non-static tenants or unsafe segments', async () => {
    await CategoryLeadImagePreload({
      params: Promise.resolve({ slug: 'other-store', category: 'smartphones' }),
    });
    await CategoryLeadImagePreload({
      params: Promise.resolve({
        slug: 'ogabassey',
        category: 'smartphones-'.repeat(30),
      }),
    });

    expect(getCachedMerchant).not.toHaveBeenCalled();
    expect(getCachedMerchantByDomain).not.toHaveBeenCalled();
    expect(getCachedCategoryPageData).not.toHaveBeenCalled();
    expect(emitListingLeadImagePreload).not.toHaveBeenCalled();
  });

  it('returns null without throwing when merchant/category is missing or loader fails', async () => {
    vi.mocked(getCachedMerchant).mockResolvedValueOnce({
      ...publishedMerchant,
      is_published: false,
    } as never);
    await expect(
      CategoryLeadImagePreload({
        params: Promise.resolve({ slug: 'ogabassey', category: 'smartphones' }),
      })
    ).resolves.toBeNull();

    vi.mocked(getCachedMerchant).mockRejectedValueOnce(new Error('transient'));
    await expect(
      CategoryLeadImagePreload({
        params: Promise.resolve({ slug: 'ogabassey', category: 'smartphones' }),
      })
    ).resolves.toBeNull();

    expect(emitListingLeadImagePreload).not.toHaveBeenCalled();
  });
});
