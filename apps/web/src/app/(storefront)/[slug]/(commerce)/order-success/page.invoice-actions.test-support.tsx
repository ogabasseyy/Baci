import { vi } from 'vitest';

export const mockSearchParams = vi.fn();
export const mockFetch = vi.fn();
let mockMerchant: { slug: string; country: string; payout_currency?: string } =
  { slug: 'test-store', country: 'NG' };
const mockGoogleCustomerReviews = vi.hoisted(() => vi.fn());
const mockCaptureCheckoutFunnelEventOnce = vi.hoisted(() => vi.fn());
// 04b: BNPL capture requires the paid verify verdict, not the paid row
// alone. Defaults to verified so the capture tests prove the
// verify-then-capture path; denial tests override per case.
const mockVerifyBnplSettlementProof = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => true)
);

const mockRouterPush = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockRouterPush }),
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

export const orderSuccessTestContext = {
  basePath: '/test-store',
  sessionStatus: 'guest' as 'loading' | 'authenticated' | 'guest',
};

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: () => ({
    basePath: orderSuccessTestContext.basePath,
    merchant: mockMerchant,
  }),
}));

vi.mock(
  '@/components/storefront/ogabassey/pages/checkout/hooks/use-storefront-customer-session',
  () => ({
    useStorefrontCustomerSession: () => ({
      status: orderSuccessTestContext.sessionStatus,
      isAuthenticated:
        orderSuccessTestContext.sessionStatus === 'authenticated',
      waitForResolvedAuthenticated: async () =>
        orderSuccessTestContext.sessionStatus === 'authenticated',
    }),
  })
);

vi.mock('@/components/analytics/google-customer-reviews', () => ({
  GoogleCustomerReviews: (props: unknown) => {
    mockGoogleCustomerReviews(props);
    return null;
  },
}));

vi.mock('@/lib/posthog/capture-checkout-funnel-event', () => ({
  captureCheckoutFunnelEventOnce: (...args: unknown[]) =>
    mockCaptureCheckoutFunnelEventOnce(...args),
}));

vi.mock('./verify-bnpl-settlement-proof', () => ({
  verifyBnplSettlementProof: (...args: unknown[]) =>
    mockVerifyBnplSettlementProof(...args),
}));

export function resetOrderSuccessMocks() {
  vi.clearAllMocks();
  orderSuccessTestContext.basePath = '/test-store';
  orderSuccessTestContext.sessionStatus = 'guest';
  mockSearchParams.mockReturnValue(
    new URLSearchParams({
      orderId: 'order-123',
      trackingToken: 'track-token-123',
    })
  );
  mockMerchant = { slug: 'test-store', country: 'NG' };
  mockFetch.mockResolvedValue({
    ok: true,
    json: async () => ({
      id: 'order-123',
      order_number: 'ORD-123',
      tracking_token: 'track-token-123',
      customer_email: 'buyer@example.com',
      items: [{ id: 'item-1', gtin: ' 0123456789012 ', quantity: 1 }],
      subtotal: 3500,
      shipping_cost: 0,
      total: 3500,
    }),
  });
  global.fetch = mockFetch as unknown as typeof fetch;
}
