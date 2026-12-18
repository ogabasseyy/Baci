import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getMerchantByIdentifier } from '@/lib/cached-data';

vi.mock('@/lib/cached-data', () => ({
  getMerchantByIdentifier: vi.fn(),
}));

const wishListPageClientProps = vi.fn();

vi.mock('./wishlist-client', () => ({
  WishListPageClient: (props: {
    merchantCountry: string | null;
    merchantPayoutCurrency: string | null;
  }) => {
    wishListPageClientProps(props);
    return <section aria-label="wish list">Your saved items</section>;
  },
}));

vi.mock('@/components/storefront/ogabassey/pages/saved-page', () => ({
  SavedPage: ({ accountWishlist }: { accountWishlist: React.ReactNode }) => (
    <section aria-label="Ogabassey wishlist">{accountWishlist}</section>
  ),
}));

const { WishListContent } = await import('./wishlist-content');

describe('WishListContent', () => {
  beforeEach(() => {
    vi.mocked(getMerchantByIdentifier).mockReset();
    wishListPageClientProps.mockClear();
  });

  it('passes merchant currency data to WishListPageClient', async () => {
    vi.mocked(getMerchantByIdentifier).mockResolvedValue({
      country: 'NG',
      payout_currency: 'NGN',
    } as unknown as Awaited<ReturnType<typeof getMerchantByIdentifier>>);

    const element = await WishListContent({
      params: Promise.resolve({ slug: 'ogabassey' }),
    });
    render(element);

    expect(
      screen.getByRole('region', { name: 'wish list' })
    ).toBeInTheDocument();
    expect(wishListPageClientProps).toHaveBeenCalledWith(
      expect.objectContaining({
        merchantCountry: 'NG',
        merchantPayoutCurrency: 'NGN',
      })
    );
  });

  it('uses the Ogabassey saved-items page and preserves its account wishlist', async () => {
    vi.mocked(getMerchantByIdentifier).mockResolvedValue({
      slug: 'ogabassey',
      country: 'NG',
      payout_currency: 'NGN',
    } as unknown as Awaited<ReturnType<typeof getMerchantByIdentifier>>);

    render(
      await WishListContent({ params: Promise.resolve({ slug: 'ogabassey' }) })
    );

    expect(
      screen.getByRole('region', { name: 'Ogabassey wishlist' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('region', { name: 'wish list' })
    ).toBeInTheDocument();
  });

  it('passes null country when merchant is not found', async () => {
    vi.mocked(getMerchantByIdentifier).mockResolvedValue(null);

    const element = await WishListContent({
      params: Promise.resolve({ slug: 'missing' }),
    });
    render(element);

    expect(wishListPageClientProps).toHaveBeenCalledWith(
      expect.objectContaining({
        merchantCountry: null,
        merchantPayoutCurrency: null,
      })
    );
  });
});
