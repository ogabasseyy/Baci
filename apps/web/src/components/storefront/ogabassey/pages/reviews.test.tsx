import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchMock = vi.fn();
const rpc = vi.fn();
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ rpc }),
}));

vi.stubGlobal('fetch', fetchMock);

const useCustomerAuthMock = vi.fn();

vi.mock('@/contexts/customer-auth-context', () => ({
  useCustomerAuth: () => useCustomerAuthMock(),
}));

const useMerchantSafeMock = vi.fn();

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: () => useMerchantSafeMock(),
}));

vi.mock('@/components/storefront/cdn-format-image', () => ({
  CdnFormatImage: (props: Record<string, unknown>) => (
    <img src={String(props.src ?? '')} alt={String(props.alt ?? '')} />
  ),
}));

import { OgabasseyV2Reviews } from './reviews';

describe('OgabasseyV2Reviews', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    rpc.mockReset();
    useCustomerAuthMock.mockReset();
    useMerchantSafeMock.mockReset();
  });

  it('renders the empty review tabs immediately without fetching when unauthenticated', () => {
    useCustomerAuthMock.mockReturnValue({
      customer: null,
      isAuthenticated: false,
    });
    useMerchantSafeMock.mockReturnValue({
      merchant: { id: 'merchant-1', slug: 'test-store' },
    });

    render(<OgabasseyV2Reviews />);

    expect(screen.getByText('My Reviews')).toBeInTheDocument();
    expect(screen.getByText('No Pending Reviews')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps a failed review open for retry and submits the catalog product ID', async () => {
    useCustomerAuthMock.mockReturnValue({
      customer: {
        id: 'buyer-1',
        email: 'jane@example.com',
        first_name: 'Jane',
      },
      isAuthenticated: true,
    });
    useMerchantSafeMock.mockReturnValue({
      merchant: { id: 'merchant-1', slug: 'test-store' },
    });
    rpc
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'retry' } })
      .mockResolvedValueOnce({
        data: {
          id: 'review-1',
          product_id: 'product-1',
          rating: 4,
          status: 'pending',
          created_at: '2026-04-02T00:00:00.000Z',
        },
        error: null,
      });
    fetchMock.mockImplementation((url: string) => {
      if (url.startsWith('/api/storefront/orders')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              orders: [
                {
                  id: 'order-1',
                  created_at: '2026-04-01T00:00:00.000Z',
                  shipping_status: 'delivered',
                  payment_status: 'paid',
                  items: [
                    {
                      id: 'item-1',
                      product_id: 'product-1',
                      name: 'iPhone 15 Pro',
                      image: '/iphone.jpg',
                      price: 125000,
                    },
                  ],
                },
              ],
            }),
        });
      }
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ reviews: [] }),
      });
    });

    render(<OgabasseyV2Reviews />);

    // Loader renders while the fetch for the current session is unsettled.
    expect(screen.queryByText('My Reviews')).not.toBeInTheDocument();

    expect(await screen.findByText('iPhone 15 Pro')).toBeInTheDocument();
    expect(screen.getByText('To Review (1)')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Rate Now' })
    ).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'iPhone 15 Pro' })).toHaveAttribute(
      'src',
      '/iphone.jpg'
    );

    const rateButton = screen.getByRole('button', { name: 'Rate Now' });
    fireEvent.click(rateButton);
    const dialog = screen.getByRole('dialog', { name: 'iPhone 15 Pro' });
    const submit = within(dialog).getByRole('button', {
      name: 'Submit Review',
    });
    expect(submit).toBeDisabled();

    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Rate 4 out of 5 stars' })
    );
    fireEvent.click(submit);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Try again'
    );
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Submit Review' })
    );

    await waitFor(() => {
      expect(rpc).toHaveBeenCalledWith('rate_delivered_product', {
        p_merchant_id: 'merchant-1',
        p_customer_id: 'buyer-1',
        p_product_id: 'product-1',
        p_rating: 4,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(
      await screen.findByRole('img', { name: '4 out of 5 stars' })
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'History (1)' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  it('excludes already-reviewed products from the pending list', async () => {
    useCustomerAuthMock.mockReturnValue({
      customer: {
        id: 'buyer-1',
        email: 'jane@example.com',
        first_name: 'Jane',
      },
      isAuthenticated: true,
    });
    useMerchantSafeMock.mockReturnValue({
      merchant: { id: 'merchant-1', slug: 'test-store' },
    });
    rpc.mockResolvedValueOnce({
      data: [
        {
          id: 'review-1',
          product_id: 'product-1',
          rating: 5,
          status: 'pending',
          created_at: '2026-04-02T00:00:00.000Z',
        },
      ],
      error: null,
    });
    fetchMock.mockImplementation((url: string) => {
      if (url.startsWith('/api/storefront/orders')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              orders: [
                {
                  id: 'order-1',
                  created_at: '2026-04-01T00:00:00.000Z',
                  shipping_status: 'delivered',
                  payment_status: 'paid',
                  items: [
                    {
                      id: 'item-1',
                      product_id: 'product-1',
                      name: 'iPhone 15 Pro',
                      image: '/iphone.jpg',
                      price: 125000,
                    },
                  ],
                },
              ],
            }),
        });
      }
      throw new Error('Unexpected request');
    });

    const view = render(<OgabasseyV2Reviews />);

    expect(await screen.findByText('To Review (0)')).toBeInTheDocument();
    expect(screen.getByText('History (1)')).toBeInTheDocument();
    expect(screen.getByText('No Pending Reviews')).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledWith('my_storefront_ratings', {
      p_merchant_id: 'merchant-1',
      p_customer_id: 'buyer-1',
    });
    fireEvent.click(screen.getByText('History (1)'));
    expect(screen.getByText('pending')).toBeInTheDocument();
    expect(screen.getByText('iPhone 15 Pro')).toBeInTheDocument();
    useCustomerAuthMock.mockReturnValue({
      customer: null,
      isAuthenticated: false,
    });
    view.rerender(<OgabasseyV2Reviews />);
    expect(screen.queryByText('iPhone 15 Pro')).not.toBeInTheDocument();
  });

  it('clears a public-form duplicate on submit and reload without showing a private receipt', async () => {
    useCustomerAuthMock.mockReturnValue({
      customer: { id: 'buyer-1' },
      isAuthenticated: true,
    });
    useMerchantSafeMock.mockReturnValue({
      merchant: { id: 'merchant-1', slug: 'test-store' },
    });
    const blocked = { product_id: 'product-1', already_reviewed: true };
    rpc
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: blocked, error: null })
      .mockResolvedValueOnce({ data: [blocked], error: null });
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        Response.json({
          orders: [
            {
              id: 'order-1',
              created_at: '2026-04-01',
              shipping_status: 'delivered',
              payment_status: 'paid',
              items: [{ id: 'item', product_id: 'product-1', name: 'Phone' }],
            },
          ],
        })
      )
    );
    const view = render(<OgabasseyV2Reviews />);
    fireEvent.click(await screen.findByRole('button', { name: 'Rate Now' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Rate 4 out of 5 stars' })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Submit Review' }));
    expect(await screen.findByText('To Review (0)')).toBeInTheDocument();
    expect(screen.getByText('History (0)')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    view.unmount();
    render(<OgabasseyV2Reviews />);
    expect(await screen.findByText('To Review (0)')).toBeInTheDocument();
    expect(screen.getByText('History (0)')).toBeInTheDocument();
    expect(screen.queryByText('Rate Now')).not.toBeInTheDocument();
  });
});
