import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockConnection = vi.fn(() => Promise.resolve());
const mockGetStorefrontPathPrefix = vi.fn();
const mockLoadBrandAuthorityPage = vi.fn();
const mockBrandAuthorityPageContent = vi.fn();

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
vi.mock('next/server', () => ({ connection: () => mockConnection() }));
vi.mock('@/lib/storefront-category/load-brand-authority-page', () => ({
  brandAuthorityPageLoader: {
    getStorefrontPathPrefix: (...args: unknown[]) =>
      mockGetStorefrontPathPrefix(...args),
    load: (...args: unknown[]) => mockLoadBrandAuthorityPage(...args),
  },
}));
vi.mock('./brand-authority-page-content', () => ({
  BrandAuthorityPageContent: (props: unknown) => {
    mockBrandAuthorityPageContent(props);
    return <div>Brand authority content</div>;
  },
}));

describe('brandAuthorityPageRuntime', () => {
  beforeEach(() => vi.clearAllMocks());

  it('merges the request path prefix into the loaded page model', async () => {
    // Arrange
    const page = {
      merchant: { slug: 'ogabassey' },
      pathPrefix: '',
    };
    mockLoadBrandAuthorityPage.mockResolvedValue(page);
    mockGetStorefrontPathPrefix.mockResolvedValue('/ogabassey');
    const { brandAuthorityPageRuntime } = await import(
      './brand-authority-page-runtime'
    );

    // Act
    const element = await brandAuthorityPageRuntime.render({
      params: Promise.resolve({
        slug: 'ogabassey',
        category: 'smartphones',
        brandSlug: 'samsung',
      }),
    });
    if (!element) {
      throw new Error(
        'Expected brandAuthorityPageRuntime to return an element'
      );
    }
    element.type(element.props);

    // Assert
    expect(mockLoadBrandAuthorityPage).toHaveBeenCalledWith(
      {
        merchantSlug: 'ogabassey',
        categorySlug: 'smartphones',
        brandSlug: 'samsung',
      },
      { includeRequestPathPrefix: false }
    );
    expect(mockGetStorefrontPathPrefix).toHaveBeenCalledWith(
      'ogabassey',
      'ogabassey'
    );
    expect(mockBrandAuthorityPageContent).toHaveBeenCalledWith({
      page: { ...page, pathPrefix: '/ogabassey' },
    });
  });

  it('skips connection() and header prefix lookup for custom-domain requests', async () => {
    const page = {
      merchant: { slug: 'ogabassey' },
      pathPrefix: '',
    };
    mockLoadBrandAuthorityPage.mockResolvedValue(page);
    const { brandAuthorityPageRuntime } = await import(
      './brand-authority-page-runtime'
    );

    const element = await brandAuthorityPageRuntime.render({
      params: Promise.resolve({
        slug: 'ogabassey.com',
        category: 'smartphones',
        brandSlug: 'samsung',
      }),
    });
    if (!element) {
      throw new Error(
        'Expected brandAuthorityPageRuntime to return an element'
      );
    }
    element.type(element.props);

    expect(mockConnection).not.toHaveBeenCalled();
    expect(mockGetStorefrontPathPrefix).not.toHaveBeenCalled();
    expect(mockBrandAuthorityPageContent).toHaveBeenCalledWith({
      page: { ...page, pathPrefix: '' },
    });
  });

  it('returns not found before resolving a path prefix when the hub is thin', async () => {
    // Arrange
    mockLoadBrandAuthorityPage.mockResolvedValue(null);
    const { brandAuthorityPageRuntime } = await import(
      './brand-authority-page-runtime'
    );

    // Act and assert
    await expect(
      brandAuthorityPageRuntime.render({
        params: Promise.resolve({
          slug: 'ogabassey',
          category: 'smartphones',
          brandSlug: 'samsung',
        }),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockGetStorefrontPathPrefix).not.toHaveBeenCalled();
  });

  it('short-circuits unpublished stores before rendering brand content', async () => {
    mockLoadBrandAuthorityPage.mockResolvedValue({
      merchant: { is_published: false, slug: 'ogabassey' },
      pathPrefix: '',
    });
    const { brandAuthorityPageRuntime } = await import(
      './brand-authority-page-runtime'
    );

    const result = await brandAuthorityPageRuntime.render({
      params: Promise.resolve({
        slug: 'ogabassey',
        category: 'smartphones',
        brandSlug: 'samsung',
      }),
    });

    expect(result).toBeNull();
    expect(mockGetStorefrontPathPrefix).not.toHaveBeenCalled();
  });
});
