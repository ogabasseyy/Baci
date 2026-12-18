import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { act, fireEvent, screen } from '@testing-library/react-native';
import {
  mockCheckoutFixture,
  mockClearCart,
  mockOpenInAppBrowser,
  renderReadyBNPLCheckoutScreen,
  resetBNPLCheckoutFixture,
  router,
  WebView,
} from './bnpl-checkout.test-utils';

describe('BNPLCheckoutScreen navigation', () => {
  beforeEach(resetBNPLCheckoutFixture);

  it('allows Credit Direct popup windows to render in the Android WebView', async () => {
    await renderReadyBNPLCheckoutScreen();

    expect(screen.getByText('popup-windows:true')).toBeTruthy();
    expect(screen.getByText('multi-window:undefined')).toBeTruthy();
    expect(screen.getByText('open-window-handler:true')).toBeTruthy();
    expect(screen.getByText('third-party-cookies:true')).toBeTruthy();
  });

  it('loads allowed Credit Direct popup windows in the same WebView', async () => {
    await renderReadyBNPLCheckoutScreen();

    fireEvent.press(
      screen.getByLabelText('mock-bnpl-open-credit-direct-popup')
    );

    expect(screen.getByText(/^webview:/).props.children).toBe(
      'webview:https://checkout.creditdirect.ng/bnpl/session-123'
    );
  });

  it('surfaces untrusted auxiliary popup windows as retryable checkout errors', async () => {
    const consoleWarnSpy = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);
    await renderReadyBNPLCheckoutScreen();

    fireEvent.press(screen.getByLabelText('mock-bnpl-open-untrusted-popup'));

    expect(
      screen.getByText('Payment provider opened an untrusted checkout window.')
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try Again' })).toBeTruthy();
    consoleWarnSpy.mockRestore();
  });

  it('blocks untrusted top-frame navigations from replacing checkout', async () => {
    await renderReadyBNPLCheckoutScreen();

    fireEvent.press(
      screen.getByLabelText('mock-bnpl-start-untrusted-top-frame')
    );

    expect(
      screen.getByText('Payment provider opened an untrusted checkout window.')
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try Again' })).toBeTruthy();
  });

  it('allows configured merchant custom-domain document redirects', async () => {
    await renderReadyBNPLCheckoutScreen();
    const initialWebViewUrl = screen.getByText(/^webview:/).props.children;

    fireEvent.press(
      screen.getByLabelText('mock-bnpl-start-custom-domain-redirect')
    );

    expect(screen.getByText(/^webview:/).props.children).toBe(
      initialWebViewUrl
    );
    expect(
      screen.queryByText(
        'Payment provider opened an untrusted checkout window.'
      )
    ).toBeNull();
  });

  it('ignores blank provider popup targets without showing the untrusted checkout error', async () => {
    await renderReadyBNPLCheckoutScreen();

    const initialWebViewUrl = screen.getByText(/^webview:/).props.children;
    fireEvent.press(screen.getByLabelText('mock-bnpl-open-blank-popup'));

    expect(screen.getByText(/^webview:/).props.children).toBe(
      initialWebViewUrl
    );
    expect(
      screen.queryByText(
        'Payment provider opened an untrusted checkout window.'
      )
    ).toBeNull();
  });

  it('shows a retryable error when the BNPL checkout page stalls while loading', async () => {
    jest.useFakeTimers();
    await renderReadyBNPLCheckoutScreen();

    fireEvent.press(screen.getByLabelText('mock-bnpl-load-start'));

    act(() => {
      jest.advanceTimersByTime(45_000);
    });

    expect(
      screen.getByText(
        'Payment page is taking longer than expected. Check your connection and try again.'
      )
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try Again' })).toBeTruthy();
  });

  it('routes native BNPL success navigation to the native order success screen', async () => {
    jest.useFakeTimers();
    await renderReadyBNPLCheckoutScreen();

    await act(async () => {
      fireEvent.press(
        screen.getByLabelText('mock-bnpl-native-success-navigation')
      );
    });

    expect(mockClearCart).toHaveBeenCalledTimes(1);

    act(() => {
      jest.runOnlyPendingTimers();
    });

    expect(router.replace).toHaveBeenCalledWith({
      pathname: '/order-success',
      params: {
        orderId: 'order-123',
        paymentMethod: 'credit_direct',
        paymentConfirmed: 'true',
        reference: 'cd-ref',
        trackingToken: 'track-token-123',
      },
    });
  });

  it('ignores raw BNPL success messages because they do not prove navigation source', async () => {
    jest.useFakeTimers();
    await renderReadyBNPLCheckoutScreen();

    fireEvent.press(screen.getByLabelText('mock-bnpl-success-message'));

    expect(mockClearCart).not.toHaveBeenCalled();

    act(() => {
      jest.runOnlyPendingTimers();
    });

    expect(router.replace).not.toHaveBeenCalled();
  });

  it('preserves WebView errors through immediate follow-up load events', async () => {
    await renderReadyBNPLCheckoutScreen();

    fireEvent.press(screen.getByLabelText('mock-bnpl-error-then-load-start'));

    expect(screen.getByText('Provider connection failed')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try Again' })).toBeTruthy();
  });

  it('allows top-frame redirects to configured merchant custom domains', async () => {
    const { UNSAFE_getByType } = await renderReadyBNPLCheckoutScreen();
    const webView = UNSAFE_getByType(WebView);

    const redirectUrl =
      'https://ogabassey.com/checkout/bnpl?gateway=credit_direct&orderId=order-123&merchant_slug=ogabassey&email=customer%40example.com&customerName=Ada+Customer&customerPhone=%2B2348012345678&token=track-token-123';

    let result = true;
    act(() => {
      result = webView.props.onShouldStartLoadWithRequest({
        isTopFrame: true,
        url: redirectUrl,
      });
    });

    expect(result).toBe(true);
    expect(
      screen.queryByText(
        'Payment provider opened an untrusted checkout window.'
      )
    ).toBeNull();
  });

  it('blocks top-frame redirects to route-param spoofed merchant custom domains', async () => {
    mockCheckoutFixture.searchParams = {
      ...mockCheckoutFixture.searchParams,
      merchantDomain: 'evil.example',
    };

    const { UNSAFE_getByType } = await renderReadyBNPLCheckoutScreen();
    const webView = UNSAFE_getByType(WebView);

    const redirectUrl =
      'https://evil.example/checkout/bnpl?gateway=credit_direct&orderId=order-123&merchant_slug=ogabassey&email=customer%40example.com&customerName=Ada+Customer&customerPhone=%2B2348012345678&token=track-token-123';

    let result = true;
    act(() => {
      result = webView.props.onShouldStartLoadWithRequest({
        isTopFrame: true,
        url: redirectUrl,
      });
    });

    expect(result).toBe(false);
    expect(
      screen.getByText('Payment provider opened an untrusted checkout window.')
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try Again' })).toBeTruthy();
  });

  it('opens only the trusted local checkout URL when the WebView requests Continue in Browser', async () => {
    await renderReadyBNPLCheckoutScreen();

    await act(async () => {
      fireEvent.press(screen.getByLabelText('mock-bnpl-open-external-browser'));
    });

    expect(mockOpenInAppBrowser).toHaveBeenCalledTimes(1);
    const openedUrl = mockOpenInAppBrowser.mock.calls[0]?.[0];
    expect(openedUrl).toContain('https://usebaci.com/ogabassey/checkout/bnpl?');
    expect(openedUrl).toContain('gateway=credit_direct');
    expect(openedUrl).toContain('orderId=order-123');
    expect(openedUrl).not.toContain('evil.example');
    expect(screen.getByText('Continue in Browser')).toBeTruthy();
  });
});
