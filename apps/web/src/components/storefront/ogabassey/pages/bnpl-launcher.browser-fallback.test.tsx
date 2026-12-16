// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BnplLauncher } from './bnpl-launcher';

const mockPush = vi.fn();
const mockSearchParams = vi.fn();
const mockOpenCreditDirectCheckout = vi.fn();
const mockLoadCreditDirectScript = vi.fn(() => Promise.resolve());
const mockApiPost = vi.fn();

interface TestReactNativeWebViewWindow extends Window {
  ReactNativeWebView?: {
    postMessage: (message: string) => void;
  };
}

vi.mock('next/navigation', () => ({
  useRouter: vi.fn(() => ({ push: mockPush })),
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
  useCartSafe: () => ({ clearCart: vi.fn() }),
}));

vi.mock('@/lib/credit-direct-client', () => ({
  openCreditDirectCheckout: (...args: unknown[]) =>
    mockOpenCreditDirectCheckout(...args),
}));

vi.mock('@/lib/credit-direct-script-loader', () => ({
  loadCreditDirectScript: () => mockLoadCreditDirectScript(),
}));

vi.mock('@/lib/credpal', () => ({
  openCredPalCheckout: vi.fn(),
  getCredPalKey: vi.fn(() => 'credpal_test_key'),
}));

vi.mock('@/lib/api-client', () => ({
  apiPost: (...args: unknown[]) => mockApiPost(...args),
  fetchWithCsrf: (input: RequestInfo | URL, init?: RequestInit) =>
    fetch(input, init),
}));

vi.mock('@/lib/posthog/capture-checkout-funnel-event', () => ({
  captureCheckoutFunnelEventOnce: vi.fn(),
}));

vi.mock('@/lib/posthog/capture-client-event', () => ({
  captureClientEvent: vi.fn(),
}));

describe('BnplLauncher native browser fallback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState({}, '', '/checkout/bnpl');
    window.sessionStorage.clear();
    window.localStorage.clear();
    Reflect.deleteProperty(window, 'ReactNativeWebView');
    mockSearchParams.mockReturnValue(
      new URLSearchParams({
        orderId: 'order-1',
        gateway: 'credit_direct',
        merchant_slug: 'test-store',
        trackingToken: 'tok-123',
      })
    );
    mockApiPost.mockResolvedValue({ success: true });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          id: 'order-1',
          tracking_token: 'track-order-token',
          total: 1000,
          customer_email: 'customer@example.com',
          customer_phone: '08012345678',
          customer_name: 'John Doe',
          items: [
            {
              product_id: 'product-1',
              name: 'Capsule',
              price: 1000,
              quantity: 1,
            },
          ],
        }),
      })
    );
  });

  it('offers Continue in Browser inside native WebView when Credit Direct script fails to load and posts allowlisted bridge event', async () => {
    const postMessage = vi.fn();
    (window as TestReactNativeWebViewWindow).ReactNativeWebView = {
      postMessage,
    };
    mockOpenCreditDirectCheckout.mockImplementation(({ onError }) => {
      onError('Failed to load Credit Direct script');
      return Promise.resolve();
    });

    render(<BnplLauncher />);

    expect(
      await screen.findByText('Failed to load Credit Direct script')
    ).toBeInTheDocument();
    const continueButton = screen.getByRole('button', {
      name: 'Continue in Browser',
    });
    expect(continueButton).toBeInTheDocument();

    fireEvent.click(continueButton);

    expect(postMessage).toHaveBeenCalledWith(
      JSON.stringify({
        gateway: 'credit_direct',
        orderId: 'order-1',
        type: 'bnpl_open_external_browser',
      })
    );
  });

  it('hides Continue in Browser on normal web browsers and for non-script-load errors in native WebView', async () => {
    mockOpenCreditDirectCheckout.mockImplementationOnce(({ onError }) => {
      onError('Failed to load Credit Direct script');
      return Promise.resolve();
    });

    const { unmount } = render(<BnplLauncher />);

    expect(
      await screen.findByText('Failed to load Credit Direct script')
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Continue in Browser' })
    ).not.toBeInTheDocument();

    unmount();

    (window as TestReactNativeWebViewWindow).ReactNativeWebView = {
      postMessage: vi.fn(),
    };
    mockOpenCreditDirectCheckout.mockImplementationOnce(({ onError }) => {
      onError('Failed to initialize Credit Direct');
      return Promise.resolve();
    });

    render(<BnplLauncher />);

    expect(
      await screen.findByText('Failed to initialize Credit Direct')
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Continue in Browser' })
    ).not.toBeInTheDocument();
  });
});
