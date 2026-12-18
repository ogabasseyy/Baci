import './page.ppr-shell.test-support';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  baseMerchant,
  categorizedDetailedProduct,
  resolvePdpRsc,
  toLegacyCachedProduct,
} from './page.ppr-shell.test-fixtures';
import {
  CategoryProductPage,
  generateMetadata,
  mockGetCachedProductLcpHint,
  mockGetCachedProductWithDetails,
  mockGetRequestScopedMerchant,
  mockNormalizeStorefrontProductVariants,
  mockOgabasseyPdpCriticalQuerySync,
  mockOgabasseyPdpProductResourceHints,
  mockPermanentRedirect,
  mockPreloadOgabasseyPdpStaticResources,
  resetPdpPprShellMocks,
} from './page.ppr-shell.test-support';

describe('[category]/[productSlug] PPR shell and query synchronization', () => {
  beforeEach(() => {
    resetPdpPprShellMocks();
  });

  it('commits the OgaBassey critical PDP shell without awaiting unresolved searchParams', async () => {
    const earlyProductImage =
      'https://cdn.ogabassey.com/core-assets/products/static-pdp.avif';
    mockGetCachedProductLcpHint.mockResolvedValueOnce(
      toLegacyCachedProduct({
        ...categorizedDetailedProduct,
        images: [earlyProductImage],
      })
    );
    const pendingSearchParams = new Promise<
      Record<string, string | string[] | undefined>
    >(() => {
      // Intentionally unresolved to assert canonical static shells never block on searchParams.
    });

    const criticalShellOnly = await resolvePdpRsc(
      await CategoryProductPage({
        params: Promise.resolve({
          slug: 'teststore',
          category: 'laptops',
          productSlug: 'hp-laptop-14-ep0063nia',
        }),
        searchParams: pendingSearchParams,
      }),
      { pruneSkippedContent: true, skipContent: true }
    );

    render(criticalShellOnly);

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'HP Laptop 14-ep0063nia',
      })
    ).toBeInTheDocument();
    expect(mockOgabasseyPdpProductResourceHints).toHaveBeenCalledWith({
      productId: 'prod-1',
      src: earlyProductImage,
    });
  });

  it('resolves OgaBassey static-tenant PDP metadata without awaiting searchParams so <meta name="description"> prerenders into <head>', async () => {
    mockGetRequestScopedMerchant.mockResolvedValueOnce({
      ...baseMerchant,
      slug: 'ogabassey',
      custom_domain: 'ogabassey.com',
    });
    mockGetCachedProductLcpHint.mockResolvedValueOnce(
      toLegacyCachedProduct(categorizedDetailedProduct)
    );
    const pendingSearchParams = new Promise<
      Record<string, string | string[] | undefined>
    >(() => {
      // Intentionally unresolved to assert static-tenant metadata never blocks on searchParams.
    });
    const searchParamsThenSpy = vi.spyOn(pendingSearchParams, 'then');

    const metadata = await generateMetadata({
      params: Promise.resolve({
        slug: 'ogabassey.com',
        category: 'laptops',
        productSlug: 'hp-laptop-14-ep0063nia',
      }),
      searchParams: pendingSearchParams,
    });

    expect(searchParamsThenSpy).not.toHaveBeenCalled();
    expect(metadata.description).toBeTruthy();
    expect(metadata.alternates).toEqual({
      canonical: 'https://ogabassey.com/laptops/hp-laptop-14-ep0063nia',
    });
  });

  it('normalizes uppercase OgaBassey static tenant slugs before skipping searchParams in generateMetadata', async () => {
    mockGetRequestScopedMerchant.mockResolvedValueOnce({
      ...baseMerchant,
      slug: 'ogabassey',
      custom_domain: 'ogabassey.com',
    });
    mockGetCachedProductLcpHint.mockResolvedValueOnce(
      toLegacyCachedProduct(categorizedDetailedProduct)
    );
    const pendingSearchParams = new Promise<
      Record<string, string | string[] | undefined>
    >(() => {
      // Intentionally unresolved to assert case-variant static slugs stay searchParams-free.
    });
    const searchParamsThenSpy = vi.spyOn(pendingSearchParams, 'then');

    const metadata = await generateMetadata({
      params: Promise.resolve({
        slug: 'OGABASSEY.COM',
        category: 'laptops',
        productSlug: 'hp-laptop-14-ep0063nia',
      }),
      searchParams: pendingSearchParams,
    });

    expect(searchParamsThenSpy).not.toHaveBeenCalled();
    expect(metadata.description).toBeTruthy();
  });

  it('redirects invalid variant query routes before streaming product details', async () => {
    const productImage =
      'https://cdn.ogabassey.com/core-assets/products/variant-laptop.avif';
    const variants = [
      {
        id: 'variant-used-128',
        attributes: { storage: '128GB' },
        condition: 'used',
        stock_quantity: 3,
      },
    ];
    mockGetCachedProductLcpHint.mockResolvedValueOnce(
      toLegacyCachedProduct({
        ...categorizedDetailedProduct,
        images: [productImage],
        product_variants: variants,
      })
    );
    mockGetCachedProductWithDetails.mockResolvedValueOnce({
      ...categorizedDetailedProduct,
      images: [productImage],
      product_variants: variants,
    });
    mockNormalizeStorefrontProductVariants.mockReturnValue(variants);

    await resolvePdpRsc(
      await CategoryProductPage({
        params: Promise.resolve({
          slug: 'teststore',
          category: 'laptops',
          productSlug: 'hp-laptop-14-ep0063nia',
        }),
        searchParams: Promise.resolve({ storage: '128GB' }),
      })
    );

    expect(mockPermanentRedirect).toHaveBeenCalled();
    const redirectTargets = mockPermanentRedirect.mock.calls.map(
      ([url]) => url
    );
    expect(new Set(redirectTargets).size).toBe(1);
    expect(redirectTargets[0]).toBe(
      '/teststore/laptops/hp-laptop-14-ep0063nia'
    );
  });

  it('allows valid variantId query routes to sync variant selection and stream product hints without redirecting', async () => {
    const productImage =
      'https://cdn.ogabassey.com/core-assets/products/variant-laptop.avif';
    const variantImage =
      'https://cdn.ogabassey.com/core-assets/products/variant-laptop-used-128.avif';
    const variants = [
      {
        id: 'variant-used-128',
        attributes: { storage: '128GB' },
        condition: 'used',
        primary_image: variantImage,
        stock_quantity: 3,
      },
    ];
    mockGetCachedProductLcpHint.mockResolvedValueOnce(
      toLegacyCachedProduct({
        ...categorizedDetailedProduct,
        images: [productImage],
        product_variants: variants,
      })
    );
    mockGetCachedProductWithDetails.mockResolvedValueOnce({
      ...categorizedDetailedProduct,
      images: [productImage],
      product_variants: variants,
    });
    mockNormalizeStorefrontProductVariants.mockReturnValue(variants);

    const ui = await resolvePdpRsc(
      await CategoryProductPage({
        params: Promise.resolve({
          slug: 'teststore',
          category: 'laptops',
          productSlug: 'hp-laptop-14-ep0063nia',
        }),
        searchParams: Promise.resolve({ variantId: 'variant-used-128' }),
      })
    );

    const { container } = render(ui);

    // A ready, cached page must expose one scroll target for the hero and details.
    const page = container.firstElementChild;
    expect(page?.tagName).toBe('DIV');
    expect(page).toContainElement(screen.getByRole('heading', { level: 1 }));
    expect(page).toContainElement(
      screen.getByRole('region', { name: 'Product details' })
    );
    expect(mockPermanentRedirect).not.toHaveBeenCalled();
    expect(mockOgabasseyPdpProductResourceHints).toHaveBeenCalledWith({
      productId: 'prod-1',
      src: variantImage,
    });
    expect(mockPreloadOgabasseyPdpStaticResources).not.toHaveBeenCalled();
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'HP Laptop 14-ep0063nia',
      })
    ).toBeInTheDocument();
    expect(mockOgabasseyPdpCriticalQuerySync).toHaveBeenCalledWith(
      expect.objectContaining({
        initialVariantSelection: {
          attributes: { storage: '128GB' },
          condition: 'used',
          variantId: 'variant-used-128',
        },
      })
    );
  });

  it('does not treat condition-only query routes as explicit hidden SKU selections', async () => {
    const productImage =
      'https://cdn.ogabassey.com/core-assets/products/condition-laptop.avif';
    const variants = [
      {
        id: 'variant-used-black',
        attributes: { color: 'Black', storage: '128GB' },
        condition: 'used',
        stock_quantity: 3,
      },
      {
        id: 'variant-used-blue',
        attributes: { color: 'Blue', storage: '128GB' },
        condition: 'used',
        stock_quantity: 4,
      },
    ];
    mockGetCachedProductLcpHint.mockResolvedValueOnce(
      toLegacyCachedProduct({
        ...categorizedDetailedProduct,
        has_variants: true,
        images: [productImage],
        product_variants: variants,
      })
    );
    mockGetCachedProductWithDetails.mockResolvedValueOnce({
      ...categorizedDetailedProduct,
      has_variants: true,
      images: [productImage],
      product_variants: variants,
    });
    mockNormalizeStorefrontProductVariants.mockReturnValue(variants);

    render(
      await resolvePdpRsc(
        await CategoryProductPage({
          params: Promise.resolve({
            slug: 'teststore',
            category: 'laptops',
            productSlug: 'hp-laptop-14-ep0063nia',
          }),
          searchParams: Promise.resolve({ condition: 'used' }),
        })
      )
    );

    expect(mockPermanentRedirect).not.toHaveBeenCalled();
    expect(mockOgabasseyPdpCriticalQuerySync).toHaveBeenCalledWith(
      expect.objectContaining({
        initialVariantSelection: {
          condition: 'used',
        },
      })
    );
  });

  it('emits canonicalReset query sync on canonical PDP renders', async () => {
    render(
      await resolvePdpRsc(
        await CategoryProductPage({
          params: Promise.resolve({
            slug: 'teststore',
            category: 'laptops',
            productSlug: 'hp-laptop-14-ep0063nia',
          }),
          searchParams: Promise.resolve({}),
        })
      )
    );

    expect(mockOgabasseyPdpCriticalQuerySync).toHaveBeenCalledWith(
      expect.objectContaining({
        canonicalReset: true,
      })
    );
  });

  it('short-circuits unpublished tenants server-side without rendering product HTML', async () => {
    mockGetRequestScopedMerchant.mockResolvedValue({
      ...baseMerchant,
      is_published: false,
    });

    const unpublishedResult = await CategoryProductPage({
      params: Promise.resolve({
        slug: 'teststore',
        category: 'laptops',
        productSlug: 'hp-laptop-14-ep0063nia',
      }),
      searchParams: Promise.resolve({}),
    });

    expect(unpublishedResult).toBeNull();
  });
});
