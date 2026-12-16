import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReviewsSection } from './reviews-section';

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

const PRODUCT_ID = '11111111-1111-4111-8111-111111111111';
const ORDER_ID = '22222222-2222-4222-8222-222222222222';

describe('ReviewsSection', () => {
  const originalUrl = window.location.href;

  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    window.history.replaceState({}, '', '/smartphones/iphone-13');
  });

  afterEach(() => {
    window.history.replaceState({}, '', originalUrl);
  });

  it('fetches product reviews using camelCase productId and renders stats + review cards', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          reviews: [
            {
              id: 'rev-1',
              customer_name: 'Ada Buyer',
              rating: 5,
              title: 'Genuine iPhone',
              body: 'Battery health 100%.',
              verified_purchase: true,
              helpful_count: 2,
              created_at: '2026-06-01T00:00:00.000Z',
            },
          ],
          stats: {
            averageRating: 5,
            reviewCount: 1,
            distribution: { '5': 1, '4': 0, '3': 0, '2': 0, '1': 0 },
          },
          pagination: { hasMore: false },
        }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<ReviewsSection productId={PRODUCT_ID} productName="iPhone 13" />);

    expect(await screen.findByText('Genuine iPhone')).toBeInTheDocument();
    expect(screen.getByText('Verified Purchase')).toBeInTheDocument();
    expect(screen.getByText('5.0')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/reviews?productId=${PRODUCT_ID}&sort=newest&limit=10&offset=0`
    );
  });

  it('auto-opens the review form and scrolls #reviews into view on ?review=1&order=<uuid>#reviews deep links', async () => {
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;

    const reviewToken = 'c'.repeat(64);
    window.history.replaceState(
      {},
      '',
      `/smartphones/iphone-13?review=1&order=${ORDER_ID}&rt=${reviewToken}#reviews`
    );

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            reviews: [],
            stats: {
              averageRating: 0,
              reviewCount: 0,
              distribution: { '5': 0, '4': 0, '3': 0, '2': 0, '1': 0 },
            },
            pagination: { hasMore: false },
          }),
      })
    );

    render(<ReviewsSection productId={PRODUCT_ID} productName="iPhone 13" />);

    await waitFor(() => {
      expect(
        screen.getByText('Share your experience with iPhone 13')
      ).toBeInTheDocument();
    });
    expect(scrollIntoViewMock).toHaveBeenCalled();
    expect(document.getElementById('reviews')).not.toBeNull();
  });
});
