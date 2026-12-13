import { render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CategoryPageContent,
  mockGetCachedCategoryPageData,
  mockGetMerchantByIdentifier,
  mockNormalizeCategoryPageProducts,
  resetCategoryPageContentMocks,
} from './category-page-content.test-utils';

describe('CategoryPageContent pagination', () => {
  beforeEach(() => {
    resetCategoryPageContentMocks();
  });

  it('fails open for out-of-range content pages when product ID pagination is unknown', async () => {
    mockGetMerchantByIdentifier.mockResolvedValue({
      id: 'merchant-1',
      business_name: 'Demo Store',
      slug: 'demo-store',
      country: 'NG',
      payout_currency: 'NGN',
    });
    mockGetCachedCategoryPageData.mockResolvedValue({
      isCollection: false,
      category: { id: 'cat-1', name: 'Phones', slug: 'phones' },
      products: [],
      fallbackName: 'Phones',
      fallbackDescription: 'Phones',
      isInactiveCategory: false,
      productIdsQueryFailed: true,
      productsQueryFailed: true,
    });
    mockNormalizeCategoryPageProducts.mockReturnValue([]);

    const ui = await CategoryPageContent({
      params: Promise.resolve({ slug: 'demo-store', category: 'phones' }),
      searchParams: Promise.resolve({ page: '3' }),
    });

    render(ui);

    expect(
      screen.getByRole('region', { name: 'Category page' })
    ).toBeInTheDocument();
    expect(
      screen.getByText((_, node) => node?.textContent === 'Page: 3')
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Category page not found' })
    ).not.toBeInTheDocument();
  });

  it('keeps the requested page when detail chunks fail but ID slots prove pagination', async () => {
    mockGetMerchantByIdentifier.mockResolvedValue({
      id: 'merchant-1',
      business_name: 'Demo Store',
      slug: 'demo-store',
      country: 'NG',
      payout_currency: 'NGN',
    });
    const pageTwoProduct = {
      id: 'product-25',
      name: 'Recovered Phone',
      price: 250000,
    };
    mockGetCachedCategoryPageData.mockResolvedValue({
      isCollection: false,
      category: { id: 'cat-1', name: 'Phones', slug: 'phones' },
      products: [pageTwoProduct],
      productSlots: [...Array.from({ length: 24 }, () => null), pageTwoProduct],
      fallbackName: 'Phones',
      fallbackDescription: 'Phones',
      isInactiveCategory: false,
      productIdsQueryFailed: false,
      productsQueryFailed: true,
    });
    mockNormalizeCategoryPageProducts.mockImplementation((products) =>
      (products as (typeof pageTwoProduct)[]).map((product) => ({
        id: product.id,
        name: product.name,
        price: '₦250,000',
        rawPrice: product.price,
        stock: 1,
        image: '',
        category: 'Phones',
        category_slug: 'phones',
        slug: product.id,
        condition: 'new',
      }))
    );

    const ui = await CategoryPageContent({
      params: Promise.resolve({ slug: 'demo-store', category: 'phones' }),
      searchParams: Promise.resolve({ page: '2' }),
    });

    render(ui);

    expect(mockGetCachedCategoryPageData).toHaveBeenCalledWith(
      'merchant-1',
      'phones',
      'demo-store',
      20,
      20
    );
    expect(
      screen.getByText((_, node) => node?.textContent === 'Page: 2')
    ).toBeInTheDocument();
    expect(screen.getByText('Total: 25')).toBeInTheDocument();
    expect(screen.getByText('Prepaginated')).toBeInTheDocument();
    expect(screen.getByText('Recovered Phone: ₦250,000')).toBeInTheDocument();
  });

  it('wraps category products in the comparison scope required by product cards', async () => {
    mockGetMerchantByIdentifier.mockResolvedValue({
      id: 'merchant-1',
      business_name: 'Demo Store',
      slug: 'demo-store',
      country: null,
      payout_currency: null,
    });

    const ui = await CategoryPageContent({
      params: Promise.resolve({ slug: 'demo-store', category: 'phones' }),
      searchParams: Promise.resolve({ page: '1' }),
    });

    render(ui);

    expect(screen.getByTestId('comparison-scope')).toContainElement(
      screen.getByRole('region', { name: 'Category page' })
    );
    expect(screen.getByTestId('comparison-scope')).toHaveAttribute(
      'data-storage-namespace',
      'merchant-1'
    );
  });

  it('calls notFound() for invalid and out-of-range page parameters on dynamic tenants', async () => {
    mockGetMerchantByIdentifier.mockResolvedValue({
      id: 'merchant-1',
      business_name: 'Demo Store',
      slug: 'demo-store',
      country: 'NG',
      payout_currency: 'NGN',
    });

    await expect(
      CategoryPageContent({
        emitStaticQuerySeoTags: true,
        params: Promise.resolve({ slug: 'demo-store', category: 'phones' }),
        searchParams: Promise.resolve({ page: 'invalid' }),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');

    expect(mockGetCachedCategoryPageData).not.toHaveBeenCalled();

    mockGetCachedCategoryPageData.mockResolvedValue({
      isCollection: false,
      category: { id: 'cat-1', name: 'Phones', slug: 'phones' },
      products: [{ id: 'product-1', name: 'Phone', price: 250000 }],
      productCount: 1,
      fallbackName: 'Phones',
      fallbackDescription: 'Phones',
      isInactiveCategory: false,
      productIdsQueryFailed: false,
      productsQueryFailed: false,
    });

    await expect(
      CategoryPageContent({
        emitStaticQuerySeoTags: true,
        params: Promise.resolve({ slug: 'demo-store', category: 'phones' }),
        searchParams: Promise.resolve({ page: '3' }),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('renders hoisted noindex soft-not-found UI for invalid and out-of-range pages on static OgaBassey PPR routes', async () => {
    mockGetMerchantByIdentifier.mockResolvedValue({
      id: 'merchant-ogabassey',
      business_name: 'Ogabassey',
      slug: 'ogabassey',
      custom_domain: 'ogabassey.com',
      country: 'NG',
      payout_currency: 'NGN',
    });

    const invalidPageUi = await CategoryPageContent({
      emitStaticQuerySeoTags: true,
      params: Promise.resolve({ slug: 'ogabassey.com', category: 'phones' }),
      searchParams: Promise.resolve({ page: 'invalid' }),
    });
    const invalidPageHtml = renderToStaticMarkup(invalidPageUi);

    expect(invalidPageHtml).toContain(
      '<meta content="noindex, follow" name="robots"/>'
    );
    expect(invalidPageHtml).toContain('Category page not found');
    expect(mockGetCachedCategoryPageData).not.toHaveBeenCalled();

    mockGetCachedCategoryPageData.mockResolvedValue({
      isCollection: false,
      category: { id: 'cat-1', name: 'Phones', slug: 'phones' },
      products: [{ id: 'product-1', name: 'Phone', price: 250000 }],
      productCount: 1,
      fallbackName: 'Phones',
      fallbackDescription: 'Phones',
      isInactiveCategory: false,
      productIdsQueryFailed: false,
      productsQueryFailed: false,
    });

    const overflowPageUi = await CategoryPageContent({
      emitStaticQuerySeoTags: true,
      params: Promise.resolve({ slug: 'ogabassey.com', category: 'phones' }),
      searchParams: Promise.resolve({ page: '3' }),
    });
    const overflowPageHtml = renderToStaticMarkup(overflowPageUi);

    expect(overflowPageHtml).toContain(
      '<meta content="noindex, follow" name="robots"/>'
    );
    expect(overflowPageHtml).toContain('Category page not found');
  });

  it('calls notFound() for out-of-range pages on curated OgaBassey graphics hubs', async () => {
    mockGetMerchantByIdentifier.mockResolvedValue({
      id: 'merchant-ogabassey',
      business_name: 'Ogabassey',
      slug: 'ogabassey',
      custom_domain: 'ogabassey.com',
      country: 'NG',
      payout_currency: 'NGN',
    });
    mockGetCachedCategoryPageData.mockResolvedValue({
      isCollection: false,
      category: { id: 'cat-1', name: 'Gaming Laptops', slug: 'gaming-laptops' },
      products: [{ id: 'product-1', name: 'Laptop', price: 950000 }],
      productCount: 1,
      fallbackName: 'Gaming Laptops',
      fallbackDescription: 'Gaming Laptops',
      isInactiveCategory: false,
      productIdsQueryFailed: false,
      productsQueryFailed: false,
    });

    await expect(
      CategoryPageContent({
        emitStaticQuerySeoTags: false,
        trustedGraphics: true,
        params: Promise.resolve({
          slug: 'ogabassey.com',
          category: 'gaming-laptops',
        }),
        searchParams: Promise.resolve({ page: '3' }),
      })
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });
});
