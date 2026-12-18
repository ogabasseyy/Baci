import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MerchantData } from '@/hooks/merchant/types';
import { AccessFooterIntro } from './access-footer-intro';
import { AccessStoreReviews } from './access-store-reviews';

vi.mock('next/link', () => import('../pages/home-link.test-support'));

afterEach(() => vi.unstubAllGlobals());

describe('connected store reviews', () => {
  it('makes no request on mount and reuses the displayed reviews when reopened', async () => {
    const fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        rating: 4.7,
        totalReviews: 12,
        reviews: [],
        attributions: [],
      }),
    });
    vi.stubGlobal('fetch', fetch);
    render(<AccessStoreReviews placeId="ChIJ-test" />);
    expect(fetch).not.toHaveBeenCalled();
    const toggle = screen.getByRole('button', { name: 'Show Google reviews' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(await screen.findByText('4.7 / 5')).toBeVisible();
    fireEvent.click(toggle);
    expect(screen.getByText('4.7 / 5')).not.toBeVisible();
    fireEvent.click(toggle);
    expect(screen.getByText('4.7 / 5')).toBeVisible();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('aborts a pending request and resets the disclosure when the place changes', () => {
    const fetch = vi.fn().mockReturnValue(new Promise(() => {}));
    vi.stubGlobal('fetch', fetch);
    const view = render(<AccessStoreReviews placeId="ChIJ-first" />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Show Google reviews' })
    );
    expect(screen.getByRole('status')).toHaveTextContent(
      'Loading Google reviews'
    );
    view.rerender(<AccessStoreReviews placeId="ChIJ-second" />);
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole('button', { name: 'Show Google reviews' })
    ).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('link')).toHaveAttribute(
      'href',
      expect.stringContaining('ChIJ-second')
    );
  });

  it('uses the merchant place ID, preserves attribution and includes lower-rated feedback', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        rating: 4.6,
        totalReviews: 269,
        attributions: [],
        reviews: [
          {
            authorName: 'A customer',
            authorPhoto: 'https://lh3.googleusercontent.com/customer-photo',
            authorUrl: 'https://www.google.com/maps/contrib/1',
            rating: 3,
            text: 'Delivery could improve.',
            relativeTime: '2 weeks ago',
            timestamp: 100,
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<AccessStoreReviews placeId="ChIJ-test" />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Show Google reviews' })
    );
    expect(await screen.findByText('Delivery could improve.')).toBeVisible();
    expect(
      screen.getByRole('img', { name: 'A customer profile photo' })
    ).toHaveAttribute(
      'src',
      'https://lh3.googleusercontent.com/customer-photo'
    );
    expect(screen.getByRole('img', { name: '3 out of 5 stars' })).toBeVisible();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/google-places/reviews?placeId=ChIJ-test',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    expect(screen.getByText(/Most relevant/)).toBeVisible();
  });
  it('keeps an attributed Maps link when the API fails, without inventing ratings', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false });
    vi.stubGlobal('fetch', fetchMock);
    render(<AccessStoreReviews placeId="ChIJ-test" />);
    fireEvent.click(
      screen.getByRole('button', { name: 'Show Google reviews' })
    );
    expect(
      await screen.findByText(/Google reviews are unavailable/)
    ).toHaveAttribute('role', 'status');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(
      screen.getByRole('link', { name: 'Read reviews on Google Maps ↗' })
    ).toHaveAttribute(
      'href',
      expect.stringContaining('query_place_id=ChIJ-test')
    );
    expect(screen.queryByText(/\/ 5/)).toBeNull();
  });
  it('does not request reviews when the merchant has not enabled them', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(
      <AccessFooterIntro
        basePath="/ogabassey"
        merchant={
          {
            id: 'merchant-id',
            user_id: 'owner-id',
            business_name: 'Ogabassey',
            business_type: 'electronics',
            feature_settings: {
              google_reviews_enabled: false,
              google_place_id: 'ChIJ-test',
            },
          } satisfies MerchantData
        }
      />
    );
    expect(
      screen.queryByRole('region', { name: 'Store reviews from Google' })
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      screen.getByRole('link', { name: 'Meet your repair team ↗' })
    ).toHaveAttribute('href', '/ogabassey/repairs');
  });
});
