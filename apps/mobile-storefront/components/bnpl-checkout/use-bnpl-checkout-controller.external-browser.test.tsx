import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';
import { router } from 'expo-router';
import { AppState } from 'react-native';
import { openInAppBrowser } from '@/lib/open-in-app-browser';
import {
  trackCheckoutPaymentCompletedOnce,
  trackCheckoutPaymentStarted,
} from '@/services/analytics';
import { useBNPLCheckoutController } from './use-bnpl-checkout-controller';

jest.mock('@/lib/open-in-app-browser', () => ({
  openInAppBrowser: jest.fn(async () => ({ type: 'opened' })),
}));

jest.mock('@/services/analytics', () => ({
  trackCheckoutPaymentCompletedOnce: jest.fn(async () => true),
  trackCheckoutPaymentFailed: jest.fn(),
  trackCheckoutPaymentStarted: jest.fn(async () => undefined),
}));

const mockClearCart = jest.fn();
let mockRouteParams: Record<string, string> = {};

const renderControllerHook = () =>
  renderHook(() =>
    useBNPLCheckoutController({
      apiBaseUrl: 'https://usebaci.com',
      params: mockRouteParams,
    })
  );

jest.mock('expo-router', () => ({
  router: { back: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => mockRouteParams,
}));

jest.mock('@/components/useColorScheme', () => ({
  useColorScheme: () => 'light',
}));

jest.mock('@/stores/cart-store', () => ({
  useCartStore: Object.assign(
    (selector: (state: { clearCart: () => void }) => unknown) =>
      selector({ clearCart: mockClearCart }),
    { getState: () => ({ items: [] }) }
  ),
}));

describe('useBNPLCheckoutController external browser handoff', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    mockRouteParams = {
      amount: '250000',
      gateway: 'credit_direct',
      merchantSlug: 'ogabassey',
      orderId: 'order-123',
      trackingToken: 'track-token-123',
    };
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('opens only trusted local checkoutUrl when WebView posts bnpl_open_external_browser and settles on Android return', async () => {
    jest.useFakeTimers();
    const appStateListeners: Array<(state: string) => void> = [];
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        appStateListeners.push(listener as (state: string) => void);
        return { remove: jest.fn() };
      });
    const fetchMock = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        order: {
          id: 'order-123',
          payment_status: 'bnpl_approved',
          shipping_status: 'processing',
          inventory_confirmed: true,
          total: 250000,
        },
      }),
    }));
    global.fetch = fetchMock as unknown as typeof fetch;

    const { result } = renderControllerHook();

    await act(async () => {
      result.current.handleWebViewMessage({
        nativeEvent: {
          data: JSON.stringify({
            type: 'bnpl_open_external_browser',
            gateway: 'credit_direct',
            orderId: 'order-123',
            url: 'https://evil.example/phish',
          }),
        },
      });
    });

    expect(openInAppBrowser).toHaveBeenCalledTimes(1);
    const openedUrl = new URL(
      String(jest.mocked(openInAppBrowser).mock.calls[0]?.[0])
    );
    const expectedUrl = new URL(result.current.bnplUrl);
    expectedUrl.searchParams.set('attribution', 'native');
    expect(openedUrl.toString()).toBe(expectedUrl.toString());
    expect(jest.mocked(openInAppBrowser).mock.calls[0]?.[0]).not.toContain(
      'evil.example'
    );
    expect(result.current.isExternalBrowserActive).toBe(true);

    await act(async () => {
      appStateListeners.at(-1)?.('background');
      appStateListeners.at(-1)?.('active');
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://usebaci.com/api/storefront/orders/order-123?merchant_slug=ogabassey&token=track-token-123',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    expect(result.current.status).toBe('success');
    expect(trackCheckoutPaymentStarted).toHaveBeenCalledTimes(1);
    expect(trackCheckoutPaymentStarted).toHaveBeenCalledWith({
      orderId: 'order-123',
      paymentMethod: 'credit_direct',
      value: 250000,
    });
    expect(trackCheckoutPaymentCompletedOnce).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: 'order-123',
        paymentMethod: 'credit_direct',
        value: 250000,
      })
    );
    expect(mockClearCart).toHaveBeenCalledTimes(1);

    act(() => {
      jest.advanceTimersByTime(1000);
    });

    expect(router.replace).toHaveBeenCalledWith({
      pathname: '/order-success',
      params: {
        orderId: 'order-123',
        paymentConfirmed: 'true',
        paymentMethod: 'credit_direct',
        trackingToken: 'track-token-123',
      },
    });
  });

  it('ignores mismatched bridge messages and non-credit-direct gateways', async () => {
    const { result } = renderControllerHook();

    await act(async () => {
      result.current.handleWebViewMessage({
        nativeEvent: {
          data: JSON.stringify({
            type: 'bnpl_open_external_browser',
            gateway: 'credit_direct',
            orderId: 'order-other',
          }),
        },
      });
      result.current.handleWebViewMessage({
        nativeEvent: {
          data: JSON.stringify({
            type: 'bnpl_open_external_browser',
            gateway: 'klump',
            orderId: 'order-123',
          }),
        },
      });
      result.current.handleWebViewMessage({
        nativeEvent: {
          data: JSON.stringify({
            type: 'bnpl_open_external_browser',
          }),
        },
      });
      result.current.handleWebViewMessage({
        nativeEvent: {
          data: JSON.stringify({
            type: 'bnpl_open_external_browser',
            gateway: 'credit_direct',
          }),
        },
      });
    });

    expect(openInAppBrowser).not.toHaveBeenCalled();

    mockRouteParams = { ...mockRouteParams, gateway: 'klump' };
    const { result: klumpResult } = renderControllerHook();

    await act(async () => {
      await klumpResult.current.handleOpenExternalBrowser();
    });

    expect(klumpResult.current.canContinueInBrowser).toBe(false);
    expect(openInAppBrowser).not.toHaveBeenCalled();
  });

  it('keeps handoff active with pending notice and supports manual status verification on early browser close', async () => {
    jest
      .mocked(openInAppBrowser)
      .mockResolvedValueOnce({ type: 'cancel' as never });
    global.fetch = jest
      .fn<() => Promise<{ ok: boolean; json: () => Promise<unknown> }>>()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          order: {
            id: 'order-123',
            payment_status: 'bnpl_pending',
            shipping_status: 'pending',
            inventory_confirmed: false,
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          order: {
            id: 'order-123',
            payment_status: 'paid',
            shipping_status: 'processing',
            inventory_confirmed: true,
            total: 250000,
          },
        }),
      }) as unknown as typeof fetch;

    const { result } = renderControllerHook();

    await act(async () => {
      await result.current.handleOpenExternalBrowser();
    });

    expect(result.current.isExternalBrowserActive).toBe(true);
    expect(result.current.externalBrowserNotice).toMatch(/pending/i);

    await act(async () => {
      await result.current.handleCheckExternalBrowserStatus();
    });

    expect(result.current.status).toBe('success');
    expect(mockClearCart).toHaveBeenCalledTimes(1);
  });

  it('surfaces a clear error when launching the device browser fails', async () => {
    jest
      .mocked(openInAppBrowser)
      .mockRejectedValueOnce(new Error('No Android Custom Tabs browser found'));
    const { result } = renderControllerHook();

    await act(async () => {
      await result.current.handleOpenExternalBrowser();
    });

    expect(result.current.isExternalBrowserActive).toBe(false);
    expect(result.current.status).toBe('error');
    expect(result.current.errorMessage).toMatch(
      /unable to open your device browser/i
    );
  });
});
