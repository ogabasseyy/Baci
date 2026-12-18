import './products-page-content-internal-links.test-support';
import { render, screen } from '@testing-library/react';
import type React from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import {
  mockGetCachedProductCanonicalPaths,
  mockGetCachedProductSemanticInventory,
  mockGetRequestScopedMerchant,
  mockHeaders,
  mockProductsPageDeferredLinkModules,
  OGABASSEY_TEST_MERCHANT,
  ProductsPageContent,
  resetInternalLinksMocks,
} from './products-page-content-internal-links.test-support';

describe('ProductsPageContent maintained buying path modules', () => {
  beforeEach(() => {
    resetInternalLinksMocks();
  });

  it('renders Ogabassey-only maintained module boundary on custom-domain product pages', async () => {
    mockHeaders.mockResolvedValue(
      new Headers([['x-custom-domain', 'ogabassey.com']])
    );
    mockGetRequestScopedMerchant.mockResolvedValue(OGABASSEY_TEST_MERCHANT);

    const result = await ProductsPageContent({
      params: Promise.resolve({ slug: 'ogabassey.com' }),
      searchParams: Promise.resolve({ page: '1' }),
    });
    if (!result) {
      throw new Error('Expected ProductsPageContent to return an element');
    }

    render((result.props as { fallback: React.ReactElement }).fallback);

    // Late SEO enrichment must never insert above the already-painted catalog.
    expect(
      screen
        .getByRole('heading', { name: 'No products available' })
        .compareDocumentPosition(
          screen.getByRole('region', {
            name: 'Deferred maintained products links',
          })
        )
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);

    expect(
      screen.getByRole('region', {
        name: 'Deferred maintained products links',
      })
    ).toBeInTheDocument();
    expect(mockProductsPageDeferredLinkModules).toHaveBeenCalledWith({
      baseUrl: 'https://ogabassey.com',
      categories: [
        expect.objectContaining({
          canonicalSlug: 'smartphones',
          id: 'cat-1',
        }),
        expect.objectContaining({
          canonicalSlug: 'laptops',
          id: 'cat-2',
        }),
      ],
      merchantId: OGABASSEY_MERCHANT_ID,
      pathPrefix: '',
      productTotalPages: 6,
    });
    expect(
      screen.queryByRole('link', { name: 'iPhone 16 Pro 512GB open box' })
    ).not.toBeInTheDocument();
    expect(mockGetCachedProductCanonicalPaths).not.toHaveBeenCalled();
    expect(mockGetCachedProductSemanticInventory).not.toHaveBeenCalled();
  });

  it('does not render manual product shortcut labels', async () => {
    mockHeaders.mockResolvedValue(
      new Headers([['x-custom-domain', 'ogabassey.com']])
    );
    mockGetRequestScopedMerchant.mockResolvedValue(OGABASSEY_TEST_MERCHANT);

    const result = await ProductsPageContent({
      params: Promise.resolve({ slug: 'ogabassey.com' }),
      searchParams: Promise.resolve({ page: '1' }),
    });
    if (!result) {
      throw new Error('Expected ProductsPageContent to return an element');
    }

    render((result.props as { fallback: React.ReactElement }).fallback);

    expect(
      screen.queryByRole('link', { name: 'iPhone Air' })
    ).not.toBeInTheDocument();
    expect(mockGetCachedProductCanonicalPaths).not.toHaveBeenCalled();
  });
});
