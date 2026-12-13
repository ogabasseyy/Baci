import { beforeEach, describe, expect, it } from '@jest/globals';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  BNPLCheckoutScreen,
  buildCameraPermissionResponse,
  mockCheckoutFixture,
  mockOpenSettings,
  mockRequestCameraPermissionsAsync,
  renderReadyBNPLCheckoutScreen,
  resetBNPLCheckoutFixture,
} from './bnpl-checkout.test-utils';

describe('BNPLCheckoutScreen', () => {
  beforeEach(resetBNPLCheckoutFixture);

  it('passes public order lookup credentials to the BNPL launcher URL', async () => {
    await renderReadyBNPLCheckoutScreen();

    const webView = screen.getByText(/^webview:/);

    expect(webView.props.children).toContain(
      'https://usebaci.com/ogabassey/checkout/bnpl?'
    );
    expect(webView.props.children).toContain('orderId=order-123');
    expect(webView.props.children).toContain('gateway=credit_direct');
    expect(webView.props.children).toContain('merchant_slug=ogabassey');
    expect(webView.props.children).toContain('email=customer%40example.com');
    expect(webView.props.children).toContain('customerName=Ada+Customer');
    expect(webView.props.children).toContain('customerPhone=%2B2348012345678');
    expect(webView.props.children).toContain('token=track-token-123');
  });

  it('prepares camera permission before loading the Credit Direct provider WebView', async () => {
    await renderReadyBNPLCheckoutScreen();

    expect(mockRequestCameraPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(mockCheckoutFixture.renderEvents.slice(0, 2)).toEqual([
      'camera-permission',
      'webview',
    ]);
    expect(screen.getByText('media-capture:grant')).toBeTruthy();
  });

  it('skips camera permission checks for non-Credit Direct gateways', async () => {
    mockCheckoutFixture.searchParams = {
      amount: '120000',
      authorizationUrl:
        'https://usebaci.com/ogabassey/checkout/bnpl?gateway=klump&orderId=order-123&reference=BAC-ABCD12345678&trackingToken=track-token-123',
      customerEmail: 'customer@example.com',
      customerName: 'Ada Customer',
      gateway: 'klump',
      merchantSlug: 'ogabassey',
      merchantDomain: 'ogabassey.com',
      orderId: 'order-123',
      reference: 'BAC-ABCD12345678',
      trackingToken: 'track-token-123',
    };

    await renderReadyBNPLCheckoutScreen();

    expect(mockRequestCameraPermissionsAsync).not.toHaveBeenCalled();
    expect(mockCheckoutFixture.renderEvents).not.toContain('camera-permission');
    expect(
      mockCheckoutFixture.renderEvents.every((event) => event === 'webview')
    ).toBe(true);
    expect(screen.getByText('media-capture:prompt')).toBeTruthy();
  });

  it('shows a retryable app error when Credit Direct camera permission is denied', async () => {
    mockRequestCameraPermissionsAsync
      .mockImplementationOnce(() => {
        mockCheckoutFixture.renderEvents.push('camera-permission');
        return Promise.resolve(buildCameraPermissionResponse(false));
      })
      .mockImplementationOnce(() => {
        mockCheckoutFixture.renderEvents.push('camera-permission');
        return Promise.resolve(buildCameraPermissionResponse(true));
      });

    render(<BNPLCheckoutScreen />);

    expect(
      await screen.findByText(
        'Camera access is required to complete Credit Direct identity verification. Enable camera permission and try again.'
      )
    ).toBeTruthy();
    expect(screen.queryByText(/^webview:/)).toBeNull();

    fireEvent.press(screen.getByText('Try Again'));

    await waitFor(() =>
      expect(mockRequestCameraPermissionsAsync).toHaveBeenCalledTimes(2)
    );
    expect(await screen.findByText(/^webview:/)).toBeTruthy();
  });

  it('opens device settings when Credit Direct camera permission cannot be requested again', async () => {
    mockRequestCameraPermissionsAsync.mockImplementationOnce(() => {
      mockCheckoutFixture.renderEvents.push('camera-permission');
      return Promise.resolve(buildCameraPermissionResponse(false, false));
    });

    render(<BNPLCheckoutScreen />);

    expect(
      await screen.findByText(
        'Camera access is required to complete Credit Direct identity verification. Enable camera permission in device settings and return to checkout.'
      )
    ).toBeTruthy();
    expect(screen.getByText('Open Settings')).toBeTruthy();
    expect(screen.queryByText(/^webview:/)).toBeNull();

    fireEvent.press(screen.getByRole('button', { name: 'Open app settings' }));

    expect(mockOpenSettings).toHaveBeenCalledTimes(1);
    expect(mockRequestCameraPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it('accepts Klump as a BNPL gateway and loads the explicit authorization URL', async () => {
    mockCheckoutFixture.searchParams = {
      amount: '120000',
      authorizationUrl:
        'https://usebaci.com/ogabassey/checkout/bnpl?gateway=klump&orderId=order-123&reference=BAC-ABCD12345678&trackingToken=track-token-123',
      customerEmail: 'customer@example.com',
      customerName: 'Ada Customer',
      gateway: 'klump',
      merchantSlug: 'ogabassey',
      merchantDomain: 'ogabassey.com',
      orderId: 'order-123',
      reference: 'BAC-ABCD12345678',
      trackingToken: 'track-token-123',
    };

    await renderReadyBNPLCheckoutScreen();

    const webViewUrl = new URL(
      screen.getByText(/^webview:/).props.children.replace('webview:', '')
    );
    expect(webViewUrl.origin).toBe('https://usebaci.com');
    expect(webViewUrl.pathname).toBe('/ogabassey/checkout/bnpl');
    expect(webViewUrl.searchParams.get('gateway')).toBe('klump');
    expect(webViewUrl.searchParams.get('orderId')).toBe('order-123');
    expect(webViewUrl.searchParams.get('reference')).toBe('BAC-ABCD12345678');
    expect(webViewUrl.searchParams.get('trackingToken')).toBe(
      'track-token-123'
    );
    expect(webViewUrl.searchParams.get('merchant_slug')).toBe('ogabassey');
  });

  it('loads BNPL launcher URLs as HTML documents instead of Next data payloads', async () => {
    mockCheckoutFixture.searchParams = {
      amount: '120000',
      authorizationUrl:
        'https://usebaci.com/ogabassey/checkout/bnpl?gateway=klump&orderId=order-123&reference=BAC-ABCD12345678&_rsc=flight-payload&trackingToken=track-token-123',
      customerEmail: 'customer@example.com',
      customerName: 'Ada Customer',
      gateway: 'klump',
      merchantSlug: 'ogabassey',
      merchantDomain: 'ogabassey.com',
      orderId: 'order-123',
      reference: 'BAC-ABCD12345678',
      trackingToken: 'track-token-123',
    };

    await renderReadyBNPLCheckoutScreen();

    const webViewUrl = new URL(
      screen.getByText(/^webview:/).props.children.replace('webview:', '')
    );
    expect(webViewUrl.searchParams.has('_rsc')).toBe(false);
    expect(screen.getByText(/^webview-accept:/).props.children).toContain(
      'text/html'
    );
  });

  it('uses the first value when Android delivers duplicated Klump params', async () => {
    mockCheckoutFixture.searchParams = {
      amount: '120000',
      authorizationUrl: [
        'https://ogabassey.usebaci.com/checkout/bnpl?gateway=klump&orderId=order-123&reference=BAC-ABCD12345678&trackingToken=track-token-123',
        'https://unexpected.example/checkout',
      ],
      customerEmail: ['customer@example.com', 'duplicate@example.com'],
      customerName: 'Ada Customer',
      gateway: ['klump', 'credit_direct'],
      merchantSlug: 'ogabassey',
      merchantDomain: 'ogabassey.com',
      orderId: 'order-123',
      reference: 'BAC-ABCD12345678',
      trackingToken: 'track-token-123',
    };

    await renderReadyBNPLCheckoutScreen();

    const webViewUrl = new URL(
      screen.getByText(/^webview:/).props.children.replace('webview:', '')
    );
    expect(webViewUrl.origin).toBe('https://usebaci.com');
    expect(webViewUrl.pathname).toBe('/ogabassey/checkout/bnpl');
    expect(webViewUrl.searchParams.get('gateway')).toBe('klump');
    expect(webViewUrl.searchParams.get('orderId')).toBe('order-123');
    expect(webViewUrl.searchParams.get('reference')).toBe('BAC-ABCD12345678');
    expect(webViewUrl.searchParams.get('trackingToken')).toBe(
      'track-token-123'
    );
  });

  it('repairs Android-split Klump authorization URLs before loading the WebView', async () => {
    mockCheckoutFixture.searchParams = {
      amount: '120000',
      authorizationUrl:
        'https://ogabassey.usebaci.com/checkout/bnpl?gateway=klump',
      customerEmail: 'customer@example.com',
      customerName: 'Ada Customer',
      customerPhone: '+2348012345678',
      gateway: 'klump',
      merchantSlug: 'ogabassey',
      merchantDomain: 'ogabassey.com',
      orderId: 'order-123',
      reference: 'BAC-ABCD12345678',
      trackingToken: 'track-token-123',
    };

    await renderReadyBNPLCheckoutScreen();

    const webViewUrl = new URL(
      screen.getByText(/^webview:/).props.children.replace('webview:', '')
    );
    expect(webViewUrl.origin).toBe('https://usebaci.com');
    expect(webViewUrl.pathname).toBe('/ogabassey/checkout/bnpl');
    expect(webViewUrl.searchParams.get('gateway')).toBe('klump');
    expect(webViewUrl.searchParams.get('orderId')).toBe('order-123');
    expect(webViewUrl.searchParams.get('reference')).toBe('BAC-ABCD12345678');
    expect(webViewUrl.searchParams.get('trackingToken')).toBe(
      'track-token-123'
    );
    expect(webViewUrl.searchParams.get('email')).toBe('customer@example.com');
    expect(webViewUrl.searchParams.get('customerPhone')).toBe('+2348012345678');
  });

  it('falls back to the trusted origin for untrusted Klump authorization URLs', async () => {
    mockCheckoutFixture.searchParams = {
      amount: '120000',
      authorizationUrl:
        'https://evil.example/checkout/bnpl?gateway=klump&steal=true',
      customerEmail: 'customer@example.com',
      customerPhone: '+2348012345678',
      gateway: 'klump',
      merchantSlug: 'ogabassey',
      merchantDomain: 'ogabassey.com',
      orderId: 'order-123',
      reference: 'BAC-ABCD12345678',
      trackingToken: 'track-token-123',
    };

    await renderReadyBNPLCheckoutScreen();

    const webViewUrl = new URL(
      screen.getByText(/^webview:/).props.children.replace('webview:', '')
    );
    expect(webViewUrl.origin).toBe('https://usebaci.com');
    expect(webViewUrl.pathname).toBe('/ogabassey/checkout/bnpl');
    expect(webViewUrl.searchParams.get('gateway')).toBe('klump');
    expect(webViewUrl.searchParams.get('orderId')).toBe('order-123');
    expect(webViewUrl.searchParams.get('reference')).toBe('BAC-ABCD12345678');
    expect(webViewUrl.searchParams.get('trackingToken')).toBe(
      'track-token-123'
    );
    expect(webViewUrl.searchParams.get('email')).toBe('customer@example.com');
    expect(webViewUrl.searchParams.has('steal')).toBe(false);
  });
});
