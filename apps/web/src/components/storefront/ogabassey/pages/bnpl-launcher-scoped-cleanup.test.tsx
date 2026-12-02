import { render, waitFor } from '@testing-library/react';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BnplLauncher } from './bnpl-launcher';
import { recordScopedCheckoutOrderCleanup } from './checkout/pod-checkout-subset';

const mockClearCart = vi.hoisted(() => vi.fn());
const mockRemoveFromCart = vi.hoisted(() => vi.fn());
const mockPush = vi.fn();
const mockRouter = { push: mockPush };
const mockSearchParams = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: vi.fn(() => mockRouter),
  usePathname: vi.fn(() => '/checkout/bnpl'),
  useSearchParams: vi.fn(() => mockSearchParams()),
}));

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: vi.fn(() => ({
    merchant: { slug: 'test-store' },
    loading: false,
  })),
}));

vi.mock('@/hooks/cart', () => ({
  useCartSafe: () => ({
    clearCart: mockClearCart,
    removeFromCart: mockRemoveFromCart,
    sharedCartEnabled: false,
  }),
}));

vi.mock('@/lib/posthog/capture-checkout-funnel-event', () => ({
  captureCheckoutFunnelEventOnce: vi.fn(),
}));

vi.mock('@/lib/posthog/capture-client-event', () => ({
  captureClientEvent: vi.fn(),
}));

describe('BnplLauncher scoped order cart cleanup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState({}, '', '/checkout/bnpl');
    mockSearchParams.mockReturnValue(
      new URLSearchParams({
        orderId: 'order-bnpl-subset',
        gateway: 'credit_direct',
        merchant_slug: 'test-store',
        trackingToken: 'tok-bnpl-1',
        creditDirectCompletion: 'cd-ref-1',
      })
    );
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          id: 'order-bnpl-subset',
          payment_status: 'paid',
          inventory_confirmed: true,
          shipping_status: 'processing',
          total: 500000,
          currency: 'NGN',
          tracking_token: 'tok-bnpl-1',
        }),
      })
    );
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it('removes only recorded subset lines on confirmed Credit Direct completion without wiping remaining cart items', async () => {
    recordScopedCheckoutOrderCleanup(
      ['order-bnpl-subset', 'cd-ref-1'],
      ['line-prepaid-1'],
      true
    );

    render(<BnplLauncher />);

    await waitFor(() => {
      expect(mockRemoveFromCart).toHaveBeenCalledWith('line-prepaid-1');
    });

    expect(mockClearCart).not.toHaveBeenCalled();
    expect(mockPush).toHaveBeenCalledWith(
      expect.stringContaining('/order-success?')
    );
  });
});
