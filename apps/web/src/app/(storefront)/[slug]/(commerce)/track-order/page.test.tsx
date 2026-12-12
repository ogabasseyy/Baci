import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockUseParams = vi.fn();
const mockUseSearchParams = vi.fn();
const mockUseMerchant = vi.fn();

vi.mock('next/navigation', () => ({
  useParams: () => mockUseParams(),
  usePathname: () => '/track-order',
  useSearchParams: () => mockUseSearchParams(),
}));

vi.mock('@/hooks/merchant', () => ({
  useMerchant: () => mockUseMerchant(),
}));

import TrackOrderPage from './page';

function trackingResponse(status: string, paymentStatus: string) {
  return Response.json({
    order: {
      id: 'ord-1',
      order_number: 'ORD-1',
      status,
      payment_status: paymentStatus,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
      subtotal: 1000,
      shipping_cost: 0,
      discount_amount: 0,
      total: 1000,
      currency: 'NGN',
    },
    customer: { name: 'Ada', email: 'ada@example.com', phone: '0800' },
    shipping_address: {
      address: '1 Main',
      city: 'Lagos',
      state: 'LA',
      country: 'NG',
    },
    items: [],
    timeline: [],
    shipping_tracking: null,
    estimated_delivery: null,
    merchant: { name: 'Shop' },
  });
}

describe('TrackOrderPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseParams.mockReturnValue({ slug: 'shop.localhost' });
    mockUseSearchParams.mockReturnValue(new URLSearchParams('token=tok-123'));
    mockUseMerchant.mockReturnValue({ merchant: { slug: 'shop' } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('submits the resolved merchant slug rather than a subdomain hostname on token lookups', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(trackingResponse('pending', 'paid'));
    vi.stubGlobal('fetch', fetchMock);

    render(<TrackOrderPage />);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    const requestedUrl = String(fetchMock.mock.calls[0]?.[0]);
    expect(requestedUrl).toContain('merchant_slug=shop');
    expect(requestedUrl).not.toContain('shop.localhost');
  });

  it.each([
    ['awaiting_payment', 'unpaid', 'Awaiting payment'],
    ['payment_failed', 'failed', 'Payment failed'],
  ])('shows %s without advancing delivery progress', async (status, payment, label) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(trackingResponse(status, payment))
    );

    render(<TrackOrderPage />);

    expect(await screen.findByRole('status', { name: label })).toBeVisible();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });
});
