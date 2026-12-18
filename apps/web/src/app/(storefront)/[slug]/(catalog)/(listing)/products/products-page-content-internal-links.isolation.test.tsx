import './products-page-content-internal-links.test-support';
import { render, screen } from '@testing-library/react';
import type React from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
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

describe('ProductsPageContent maintained buying path isolation', () => {
  beforeEach(() => {
    resetInternalLinksMocks();
  });

  it('does not render the shortcuts for other merchants', async () => {
    mockGetRequestScopedMerchant.mockResolvedValue({
      id: 'merchant-1',
      business_name: 'Demo Store',
      slug: 'demo-store',
      country: 'NG',
      payout_currency: 'NGN',
      site_description: 'Browse products',
    });

    const result = await ProductsPageContent({
      params: Promise.resolve({ slug: 'demo-store' }),
      searchParams: Promise.resolve({ page: '1' }),
    });
    if (!result) {
      throw new Error('Expected ProductsPageContent to return an element');
    }

    render((result.props as { fallback: React.ReactElement }).fallback);

    expect(
      screen.queryByRole('heading', { name: 'Explore Ogabassey buying paths' })
    ).not.toBeInTheDocument();
    expect(mockProductsPageDeferredLinkModules).not.toHaveBeenCalled();
    expect(mockGetCachedProductCanonicalPaths).not.toHaveBeenCalled();
  });

  it('returns the catalog shell without loading maintained modules on the critical path', async () => {
    mockHeaders.mockResolvedValue(
      new Headers([['x-custom-domain', 'ogabassey.com']])
    );
    mockGetRequestScopedMerchant.mockResolvedValue(OGABASSEY_TEST_MERCHANT);
    mockGetCachedProductSemanticInventory.mockImplementation(() => {
      throw new Error('semantic inventory should be deferred');
    });

    await expect(
      ProductsPageContent({
        params: Promise.resolve({ slug: 'ogabassey' }),
        searchParams: Promise.resolve({ page: '1' }),
      })
    ).resolves.toBeTruthy();

    expect(mockGetCachedProductSemanticInventory).not.toHaveBeenCalled();
  });
});
