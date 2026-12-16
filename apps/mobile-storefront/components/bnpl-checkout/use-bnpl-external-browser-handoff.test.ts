import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { act, renderHook } from '@testing-library/react-native';
import { useRef } from 'react';
import { AppState } from 'react-native';
import { openInAppBrowser } from '@/lib/open-in-app-browser';
import {
  trackCheckoutPaymentCompletedOnce,
  trackCheckoutPaymentStarted,
} from '@/services/analytics';
import { BNPL_ORDER_CANCELLED_MESSAGE } from './bnpl-checkout.helpers';
import type { BNPLCheckoutStatus } from './use-bnpl-checkout-controller';
import { useBNPLExternalBrowserHandoff } from './use-bnpl-external-browser-handoff';

jest.mock('@/lib/open-in-app-browser', () => ({
  openInAppBrowser: jest.fn(async () => ({ type: 'opened' })),
}));

jest.mock('@/services/analytics', () => ({
  trackCheckoutPaymentCompletedOnce: jest.fn(async () => true),
  trackCheckoutPaymentStarted: jest.fn(async () => undefined),
}));

describe('useBNPLExternalBrowserHandoff', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  function renderHandoffHook(
    overrides: { trackingToken?: string; customerEmail?: string } = {}
  ) {
    const clearCart = jest.fn(async () => undefined);
    const clearPendingLoadTimeout = jest.fn();
    const scheduleOrderSuccess = jest.fn();
    const setCheckoutStatus = jest.fn();
    const setErrorMessage = jest.fn();

    const hook = renderHook(() => {
      const isMountedRef = useRef(true);
      const statusRef = useRef<BNPLCheckoutStatus>('loading');
      return useBNPLExternalBrowserHandoff({
        apiBaseUrl: 'https://usebaci.com',
        bnplUrl:
          'https://usebaci.com/ogabassey/checkout/bnpl?orderId=order-123',
        clearCart,
        clearPendingLoadTimeout,
        isMountedRef,
        order: {
          amount: '250000',
          customerEmail: overrides.customerEmail,
          gateway: 'credit_direct',
          merchantSlug: 'ogabassey',
          orderId: 'order-123',
          orderTotal: '250000',
          trackingToken: overrides.trackingToken,
        },
        scheduleOrderSuccess,
        setCheckoutStatus,
        setErrorMessage,
        statusRef,
      });
    });

    return {
      ...hook,
      clearCart,
      clearPendingLoadTimeout,
      scheduleOrderSuccess,
      setCheckoutStatus,
      setErrorMessage,
    };
  }

  it('transitions to error and stops handoff when the order was cancelled remotely', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        order: {
          id: 'order-123',
          payment_status: 'cancelled',
          shipping_status: 'cancelled',
          inventory_confirmed: false,
        },
      }),
    })) as unknown as typeof fetch;

    const { result, setCheckoutStatus, setErrorMessage } = renderHandoffHook({
      trackingToken: 'tok-123',
    });

    await act(async () => {
      await result.current.handleOpenExternalBrowser();
    });
    expect(result.current.isExternalBrowserActive).toBe(true);

    await act(async () => {
      await result.current.handleCheckExternalBrowserStatus();
    });

    expect(result.current.isExternalBrowserActive).toBe(false);
    expect(setCheckoutStatus).toHaveBeenLastCalledWith('error');
    expect(setErrorMessage).toHaveBeenLastCalledWith(
      BNPL_ORDER_CANCELLED_MESSAGE
    );
    expect(trackCheckoutPaymentCompletedOnce).not.toHaveBeenCalled();
  });

  it('shows guidance notice when neither trackingToken nor customerEmail is available for status lookup', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;

    const { result } = renderHandoffHook();

    await act(async () => {
      await result.current.handleCheckExternalBrowserStatus();
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.externalBrowserNotice).toMatch(
      /check your orders to confirm status/i
    );
  });

  it('keeps handoff active with reopen notice instead of failing checkout if reopening the browser fails', async () => {
    jest
      .mocked(openInAppBrowser)
      .mockResolvedValueOnce({ type: 'opened' as never })
      .mockRejectedValueOnce(new Error('Browser busy'));

    const { result, setCheckoutStatus, setErrorMessage } = renderHandoffHook({
      trackingToken: 'tok-123',
    });

    await act(async () => {
      await result.current.handleOpenExternalBrowser();
    });
    expect(result.current.isExternalBrowserActive).toBe(true);
    expect(setCheckoutStatus).toHaveBeenLastCalledWith('ready');

    setCheckoutStatus.mockClear();
    setErrorMessage.mockClear();

    await act(async () => {
      await result.current.handleOpenExternalBrowser();
    });

    expect(result.current.isExternalBrowserActive).toBe(true);
    expect(result.current.externalBrowserNotice).toMatch(
      /unable to reopen your device browser/i
    );
    expect(setCheckoutStatus).not.toHaveBeenCalledWith('error');
  });

  it('aborts in-flight status check when unmounted and only checks AppState on foreground transition', async () => {
    let abortSignal: AbortSignal | undefined;
    global.fetch = jest.fn((_url: string, init?: RequestInit) => {
      abortSignal = init?.signal ?? undefined;
      return new Promise(() => undefined);
    }) as unknown as typeof fetch;
    const appStateListeners: Array<(state: string) => void> = [];
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        appStateListeners.push(listener as (state: string) => void);
        return { remove: jest.fn() };
      });

    const { result, unmount } = renderHandoffHook({
      trackingToken: 'tok-123',
    });

    await act(async () => {
      await result.current.handleOpenExternalBrowser();
    });
    act(() => {
      appStateListeners.at(-1)?.('background');
      appStateListeners.at(-1)?.('active');
    });

    expect(abortSignal?.aborted).toBe(false);
    unmount();
    expect(abortSignal?.aborted).toBe(true);
  });

  it('activates external browser handoff before openInAppBrowser resolves and calls /api/storefront/orders/[id]', async () => {
    let resolveBrowserOpen: ((value: { type: 'opened' }) => void) | undefined;
    jest.mocked(openInAppBrowser).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveBrowserOpen = resolve as (value: { type: 'opened' }) => void;
        })
    );
    const fetchMock = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        order: {
          id: 'order-123',
          payment_status: 'bnpl_approved',
          inventory_confirmed: true,
        },
      }),
    }));
    global.fetch = fetchMock as unknown as typeof fetch;

    const { result, setCheckoutStatus } = renderHandoffHook({
      trackingToken: 'tok-123',
    });

    let openPromise: Promise<void> | undefined;
    act(() => {
      openPromise = result.current.handleOpenExternalBrowser();
    });

    expect(result.current.isExternalBrowserActive).toBe(true);
    expect(setCheckoutStatus).toHaveBeenCalledWith('ready');

    await act(async () => {
      resolveBrowserOpen?.({ type: 'opened' });
      await openPromise;
    });

    await act(async () => {
      await result.current.handleCheckExternalBrowserStatus();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://usebaci.com/api/storefront/orders/order-123?merchant_slug=ogabassey&token=tok-123',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    expect(trackCheckoutPaymentCompletedOnce).toHaveBeenCalledTimes(1);
  });

  it('still schedules order confirmation when cart cleanup fails after payment confirmation', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        order: {
          id: 'order-123',
          payment_status: 'paid',
          inventory_confirmed: true,
        },
      }),
    })) as unknown as typeof fetch;

    const { result, clearCart, scheduleOrderSuccess, setCheckoutStatus } =
      renderHandoffHook({ trackingToken: 'tok-123' });
    clearCart.mockRejectedValueOnce(new Error('Network offline'));

    await act(async () => {
      await result.current.handleCheckExternalBrowserStatus();
    });

    expect(setCheckoutStatus).toHaveBeenLastCalledWith('success');
    expect(result.current.externalBrowserNotice).toBeNull();
    expect(trackCheckoutPaymentStarted).toHaveBeenCalledWith({
      orderId: 'order-123',
      paymentMethod: 'credit_direct',
      value: 250000,
    });
    expect(scheduleOrderSuccess).toHaveBeenCalledWith({
      gateway: 'credit_direct',
      orderId: 'order-123',
      paymentConfirmed: true,
      trackingToken: 'tok-123',
    });
  });
});
