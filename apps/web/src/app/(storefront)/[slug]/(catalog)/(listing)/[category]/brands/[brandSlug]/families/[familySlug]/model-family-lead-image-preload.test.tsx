import { beforeEach, describe, expect, it, vi } from 'vitest';
import { modelFamilyAuthorityPageLoader } from '@/lib/storefront-category/load-model-family-authority-page';
import { emitProductIndexLeadImagePreload } from '../../../../../emit-listing-lead-image-preload';
import { ModelFamilyLeadImagePreload } from './model-family-lead-image-preload';

vi.mock('next/navigation', () => ({
  unstable_rethrow: (error: unknown) => {
    if (error instanceof Error && error.message === 'NEXT_NOT_FOUND') {
      throw error;
    }
  },
}));

vi.mock('@/lib/storefront-category/load-model-family-authority-page', () => ({
  modelFamilyAuthorityPageLoader: {
    load: vi.fn(),
  },
}));

vi.mock('../../../../../emit-listing-lead-image-preload', () => ({
  emitProductIndexLeadImagePreload: vi.fn(),
}));

describe('ModelFamilyLeadImagePreload', () => {
  beforeEach(() => {
    vi.mocked(modelFamilyAuthorityPageLoader.load).mockReset();
    vi.mocked(emitProductIndexLeadImagePreload).mockClear();
  });

  it('preloads first model family product image for published static OgaBassey tenant', async () => {
    vi.mocked(modelFamilyAuthorityPageLoader.load).mockResolvedValue({
      merchant: { id: 'm-1', slug: 'ogabassey', is_published: true },
      products: [{ id: 'p-1', image: 'https://cdn.ogabassey.com/s25.webp' }],
    } as never);

    const result = await ModelFamilyLeadImagePreload({
      params: Promise.resolve({
        slug: 'ogabassey.com',
        category: 'smartphones',
        brandSlug: 'samsung',
        familySlug: 'galaxy-s',
      }),
    });

    expect(result).toBeNull();
    expect(modelFamilyAuthorityPageLoader.load).toHaveBeenCalledWith({
      merchantSlug: 'ogabassey.com',
      categorySlug: 'smartphones',
      brandSlug: 'samsung',
      familySlug: 'galaxy-s',
    });
    expect(emitProductIndexLeadImagePreload).toHaveBeenCalledWith(
      'https://cdn.ogabassey.com/s25.webp'
    );
  });

  it('bails for non-static tenants, unsafe slugs, or loader errors without throwing', async () => {
    await ModelFamilyLeadImagePreload({
      params: Promise.resolve({
        slug: 'other-store',
        category: 'smartphones',
        brandSlug: 'samsung',
        familySlug: 'galaxy-s',
      }),
    });
    await ModelFamilyLeadImagePreload({
      params: Promise.resolve({
        slug: 'ogabassey',
        category: 'smartphones',
        brandSlug: 'samsung',
        familySlug: 'galaxy-s-'.repeat(30),
      }),
    });
    expect(modelFamilyAuthorityPageLoader.load).not.toHaveBeenCalled();

    vi.mocked(modelFamilyAuthorityPageLoader.load).mockRejectedValueOnce(
      new Error('db')
    );
    await expect(
      ModelFamilyLeadImagePreload({
        params: Promise.resolve({
          slug: 'ogabassey',
          category: 'smartphones',
          brandSlug: 'samsung',
          familySlug: 'galaxy-s',
        }),
      })
    ).resolves.toBeNull();
    expect(emitProductIndexLeadImagePreload).not.toHaveBeenCalled();
  });
});
