import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockConnection = vi.fn(() => Promise.resolve());
const mockLoad = vi.fn();
const mockGetPathPrefix = vi.fn();
const mockContent = vi.fn();
const mockNotFound = vi.fn(() => {
  throw new Error('not found');
});
vi.mock('@/lib/storefront-category/load-model-family-authority-page', () => ({
  modelFamilyAuthorityPageLoader: {
    load: (...args: unknown[]) => mockLoad(...args),
  },
}));
vi.mock('@/lib/storefront-category/load-brand-authority-page', () => ({
  brandAuthorityPageLoader: {
    getStorefrontPathPrefix: (...args: unknown[]) => mockGetPathPrefix(...args),
  },
}));
vi.mock('../../brand-authority-page-content', () => ({
  BrandAuthorityPageContent: (props: unknown) => {
    mockContent(props);
    return <div>family page</div>;
  },
}));
vi.mock('next/server', () => ({ connection: () => mockConnection() }));
vi.mock('next/navigation', () => ({
  notFound: () => mockNotFound(),
}));

describe('model family page runtime', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLoad.mockResolvedValue({
      merchant: { slug: 'store' },
      heading: 'Galaxy S',
    });
    mockGetPathPrefix.mockResolvedValue('');
  });

  it('loads and renders the curated family', async () => {
    const { modelFamilyPageRuntime } = await import(
      './model-family-page-runtime'
    );
    const props = {
      params: Promise.resolve({
        slug: 'store',
        category: 'smartphones',
        brandSlug: 'samsung',
        familySlug: 'galaxy-s',
      }),
    };
    render(await modelFamilyPageRuntime.render(props));
    expect(screen.getByText('family page')).toBeInTheDocument();
    expect(mockLoad).toHaveBeenCalledWith({
      merchantSlug: 'store',
      categorySlug: 'smartphones',
      brandSlug: 'samsung',
      familySlug: 'galaxy-s',
    });
    expect(mockContent).toHaveBeenCalledWith(
      expect.objectContaining({
        page: expect.objectContaining({ pathPrefix: '' }),
      })
    );
  });

  it('skips connection() and header prefix lookup for custom-domain requests', async () => {
    const { modelFamilyPageRuntime } = await import(
      './model-family-page-runtime'
    );

    render(
      await modelFamilyPageRuntime.render({
        params: Promise.resolve({
          slug: 'ogabassey.com',
          category: 'smartphones',
          brandSlug: 'samsung',
          familySlug: 'galaxy-s',
        }),
      })
    );

    expect(mockConnection).not.toHaveBeenCalled();
    expect(mockGetPathPrefix).not.toHaveBeenCalled();
    expect(mockContent).toHaveBeenCalledWith(
      expect.objectContaining({
        page: expect.objectContaining({ pathPrefix: '' }),
      })
    );
  });

  it('returns not found when the family no longer qualifies', async () => {
    mockLoad.mockResolvedValue(null);
    const { modelFamilyPageRuntime } = await import(
      './model-family-page-runtime'
    );

    await expect(
      modelFamilyPageRuntime.render({
        params: Promise.resolve({
          slug: 'store',
          category: 'smartphones',
          brandSlug: 'samsung',
          familySlug: 'galaxy-z',
        }),
      })
    ).rejects.toThrow('not found');
    expect(mockNotFound).toHaveBeenCalledOnce();
    expect(mockGetPathPrefix).not.toHaveBeenCalled();
  });

  it('short-circuits unpublished stores before rendering family content', async () => {
    mockLoad.mockResolvedValueOnce({
      merchant: { is_published: false, slug: 'store' },
      heading: 'Galaxy S',
    });
    const { modelFamilyPageRuntime } = await import(
      './model-family-page-runtime'
    );

    const result = await modelFamilyPageRuntime.render({
      params: Promise.resolve({
        slug: 'store',
        category: 'smartphones',
        brandSlug: 'samsung',
        familySlug: 'galaxy-s',
      }),
    });

    expect(result).toBeNull();
    expect(mockGetPathPrefix).not.toHaveBeenCalled();
  });
});
