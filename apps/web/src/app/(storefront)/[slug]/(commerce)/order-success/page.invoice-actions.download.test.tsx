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

describe('storefront proforma downloads', () => {
  beforeEach(resetOrderSuccessMocks);

  it('holds the download CTA while proforma artifacts are still being prepared', async () => {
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

    const preparingButton = await screen.findByRole('button', {
      name: /preparing proforma invoice pdf/i,
    });
    expect(preparingButton).toBeDisabled();
    expect(preparingButton).toHaveAttribute('aria-busy', 'true');
    expect(
      screen.queryByRole('link', { name: /download proforma invoice pdf/i })
    ).not.toBeInTheDocument();
  });

  it('shows guests a direct proforma PDF download link and the pending email notice once the virtual account is ready', async () => {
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
        virtual_account: {
          account_number: '8208771281',
          bank_name: 'Wema Bank',
          account_name: 'OGABASSEY/BUYER',
        },
      }),
    });

    render(<OrderSuccessPage />);

    expect(
      screen.getByRole('link', { name: /continue shopping/i })
    ).not.toHaveClass('bg-store-primary');

    // Anonymous guest with a valid tracking token gets a direct
    // token-authenticated proforma PDF download as soon as the DVA is
    // attached, alongside the pending email delivery notice.
    expect(
      await screen.findByText(
        /proforma invoice pdf is being prepared — we'll email it to buyer@example\.com/i
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /download proforma invoice pdf/i })
    ).toHaveAttribute(
      'href',
      '/api/storefront/orders/order-123/invoice?merchant_slug=test-store&token=track-token-123'
    );
    expect(
      screen.getByRole('link', { name: /download proforma invoice pdf/i })
    ).toHaveClass('bg-store-primary');
    expect(
      screen.getByRole('link', { name: /continue shopping/i })
    ).not.toHaveClass('bg-store-primary');
    expect(
      screen.queryByRole('link', { name: /track my order/i })
    ).not.toBeInTheDocument();
    expect(screen.getByText('#ORD-123')).toBeInTheDocument();
  });

  it('offers the direct download for authenticated proforma orders without leaking the tracking token', async () => {
    orderSuccessTestContext.sessionStatus = 'authenticated';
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
        virtual_account: {
          account_number: '8208771281',
          bank_name: 'Wema Bank',
          account_name: 'OGABASSEY/BUYER',
        },
      }),
    });

    render(<OrderSuccessPage />);

    expect(
      await screen.findByRole('link', {
        name: /download proforma invoice pdf/i,
      })
    ).toHaveAttribute(
      'href',
      '/api/storefront/account/orders/order-123/invoice?merchantSlug=test-store'
    );
    expect(screen.queryByText(/was sent to/i)).toBeNull();
  });
});
