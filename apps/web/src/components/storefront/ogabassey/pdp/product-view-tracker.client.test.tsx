import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OgabasseyPdpProductViewTracker } from './product-view-tracker.client';

const { mockUseMerchantSafe, mockWaitForLcpWindowEnd } = vi.hoisted(() => ({
  mockUseMerchantSafe: vi.fn(),
  mockWaitForLcpWindowEnd: vi.fn<() => Promise<void>>(() => Promise.resolve()),
}));

vi.mock('@/lib/posthog/wait-for-lcp', () => ({
  waitForLcpWindowEnd: mockWaitForLcpWindowEnd,
}));

vi.mock('@/hooks/use-merchant-client', () => ({
  useMerchantSafe: mockUseMerchantSafe,
}));

const productView = vi.fn();
const loadTracker = vi.fn(
  async () => ({ trackEvent: { productView } }) as never
);

describe('bugfix: ogabassey product page never reported product_view', () => {
  beforeEach(() => {
    productView.mockClear();
    loadTracker.mockClear();
    mockWaitForLcpWindowEnd.mockReset();
    mockWaitForLcpWindowEnd.mockImplementation(() => Promise.resolve());
    mockUseMerchantSafe.mockReturnValue({
      merchant: { id: 'merchant-1', country: 'NG', payout_currency: null },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(document, 'prerendering');
    window.history.replaceState(null, '', '/');
  });

  it('reports one product_view with the price currency supplied by the server', async () => {
    render(
      <OgabasseyPdpProductViewTracker
        currency="GHS"
        productId="prod-1"
        name="iPhone 15 Pro"
        price={1_250_000}
        category="Phones"
        loadTracker={loadTracker}
      />
    );

    await vi.waitFor(() => expect(productView).toHaveBeenCalledTimes(1));
    expect(productView).toHaveBeenCalledWith(
      'merchant-1',
      {
        id: 'prod-1',
        name: 'iPhone 15 Pro',
        price: 1_250_000,
        category: 'Phones',
      },
      'GHS'
    );
  });

  it('does not report again when the same product re-renders', async () => {
    const { rerender } = render(
      <OgabasseyPdpProductViewTracker
        currency="NGN"
        productId="prod-1"
        name="iPhone 15 Pro"
        price={1_250_000}
        loadTracker={loadTracker}
      />
    );
    await vi.waitFor(() => expect(productView).toHaveBeenCalledTimes(1));

    rerender(
      <OgabasseyPdpProductViewTracker
        currency="NGN"
        productId="prod-1"
        name="iPhone 15 Pro"
        price={1_250_000}
        loadTracker={loadTracker}
      />
    );
    await Promise.resolve();

    expect(productView).toHaveBeenCalledTimes(1);
  });

  it('reports again when the shopper moves to a different product', async () => {
    const { rerender } = render(
      <OgabasseyPdpProductViewTracker
        currency="NGN"
        productId="prod-1"
        name="iPhone 15 Pro"
        price={1_250_000}
        loadTracker={loadTracker}
      />
    );
    await vi.waitFor(() => expect(productView).toHaveBeenCalledTimes(1));

    rerender(
      <OgabasseyPdpProductViewTracker
        currency="NGN"
        productId="prod-2"
        name="Galaxy S24"
        price={950_000}
        loadTracker={loadTracker}
      />
    );

    await vi.waitFor(() => expect(productView).toHaveBeenCalledTimes(2));
    expect(productView).toHaveBeenLastCalledWith(
      'merchant-1',
      expect.objectContaining({ id: 'prod-2' }),
      'NGN'
    );
  });

  it('waits for prerender activation before reporting', async () => {
    Object.defineProperty(document, 'prerendering', {
      configurable: true,
      value: true,
    });
    try {
      render(
        <OgabasseyPdpProductViewTracker
          currency="NGN"
          productId="prod-1"
          name="iPhone 15 Pro"
          price={1_250_000}
          loadTracker={loadTracker}
        />
      );
      await Promise.resolve();
      expect(loadTracker).not.toHaveBeenCalled();

      Object.defineProperty(document, 'prerendering', {
        configurable: true,
        value: false,
      });
      document.dispatchEvent(new Event('prerenderingchange'));

      await vi.waitFor(() => expect(productView).toHaveBeenCalledTimes(1));
    } finally {
      Reflect.deleteProperty(document, 'prerendering');
    }
  });

  it('does nothing without a merchant', async () => {
    mockUseMerchantSafe.mockReturnValue(null);

    render(
      <OgabasseyPdpProductViewTracker
        currency="NGN"
        productId="prod-1"
        name="iPhone 15 Pro"
        price={1_250_000}
        loadTracker={loadTracker}
      />
    );
    await Promise.resolve();

    expect(loadTracker).not.toHaveBeenCalled();
  });

  it('synchronously sends product_view via sendBeacon on pagehide before post-LCP completion and does not double-fire', async () => {
    let resolveLcp!: () => void;
    mockWaitForLcpWindowEnd.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveLcp = resolve;
        })
    );
    const sendBeacon = vi.fn<Navigator['sendBeacon']>(() => true);
    const fetchMock = vi.fn();
    vi.stubGlobal('navigator', {
      ...window.navigator,
      sendBeacon,
      userAgent: 'VitestBrowser/1.0',
    });
    vi.stubGlobal('fetch', fetchMock);
    window.history.replaceState(null, '', '/ogabassey/phones/iphone-15-pro');

    const { unmount } = render(
      <OgabasseyPdpProductViewTracker
        currency="NGN"
        productId="prod-1"
        name="iPhone 15 Pro"
        price={1_250_000}
        category="Phones"
        loadTracker={loadTracker}
      />
    );

    window.dispatchEvent(new Event('pagehide'));

    expect(sendBeacon).toHaveBeenCalledTimes(1);
    expect(sendBeacon).toHaveBeenCalledWith('/api/events', expect.any(Blob));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(loadTracker).not.toHaveBeenCalled();

    const payloadBlob = sendBeacon.mock.calls[0]?.[1];
    if (!(payloadBlob instanceof Blob)) {
      throw new Error('Expected sendBeacon payload to be a Blob');
    }
    expect(payloadBlob.type).toBe('application/json');
    const payload = JSON.parse(
      new TextDecoder().decode(await payloadBlob.arrayBuffer())
    );
    expect(payload).toMatchObject({
      event_type: 'product_view',
      merchant_id: 'merchant-1',
      product_id: 'prod-1',
      product_name: 'iPhone 15 Pro',
      product_category: 'Phones',
      product_price: 1_250_000,
      currency: 'NGN',
      analytics_consent: false,
      marketing_consent: false,
      page_url: 'http://localhost:3000/ogabassey/phones/iphone-15-pro',
    });

    resolveLcp();
    await Promise.resolve();
    unmount();
    window.dispatchEvent(new Event('pagehide'));

    expect(sendBeacon).toHaveBeenCalledTimes(1);
    expect(productView).not.toHaveBeenCalled();
  });

  it('falls back to keepalive fetch when sendBeacon returns false on pagehide', () => {
    mockWaitForLcpWindowEnd.mockImplementation(() => new Promise(() => {}));
    const sendBeacon = vi.fn(() => false);
    const fetchMock = vi.fn(() =>
      Promise.resolve(new Response(null, { status: 200 }))
    );
    vi.stubGlobal('navigator', {
      ...window.navigator,
      sendBeacon,
      userAgent: 'VitestBrowser/1.0',
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <OgabasseyPdpProductViewTracker
        currency="NGN"
        productId="prod-1"
        name="iPhone 15 Pro"
        price={1_250_000}
        loadTracker={loadTracker}
      />
    );

    window.dispatchEvent(new Event('pagehide'));

    expect(sendBeacon).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/events',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
      })
    );
  });

  it('does not send a duplicate beacon on pagehide after post-LCP tracking has fired', async () => {
    const sendBeacon = vi.fn(() => true);
    vi.stubGlobal('navigator', {
      ...window.navigator,
      sendBeacon,
      userAgent: 'VitestBrowser/1.0',
    });

    render(
      <OgabasseyPdpProductViewTracker
        currency="NGN"
        productId="prod-1"
        name="iPhone 15 Pro"
        price={1_250_000}
        loadTracker={loadTracker}
      />
    );

    await vi.waitFor(() => expect(productView).toHaveBeenCalledTimes(1));
    window.dispatchEvent(new Event('pagehide'));

    expect(sendBeacon).not.toHaveBeenCalled();
    expect(productView).toHaveBeenCalledTimes(1);
  });

  it('flushes pending product_view via sendBeacon when unmounted during client-side navigation', async () => {
    let resolveLcp!: () => void;
    mockWaitForLcpWindowEnd.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveLcp = resolve;
        })
    );
    const sendBeacon = vi.fn<Navigator['sendBeacon']>(() => true);
    vi.stubGlobal('navigator', {
      ...window.navigator,
      sendBeacon,
      userAgent: 'VitestBrowser/1.0',
    });

    const { unmount } = render(
      <OgabasseyPdpProductViewTracker
        currency="NGN"
        productId="prod-nav"
        name="Pixel 9 Pro"
        price={980_000}
        category="Phones"
        loadTracker={loadTracker}
      />
    );

    window.history.replaceState(null, '', '/ogabassey/phones/pixel-9-pro');
    const { unmount: unmountAfterUrl } = render(
      <OgabasseyPdpProductViewTracker
        currency="NGN"
        productId="prod-nav-url"
        name="Pixel 9 Pro XL"
        price={1_080_000}
        category="Phones"
        loadTracker={loadTracker}
      />
    );
    // Simulate client-side router updating the browser URL before React cleans up.
    window.history.replaceState(null, '', '/other-tenant/laptops/other-item');
    unmount();
    unmountAfterUrl();

    expect(sendBeacon).toHaveBeenCalledTimes(2);
    const secondBlob = sendBeacon.mock.calls[1]?.[1] as Blob | undefined;
    if (!(secondBlob instanceof Blob)) {
      throw new Error('Expected sendBeacon payload to be a Blob');
    }
    const payload = JSON.parse(
      new TextDecoder().decode(await secondBlob.arrayBuffer())
    );
    expect(payload.page_url).toBe(
      'http://localhost:3000/ogabassey/phones/pixel-9-pro'
    );
    expect(productView).not.toHaveBeenCalled();
    resolveLcp();
    await Promise.resolve();
    expect(productView).not.toHaveBeenCalled();
  });

  it('does not flush unactivated prerenders when unmounted before activation', () => {
    Object.defineProperty(document, 'prerendering', {
      configurable: true,
      value: true,
    });
    const sendBeacon = vi.fn(() => true);
    vi.stubGlobal('navigator', {
      ...window.navigator,
      sendBeacon,
      userAgent: 'VitestBrowser/1.0',
    });

    const { unmount } = render(
      <OgabasseyPdpProductViewTracker
        currency="NGN"
        productId="prod-prerender"
        name="iPad Air"
        price={750_000}
        loadTracker={loadTracker}
      />
    );

    unmount();

    expect(sendBeacon).not.toHaveBeenCalled();
    expect(loadTracker).not.toHaveBeenCalled();
  });
});
