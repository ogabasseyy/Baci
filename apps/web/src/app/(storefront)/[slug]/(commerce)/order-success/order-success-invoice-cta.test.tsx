import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { asRoute } from '@/lib/routes';
import type { StorefrontOrderData } from './fetch-storefront-order';
import { OrderSuccessInvoiceCta } from './order-success-invoice-cta';

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...rest
  }: {
    children: React.ReactNode;
    href: string;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

function paidOrder(
  overrides: Partial<StorefrontOrderData> = {}
): StorefrontOrderData {
  return {
    id: 'order-123',
    order_number: 'ORD-123',
    customer_email: 'buyer@example.com',
    payment_status: 'paid',
    payment_method: 'invoice',
    shipping_status: 'pending',
    items: [],
    subtotal: 45000,
    shipping_cost: 1500,
    total: 49875,
    ...overrides,
  };
}

describe('OrderSuccessInvoiceCta', () => {
  it('links a paid unshipped order directly at the commercial invoice', () => {
    render(
      <OrderSuccessInvoiceCta
        archiveHref={asRoute('/test-store/receipts')}
        isAuthed
        isDelivered
        isInvoice={false}
        merchantSlug="test-store"
        order={paidOrder()}
      />
    );

    expect(
      screen.getByRole('link', { name: /download commercial invoice pdf/i })
    ).toHaveAttribute(
      'href',
      '/api/storefront/account/orders/order-123/invoice?merchantSlug=test-store'
    );
  });

  it('links a paid shipped order directly at the receipt', () => {
    render(
      <OrderSuccessInvoiceCta
        archiveHref={asRoute('/test-store/receipts')}
        isAuthed
        isDelivered
        isInvoice={false}
        merchantSlug="test-store"
        order={paidOrder({ shipping_status: 'delivered' })}
      />
    );

    expect(
      screen.getByRole('link', { name: /download receipt pdf/i })
    ).toHaveAttribute(
      'href',
      '/api/storefront/account/orders/order-123/receipt?merchantSlug=test-store'
    );
  });

  it('downloads the full account proforma for signed-in unpaid orders', () => {
    render(
      <OrderSuccessInvoiceCta
        archiveHref={asRoute('/test-store/receipts')}
        isAuthed
        isDelivered
        isInvoice
        merchantSlug="test-store"
        order={paidOrder({ payment_status: 'unpaid' })}
      />
    );

    expect(
      screen.getByRole('link', { name: /download proforma invoice pdf/i })
    ).toHaveAttribute(
      'href',
      '/api/storefront/account/orders/order-123/invoice?merchantSlug=test-store'
    );
  });

  it('downloads the token-scoped proforma when the viewer is signed in to another account', () => {
    render(
      <OrderSuccessInvoiceCta
        archiveHref={asRoute('/test-store/receipts')}
        isAuthed
        isDelivered
        isInvoice
        merchantSlug="test-store"
        order={paidOrder({
          account_document_eligible: false,
          payment_status: 'unpaid',
          tracking_token: 'order-token',
        })}
      />
    );

    expect(
      screen.getByRole('link', { name: /download proforma invoice pdf/i })
    ).toHaveAttribute(
      'href',
      '/api/storefront/orders/order-123/invoice?merchant_slug=test-store&token=order-token'
    );
  });

  it('falls back to the archive when the direct document is unavailable', () => {
    render(
      <OrderSuccessInvoiceCta
        archiveHref={asRoute('/test-store/receipts')}
        isAuthed
        isDelivered
        isInvoice={false}
        merchantSlug={null}
        order={paidOrder()}
      />
    );

    expect(
      screen.getByRole('link', { name: /download commercial invoice pdf/i })
    ).toHaveAttribute('href', '/test-store/receipts');
  });

  it('holds guest proforma PDF download while artifacts are preparing and unlocks once ready', () => {
    const baseProps = {
      archiveHref: asRoute('/test-store/receipts'),
      isAuthed: false,
      isInvoice: true,
      merchantSlug: 'test-store',
      order: paidOrder({
        payment_status: 'unpaid',
        tracking_token: 'track-token-123',
      }),
    };

    const { rerender } = render(
      <OrderSuccessInvoiceCta {...baseProps} isDelivered={false} />
    );

    const preparingBtn = screen.getByRole('button', {
      name: /preparing proforma invoice pdf/i,
    });
    expect(preparingBtn).toBeDisabled();
    expect(preparingBtn).toHaveAttribute('aria-busy', 'true');
    expect(
      screen.queryByRole('link', { name: /download proforma invoice pdf/i })
    ).toBeNull();
    expect(
      screen.getByText(
        /proforma invoice pdf is being prepared — we'll email it to buyer@example\.com/i
      )
    ).toBeInTheDocument();

    // Unlocks as soon as a Paystack DVA / virtual account attaches
    rerender(
      <OrderSuccessInvoiceCta
        {...baseProps}
        isDelivered={false}
        order={paidOrder({
          payment_status: 'unpaid',
          tracking_token: 'track-token-123',
          virtual_account: {
            account_name: 'OGABASSEY/BUYER',
            account_number: '8208771281',
            bank_name: 'Wema Bank',
          },
        })}
      />
    );
    expect(
      screen.getByRole('link', { name: /download proforma invoice pdf/i })
    ).toHaveAttribute(
      'href',
      '/api/storefront/orders/order-123/invoice?merchant_slug=test-store&token=track-token-123'
    );

    // Also unlocks if polling exhausts without delivery so a stalled email never locks out fallback PDF
    rerender(
      <OrderSuccessInvoiceCta
        {...baseProps}
        isDelivered={false}
        isPreparationExhausted
      />
    );
    expect(
      screen.getByRole('link', { name: /download proforma invoice pdf/i })
    ).toHaveAttribute(
      'href',
      '/api/storefront/orders/order-123/invoice?merchant_slug=test-store&token=track-token-123'
    );
  });

  it('gives guests the pending action without a download link when no tracking token is present', () => {
    render(
      <OrderSuccessInvoiceCta
        archiveHref={asRoute('/test-store/receipts')}
        isAuthed={false}
        isDelivered={false}
        isInvoice
        merchantSlug="test-store"
        order={paidOrder({ payment_status: 'unpaid' })}
      />
    );

    // Delivery runs in after(), after the first lookup: no false "sent".
    expect(
      screen.getByText(
        /proforma invoice pdf is being prepared — we'll email it to buyer@example\.com/i
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /download/i })).toBeNull();
  });

  it('gives guests the sent action once delivery lands', () => {
    render(
      <OrderSuccessInvoiceCta
        archiveHref={asRoute('/test-store/receipts')}
        isAuthed={false}
        isDelivered
        isInvoice
        merchantSlug="test-store"
        order={paidOrder({ payment_status: 'unpaid' })}
      />
    );

    expect(
      screen.getByText(/proforma invoice pdf was sent to buyer@example\.com/i)
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /download/i })).toBeNull();
  });
});
