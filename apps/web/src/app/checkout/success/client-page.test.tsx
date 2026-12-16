import { render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SuccessPageContent } from './client-page';

const captureCheckoutPaymentCompletedMock = vi.hoisted(() => vi.fn());
const fetchWithCsrfMock = vi.hoisted(() => vi.fn());

vi.mock(
  '@/components/storefront/ogabassey/pages/checkout/capture-checkout-payment-completed',
  () => ({
    captureCheckoutPaymentCompleted: (...args: unknown[]) =>
      captureCheckoutPaymentCompletedMock(...args),
  })
);
vi.mock('@/lib/api-client', () => ({
  fetchWithCsrf: (...args: unknown[]) => fetchWithCsrfMock(...args),
}));

const merchantMock = vi.hoisted(() => ({
  merchant: { country: 'NG', slug: 'ogabassey' } as {
    country: string;
    slug?: string;
  } | null,
}));

vi.mock('@/hooks/merchant/merchant-provider', () => ({
  MerchantProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchant: () => ({ merchant: merchantMock.merchant }),
}));

vi.mock('@/components/themed', () => ({
  ThemedButton: ({ children }: { children: React.ReactNode }) => (
    <span>{children}</span>
  ),
}));

vi.mock('next/image', () => ({
  default: ({ alt, src }: { alt: string; src: string }) =>
    createElement('img', { alt, src }),
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
  }: {
    children: React.ReactNode;
    href: string;
  }) => <a href={href}>{children}</a>,
}));

describe('checkout success client page', () => {
  beforeEach(() => {
    merchantMock.merchant = { country: 'NG', slug: 'ogabassey' };
    sessionStorage.clear();
    window.history.replaceState({}, '', '/checkout/success');
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    sessionStorage.clear();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  const order = {
    order_number: 'BAC-1001',
    shipping: {
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@example.com',
      address: '1 Algorithm Lane',
      city: 'Lagos',
      state: 'LA',
    },
    items: [
      {
        id: 'item-1',
        name: 'Wireless Charger',
        price: 2000,
        quantity: 2,
        image: '/charger.jpg',
      },
    ],
    shipping_fee: 0,
  };

  it('renders a safe empty state without malformed thank-you text', () => {
    render(<SuccessPageContent />);

    expect(screen.getByText('Order Confirmed!')).toBeInTheDocument();
    expect(
      screen.queryByText(/Thank you for your purchase/i)
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Continue Shopping' })
    ).toHaveAttribute('href', '/');
  });

  it('renders order details with derived totals and zero shipping preserved', () => {
    sessionStorage.setItem('lastOrder', JSON.stringify(order));

    render(<SuccessPageContent />);

    expect(screen.getByText('Order BAC-1001')).toBeInTheDocument();
    expect(
      screen.getByText(/Thank you for your purchase, Ada/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Thank you for your purchase, Ada/i)
    ).toHaveAttribute('data-ph-block');
    expect(screen.getByText('Shipping To').closest('[data-ph-block]')).not.toBe(
      null
    );
    expect(screen.getByText(/ada@example.com/i)).toBeInTheDocument();
    expect(screen.getByText('Wireless Charger')).toBeInTheDocument();
    expect(screen.getByText('₦0.00')).toBeInTheDocument();
    expect(screen.getAllByText('₦4,000.00')).toHaveLength(3);
  });

  it('falls back to USD when merchant country is unavailable', () => {
    merchantMock.merchant = null;
    sessionStorage.setItem(
      'lastOrder',
      JSON.stringify({ ...order, shipping_fee: 5, total: 4005 })
    );

    render(<SuccessPageContent />);

    expect(screen.getAllByText('$4,000.00')).toHaveLength(2);
    expect(screen.getByText('$5.00')).toBeInTheDocument();
    expect(screen.getByText('$4,005.00')).toBeInTheDocument();
  });

  it('verifies ?reference and captures payment_completed only after completed verification', async () => {
    window.history.replaceState(
      {},
      '',
      '/checkout/success?reference=paystack-ref-1'
    );
    fetchWithCsrfMock.mockResolvedValue({
      json: async () => ({
        currency: 'NGN',
        finalizationOutcome: 'completed',
        orderId: 'order-root-1',
        orderNumber: 'BAC-1001',
        orderTotal: 4000,
        paymentMethod: 'paystack',
        status: 'success',
        success: true,
      }),
      ok: true,
    });

    render(<SuccessPageContent />);

    await waitFor(() => {
      expect(captureCheckoutPaymentCompletedMock).toHaveBeenCalledWith({
        currency: 'NGN',
        orderId: 'order-root-1',
        orderNumber: 'BAC-1001',
        paymentMethod: 'paystack',
        reference: 'paystack-ref-1',
        total: 4000,
      });
    });
  });

  it('never emits payment_completed from unverified sessionStorage or unpaid POD / cancelled verification', async () => {
    sessionStorage.setItem(
      'lastOrder',
      JSON.stringify({ ...order, order_id: 'order-pod-1' })
    );
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        json: async () => ({
          id: 'order-pod-1',
          inventory_confirmed: false,
          payment_method: 'pod',
          payment_status: 'unpaid',
          shipping_status: 'pending',
        }),
        ok: true,
      })
    );

    render(<SuccessPageContent />);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(captureCheckoutPaymentCompletedMock).not.toHaveBeenCalled();

    window.history.replaceState(
      {},
      '',
      '/checkout/success?reference=cancelled-ref-1'
    );
    fetchWithCsrfMock.mockResolvedValue({
      json: async () => ({
        finalizationOutcome: 'order_cancelled',
        orderId: 'order-cancelled-1',
        paymentMethod: 'paystack',
        status: 'success',
        success: true,
      }),
      ok: true,
    });

    render(<SuccessPageContent />);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(captureCheckoutPaymentCompletedMock).not.toHaveBeenCalled();
  });

  it('captures payment_completed via verified storefront order lookup and excludes POS orders', async () => {
    sessionStorage.setItem(
      'lastOrder',
      JSON.stringify({ ...order, order_id: 'order-tracked-1', total: 4000 })
    );
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        json: async () => ({
          currency: 'NGN',
          id: 'order-tracked-1',
          inventory_confirmed: true,
          order_number: 'BAC-1001',
          payment_method: 'credit_direct',
          payment_status: 'bnpl_approved',
          shipping_status: 'pending',
          source: 'online_store',
          total: 4000,
        }),
        ok: true,
      })
      .mockResolvedValueOnce({
        json: async () => ({
          currency: 'NGN',
          id: 'order-pos-1',
          inventory_confirmed: true,
          order_number: 'BAC-POS-1',
          payment_method: 'paystack',
          payment_status: 'paid',
          shipping_status: 'processing',
          source: 'pos',
          total: 4000,
        }),
        ok: true,
      });
    vi.stubGlobal('fetch', fetchMock);

    render(<SuccessPageContent />);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/storefront/orders/order-tracked-1?merchant_slug=ogabassey&email=ada%40example.com',
        expect.anything()
      );
      expect(captureCheckoutPaymentCompletedMock).toHaveBeenCalledWith({
        currency: 'NGN',
        orderId: 'order-tracked-1',
        orderNumber: 'BAC-1001',
        paymentMethod: 'credit_direct',
        total: 4000,
      });
    });

    captureCheckoutPaymentCompletedMock.mockClear();
    sessionStorage.setItem(
      'lastOrder',
      JSON.stringify({ ...order, order_id: 'order-pos-1', total: 4000 })
    );
    render(<SuccessPageContent />);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(captureCheckoutPaymentCompletedMock).not.toHaveBeenCalled();
  });
});
