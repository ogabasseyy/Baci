import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OrderSuccessContent as OrderSuccessPage } from './order-success-content';

const mockSearchParams = vi.fn();
const mockFetch = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/order-success',
  useSearchParams: () => mockSearchParams(),
}));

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

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: () => ({
    basePath: '/test-store',
    merchant: { slug: 'test-store', country: 'NG' },
  }),
}));

let mockCustomerSessionStatus: 'loading' | 'authenticated' | 'guest' = 'guest';

vi.mock(
  '@/components/storefront/ogabassey/pages/checkout/hooks/use-storefront-customer-session',
  () => ({
    useStorefrontCustomerSession: () => ({
      status: mockCustomerSessionStatus,
      isAuthenticated: mockCustomerSessionStatus === 'authenticated',
      waitForResolvedAuthenticated: async () =>
        mockCustomerSessionStatus === 'authenticated',
    }),
  })
);

vi.mock('@/components/analytics/google-customer-reviews', () => ({
  GoogleCustomerReviews: () => null,
}));

vi.mock('@/lib/posthog/capture-checkout-funnel-event', () => ({
  captureCheckoutFunnelEventOnce: vi.fn(),
}));

vi.mock('./verify-bnpl-settlement-proof', () => ({
  verifyBnplSettlementProof: vi.fn(async () => true),
}));

describe('storefront order success expired-link recovery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCustomerSessionStatus = 'guest';
    global.fetch = mockFetch as unknown as typeof fetch;
  });

  it('shows expired-link recovery with Track My Order (not Return to Checkout or invoice notice) for tokenless guest invoice URL', async () => {
    mockSearchParams.mockReturnValue(
      new URLSearchParams({ orderId: 'order-123', type: 'invoice' })
    );
    mockFetch.mockResolvedValue({ ok: false, status: 401 });

    render(<OrderSuccessPage />);

    expect(
      await screen.findByRole('heading', { name: /confirmation link expired/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /track my order/i })
    ).toHaveAttribute('href', '/test-store/track-order');
    expect(
      screen.queryByRole('link', { name: /return to checkout/i })
    ).toBeNull();
    expect(
      screen.queryByText(/proforma invoice pdf is being prepared/i)
    ).toBeNull();
  });

  it('routes signed-in shoppers to View My Orders on an expired tokenless link', async () => {
    mockCustomerSessionStatus = 'authenticated';
    mockSearchParams.mockReturnValue(
      new URLSearchParams({ orderId: 'order-123', type: 'invoice' })
    );
    mockFetch.mockResolvedValue({ ok: false, status: 404 });

    render(<OrderSuccessPage />);

    expect(
      await screen.findByRole('heading', { name: /confirmation link expired/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /view my orders/i })
    ).toHaveAttribute('href', '/test-store/account/orders');
    expect(
      screen.queryByRole('link', { name: /return to checkout/i })
    ).toBeNull();
  });
});
