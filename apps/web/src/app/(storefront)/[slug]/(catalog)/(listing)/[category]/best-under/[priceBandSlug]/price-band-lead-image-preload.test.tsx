import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadPriceBandPage } from '@/lib/storefront-compare/load-price-band-page';
import { emitProductIndexLeadImagePreload } from '../../../emit-listing-lead-image-preload';
import { PriceBandLeadImagePreload } from './price-band-lead-image-preload';

vi.mock('next/navigation', () => ({
  unstable_rethrow: (error: unknown) => {
    if (error instanceof Error && error.message === 'NEXT_NOT_FOUND') {
      throw error;
    }
  },
}));

vi.mock('@/lib/storefront-compare/load-price-band-page', () => ({
  loadPriceBandPage: vi.fn(),
}));

vi.mock('../../../emit-listing-lead-image-preload', () => ({
  emitProductIndexLeadImagePreload: vi.fn(),
}));

describe('PriceBandLeadImagePreload', () => {
  beforeEach(() => {
    vi.mocked(loadPriceBandPage).mockReset();
    vi.mocked(emitProductIndexLeadImagePreload).mockClear();
  });

  it('preloads first product image for indexable published static OgaBassey tenant', async () => {
    vi.mocked(loadPriceBandPage).mockResolvedValue({
      isIndexable: true,
      merchant: { id: 'm-1', slug: 'ogabassey', is_published: true },
      products: [{ id: 'p-1', image: 'https://cdn.ogabassey.com/a56.webp' }],
    } as never);

    const result = await PriceBandLeadImagePreload({
      params: Promise.resolve({
        slug: 'ogabassey.com',
        category: 'smartphones',
        priceBandSlug: 'under-500k',
      }),
    });

    expect(result).toBeNull();
    expect(loadPriceBandPage).toHaveBeenCalledWith(
      {
        merchantSlug: 'ogabassey.com',
        categorySlug: 'smartphones',
        priceBandSlug: 'under-500k',
      },
      { includeRequestPathPrefix: false }
    );
    expect(emitProductIndexLeadImagePreload).toHaveBeenCalledWith(
      'https://cdn.ogabassey.com/a56.webp'
    );
  });

  it('bails for non-static tenants, non-indexable bands, or loader errors without throwing', async () => {
    await PriceBandLeadImagePreload({
      params: Promise.resolve({
        slug: 'other-store',
        category: 'smartphones',
        priceBandSlug: 'under-500k',
      }),
    });
    expect(loadPriceBandPage).not.toHaveBeenCalled();

    vi.mocked(loadPriceBandPage).mockResolvedValueOnce({
      isIndexable: false,
      merchant: { id: 'm-1', slug: 'ogabassey', is_published: true },
      products: [{ id: 'p-1', image: 'https://cdn.ogabassey.com/a56.webp' }],
    } as never);
    await PriceBandLeadImagePreload({
      params: Promise.resolve({
        slug: 'ogabassey',
        category: 'smartphones',
        priceBandSlug: 'under-500k',
      }),
    });

    vi.mocked(loadPriceBandPage).mockRejectedValueOnce(new Error('db'));
    await expect(
      PriceBandLeadImagePreload({
        params: Promise.resolve({
          slug: 'ogabassey',
          category: 'smartphones',
          priceBandSlug: 'under-500k',
        }),
      })
    ).resolves.toBeNull();
    expect(emitProductIndexLeadImagePreload).not.toHaveBeenCalled();
  });
});
