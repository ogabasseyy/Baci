import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  mockFetch,
  mockSearchParams,
  orderSuccessTestContext,
  resetOrderSuccessMocks,
} from './page.invoice-actions.test-support';

const { OrderSuccessContent: OrderSuccessPage } = await import(
  './order-success-content'
);

describe('storefront order success invoice actions', () => {
  beforeEach(resetOrderSuccessMocks);

  it('links Continue Shopping to "/" on custom domains where basePath is empty', async () => {
    orderSuccessTestContext.basePath = '';
    render(<OrderSuccessPage />);

    expect(
      await screen.findByRole('link', { name: /continue shopping/i })
    ).toHaveAttribute('href', '/');
  });

  it('suppresses invoice actions for cancelled orders', async () => {
    mockSearchParams.mockReturnValue(
      new URLSearchParams({
        orderId: 'order-123',
        type: 'invoice',
        trackingToken: 'track-token-123',
      })
    );
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        id: 'order-123',
        order_number: 'ORD-123',
        tracking_token: 'track-token-123',
        customer_email: 'buyer@example.com',
        items: [],
        subtotal: 45000,
        shipping_cost: 1500,
        total: 49875,
        payment_method: 'invoice',
        payment_status: 'cancelled',
      }),
    });

    render(<OrderSuccessPage />);

    // Terminal and non-payable: neither the proforma email action nor the
    // commercial download may render.
    expect(
      await screen.findByRole('heading', { name: /order confirmed!/i })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: /download .* invoice pdf/i })
    ).toBeNull();
    expect(screen.queryByText(/was sent to/i)).toBeNull();
    expect(screen.queryByText(/being prepared/i)).toBeNull();
  });

  it('shows guests the sent invoice action once delivery lands', async () => {
    mockSearchParams.mockReturnValue(
      new URLSearchParams({
        orderId: 'order-123',
        type: 'invoice',
        trackingToken: 'track-token-123',
      })
    );
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        id: 'order-123',
        order_number: 'ORD-123',
        tracking_token: 'track-token-123',
        customer_email: 'buyer@example.com',
        items: [],
        subtotal: 45000,
        shipping_cost: 1500,
        total: 49875,
        payment_method: 'invoice',
        payment_status: 'unpaid',
        notification_delivered: true,
      }),
    });

    render(<OrderSuccessPage />);

    expect(
      await screen.findByText(
        /proforma invoice pdf was sent to buyer@example\.com/i
      )
    ).toBeInTheDocument();
  });

  it('renders no invoice action while the customer session resolves', async () => {
    orderSuccessTestContext.sessionStatus = 'loading';
    mockSearchParams.mockReturnValue(
      new URLSearchParams({
        orderId: 'order-123',
        type: 'invoice',
        trackingToken: 'track-token-123',
      })
    );
    mockFetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        id: 'order-123',
        order_number: 'ORD-123',
        tracking_token: 'track-token-123',
        customer_email: 'buyer@example.com',
        items: [],
        subtotal: 45000,
        shipping_cost: 1500,
        total: 49875,
        payment_method: 'invoice',
        payment_status: 'unpaid',
      }),
    });

    render(<OrderSuccessPage />);

    // Neither the download link nor the guest email notice may flash for
    // the wrong audience while auth is unresolved.
    await screen.findByText(/fetching your order summary/i);
    expect(
      screen.queryByRole('link', { name: /download proforma invoice pdf/i })
    ).toBeNull();
    expect(screen.queryByText(/was sent to/i)).toBeNull();
  });
});
