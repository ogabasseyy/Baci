// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sendBootFreeCaptureEventMock = vi.hoisted(() => vi.fn());

type BootFreeCaptureModule = typeof import('@/lib/posthog/boot-free-capture');

vi.mock('@/lib/posthog/boot-free-capture', async (importOriginal) => {
  const actual = (await importOriginal()) as BootFreeCaptureModule;
  return {
    ...actual,
    sendBootFreeCaptureEvent: (...args: unknown[]) =>
      sendBootFreeCaptureEventMock(...args),
  };
});

describe('captureClientEvent pre-boot sendInstantly pagehide flush', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    window.sessionStorage.clear();
    window.localStorage.clear();
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN', 'phc_test_token');
    vi.stubEnv('NEXT_PUBLIC_ROOT_DOMAIN', 'usebaci.com');
    vi.stubGlobal('location', {
      hostname: 'ogabassey.usebaci.com',
      href: 'https://ogabassey.usebaci.com/order-success?trackingToken=secret-tok',
      pathname: '/order-success',
    });
  });

  afterEach(async () => {
    const mod = await import('./capture-client-event');
    mod.clearPendingClientEvents();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('beacons queued sendInstantly events on pagehide before boot, invokes onDelivered, and prevents double-send when sink connects', async () => {
    sendBootFreeCaptureEventMock.mockReturnValue(true);
    const clientModule = await import('./capture-client-event');
    const { captureCheckoutFunnelEventOnce } = await import(
      './capture-checkout-funnel-event'
    );
    const urgentListener = vi.fn();
    clientModule.subscribeToUrgentClientEvent(urgentListener);

    captureCheckoutFunnelEventOnce('payment_completed', 'order-fast-close', {
      channel: 'web',
      order_id: 'order-fast-close',
      payment_intent: 'pay_now',
      payment_method: 'paystack',
      payment_status: 'paid',
      source: 'web_checkout',
      total: 42000,
    });

    expect(urgentListener).toHaveBeenCalledTimes(1);
    expect(
      window.sessionStorage.getItem('baci:payment_completed:order-fast-close')
    ).toBeNull();

    // User closes the tab within 100ms before PostHog SDK boots.
    window.dispatchEvent(new Event('pagehide'));

    expect(sendBootFreeCaptureEventMock).toHaveBeenCalledTimes(1);
    const [url, rawBody] = sendBootFreeCaptureEventMock.mock.calls[0] as [
      string,
      string,
    ];
    expect(url).toContain('/i/v0/e/');
    const parsed = JSON.parse(rawBody);
    expect(parsed).toMatchObject({
      api_key: 'phc_test_token',
      event: 'payment_completed',
      properties: {
        $current_url: 'https://ogabassey.usebaci.com/order-success',
        app_surface: 'web',
        capture_mode: 'pagehide_beacon',
        merchant_slug: 'ogabassey',
        order_id: 'order-fast-close',
        payment_status: 'paid',
        total: 42000,
      },
    });
    expect(parsed.properties.$current_url).not.toContain('secret-tok');
    expect(
      window.sessionStorage.getItem('baci:payment_completed:order-fast-close')
    ).toBe('1');

    // If PostHog later finishes booting in the same tab, the already-beaconed
    // event must NOT be sent a second time.
    const lateSink = vi.fn();
    clientModule.connectClientEventSink(lateSink);
    expect(lateSink).not.toHaveBeenCalled();
  });

  it('does not mark onDelivered if beacon transport rejects and allows sink fallback on visibility restore', async () => {
    sendBootFreeCaptureEventMock.mockReturnValue(false);
    const clientModule = await import('./capture-client-event');
    const onDelivered = vi.fn();

    clientModule.captureClientEvent(
      'payment_completed',
      { order_id: 'order-retry-after-fail', payment_status: 'paid' },
      { onDelivered, sendInstantly: true }
    );

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));

    expect(sendBootFreeCaptureEventMock).toHaveBeenCalledTimes(1);
    expect(onDelivered).not.toHaveBeenCalled();

    const lateSink = vi.fn();
    clientModule.connectClientEventSink(lateSink);
    expect(lateSink).toHaveBeenCalledTimes(1);
    expect(onDelivered).toHaveBeenCalledTimes(1);
  });
});
