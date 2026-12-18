import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockGetCachedMerchant = vi.fn();
const mockGetCachedMerchantByDomain = vi.fn();
const mockNotFound = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});

vi.mock('next/navigation', () => ({
  notFound: () => mockNotFound(),
}));

vi.mock('@/components/storefront/ogabassey/pages/crypto-checkout', () => ({
  CryptoCheckoutPage: () => <div data-testid="crypto-checkout-page" />,
}));

vi.mock('@/lib/cached-data', () => ({
  getCachedMerchant: (...args: unknown[]) => mockGetCachedMerchant(...args),
  getCachedMerchantByDomain: (...args: unknown[]) =>
    mockGetCachedMerchantByDomain(...args),
}));

const { default: CryptoCheckoutRoute } = await import('./page');

describe('CryptoCheckoutRoute', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('calls notFound when the merchant cannot be resolved', async () => {
    mockGetCachedMerchant.mockResolvedValueOnce(null);

    await expect(
      CryptoCheckoutRoute({ params: Promise.resolve({ slug: 'ogabassey' }) })
    ).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mockNotFound).toHaveBeenCalledTimes(1);
  });

  it('returns null when the resolved storefront is unpublished', async () => {
    mockGetCachedMerchantByDomain.mockResolvedValueOnce({
      id: 'merchant-1',
      is_published: false,
      slug: 'ogabassey',
    });

    const element = await CryptoCheckoutRoute({
      params: Promise.resolve({ slug: 'ogabassey.com' }),
    });

    expect(mockGetCachedMerchantByDomain).toHaveBeenCalledWith('ogabassey.com');
    expect(element).toBeNull();
  });

  it('renders CryptoCheckoutPage for a published slug storefront', async () => {
    mockGetCachedMerchant.mockResolvedValueOnce({
      id: 'merchant-1',
      is_published: true,
      slug: 'ogabassey',
    });

    render(
      await CryptoCheckoutRoute({
        params: Promise.resolve({ slug: 'ogabassey' }),
      })
    );

    expect(mockGetCachedMerchant).toHaveBeenCalledWith('ogabassey');
    expect(screen.getByTestId('crypto-checkout-page')).toBeInTheDocument();
  });
});
