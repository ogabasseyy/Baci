import { beforeEach, describe, expect, it, vi } from 'vitest';
import { brandAuthorityPageLoader } from '@/lib/storefront-category/load-brand-authority-page';
import { emitProductIndexLeadImagePreload } from '../../../emit-listing-lead-image-preload';
import { BrandAuthorityLeadImagePreload } from './brand-authority-lead-image-preload';

vi.mock('next/navigation', () => ({
  unstable_rethrow: (error: unknown) => {
    if (error instanceof Error && error.message === 'NEXT_NOT_FOUND') {
      throw error;
    }
  },
}));

vi.mock('@/lib/storefront-category/load-brand-authority-page', () => ({
  brandAuthorityPageLoader: {
    load: vi.fn(),
  },
}));

vi.mock('../../../emit-listing-lead-image-preload', () => ({
  emitProductIndexLeadImagePreload: vi.fn(),
}));

describe('BrandAuthorityLeadImagePreload', () => {
  beforeEach(() => {
    vi.mocked(brandAuthorityPageLoader.load).mockReset();
    vi.mocked(emitProductIndexLeadImagePreload).mockClear();
  });

  it('preloads first brand hub product image for published static OgaBassey tenant', async () => {
    vi.mocked(brandAuthorityPageLoader.load).mockResolvedValue({
      merchant: { id: 'm-1', slug: 'ogabassey', is_published: true },
      products: [{ id: 'p-1', image: 'https://cdn.ogabassey.com/iphone.webp' }],
    } as never);

    const result = await BrandAuthorityLeadImagePreload({
      params: Promise.resolve({
        slug: 'ogabassey.com',
        category: 'smartphones',
        brandSlug: 'apple',
      }),
    });

    expect(result).toBeNull();
    expect(brandAuthorityPageLoader.load).toHaveBeenCalledWith(
      {
        merchantSlug: 'ogabassey.com',
        categorySlug: 'smartphones',
        brandSlug: 'apple',
      },
      { includeRequestPathPrefix: false }
    );
    expect(emitProductIndexLeadImagePreload).toHaveBeenCalledWith(
      'https://cdn.ogabassey.com/iphone.webp'
    );
  });

  it('bails for non-static tenants, unsafe slugs, or loader errors without throwing', async () => {
    await BrandAuthorityLeadImagePreload({
      params: Promise.resolve({
        slug: 'other-store',
        category: 'smartphones',
        brandSlug: 'apple',
      }),
    });
    await BrandAuthorityLeadImagePreload({
      params: Promise.resolve({
        slug: 'ogabassey',
        category: 'smartphones',
        brandSlug: 'apple-'.repeat(50),
      }),
    });
    expect(brandAuthorityPageLoader.load).not.toHaveBeenCalled();

    vi.mocked(brandAuthorityPageLoader.load).mockRejectedValueOnce(
      new Error('db')
    );
    await expect(
      BrandAuthorityLeadImagePreload({
        params: Promise.resolve({
          slug: 'ogabassey',
          category: 'smartphones',
          brandSlug: 'apple',
        }),
      })
    ).resolves.toBeNull();
    expect(emitProductIndexLeadImagePreload).not.toHaveBeenCalled();
  });
});
