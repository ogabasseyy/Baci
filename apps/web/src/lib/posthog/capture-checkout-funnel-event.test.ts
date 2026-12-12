// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

const captureClientEvent = vi.fn();

vi.mock('./capture-client-event', () => ({
  captureClientEvent,
}));

async function loadCaptureOnce() {
  return await import('./capture-checkout-funnel-event');
}

describe('captureCheckoutFunnelEventOnce', () => {
  beforeEach(() => {
    vi.resetModules();
    captureClientEvent.mockReset();
    window.sessionStorage.clear();
  });

  it('deduplicates confirmation events by event and order within a session', async () => {
    captureClientEvent.mockImplementation(
      (
        _event: string,
        _properties: Record<string, unknown>,
        options?: { onDelivered?: () => void }
      ) => {
        options?.onDelivered?.();
      }
    );
    const { captureCheckoutFunnelEventOnce } = await loadCaptureOnce();

    captureCheckoutFunnelEventOnce('payment_completed', 'order-1', {
      order_id: 'order-1',
    });
    captureCheckoutFunnelEventOnce('payment_completed', 'order-1', {
      order_id: 'order-1',
    });

    expect(captureClientEvent).toHaveBeenCalledTimes(1);
    expect(
      window.sessionStorage.getItem('baci:payment_completed:order-1')
    ).toBe('1');
  });

  it('does not collapse events that do not have an order identity', async () => {
    const { captureCheckoutFunnelEventOnce } = await loadCaptureOnce();

    captureCheckoutFunnelEventOnce('checkout_started', undefined, {});
    captureCheckoutFunnelEventOnce('checkout_started', undefined, {});

    expect(captureClientEvent).toHaveBeenCalledTimes(2);
  });

  it('uses in-memory deduplication when session storage is unavailable', async () => {
    const storageDescriptor = Object.getOwnPropertyDescriptor(
      window,
      'sessionStorage'
    );
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get() {
        throw new Error('session storage unavailable');
      },
    });

    try {
      const { captureCheckoutFunnelEventOnce } = await loadCaptureOnce();
      captureCheckoutFunnelEventOnce('order_created', 'order-1', {});
      captureCheckoutFunnelEventOnce('order_created', 'order-1', {});
    } finally {
      if (storageDescriptor) {
        Object.defineProperty(window, 'sessionStorage', storageDescriptor);
      } else {
        Reflect.deleteProperty(window, 'sessionStorage');
      }
    }

    expect(captureClientEvent).toHaveBeenCalledTimes(1);
  });

  it('does not mark sessionStorage as sent before the PostHog sink actually captures the event', async () => {
    vi.doUnmock('./capture-client-event');
    const firstClientModule = await import('./capture-client-event');
    const firstCaptureModule = await import('./capture-checkout-funnel-event');

    // Capture fires during deferred PostHog boot (sink not connected yet).
    firstCaptureModule.captureCheckoutFunnelEventOnce(
      'payment_completed',
      'order-preboot',
      {
        order_id: 'order-preboot',
        payment_method: 'paystack',
        payment_status: 'paid',
      }
    );

    // Prematurely marking sessionStorage before delivery drops the event across
    // immediate redirects or reloads if the pre-init queue never flushes.
    expect(
      window.sessionStorage.getItem('baci:payment_completed:order-preboot')
    ).toBeNull();

    // Simulate a full page reload/navigation before PostHog finished booting:
    // in-memory module state resets, while sessionStorage survives.
    vi.resetModules();
    vi.doUnmock('./capture-client-event');
    const reloadedClientModule = await import('./capture-client-event');
    const reloadedCaptureModule = await import(
      './capture-checkout-funnel-event'
    );
    const liveSink = vi.fn();

    reloadedCaptureModule.captureCheckoutFunnelEventOnce(
      'payment_completed',
      'order-preboot',
      {
        order_id: 'order-preboot',
        payment_method: 'paystack',
        payment_status: 'paid',
      }
    );
    reloadedClientModule.connectClientEventSink(liveSink);

    expect(liveSink).toHaveBeenCalledTimes(1);
    expect(liveSink).toHaveBeenCalledWith(
      'payment_completed',
      expect.objectContaining({
        app_surface: 'web',
        order_id: 'order-preboot',
        payment_method: 'paystack',
        payment_status: 'paid',
      }),
      expect.objectContaining({ sendInstantly: true })
    );
    expect(
      window.sessionStorage.getItem('baci:payment_completed:order-preboot')
    ).toBe('1');

    // Subsequent retries or reloads after actual delivery must be deduplicated.
    reloadedCaptureModule.captureCheckoutFunnelEventOnce(
      'payment_completed',
      'order-preboot',
      {
        order_id: 'order-preboot',
        payment_method: 'paystack',
        payment_status: 'paid',
      }
    );
    expect(liveSink).toHaveBeenCalledTimes(1);
    void firstClientModule;
  });

  it('releases deduplication when sink capture throws so a retry can succeed', async () => {
    vi.doUnmock('./capture-client-event');
    const clientModule = await import('./capture-client-event');
    const { captureCheckoutFunnelEventOnce } = await import(
      './capture-checkout-funnel-event'
    );
    const flakySink = vi
      .fn()
      .mockImplementationOnce(() => {
        throw new Error('transient capture failure');
      })
      .mockImplementation(() => undefined);

    clientModule.connectClientEventSink(flakySink);

    captureCheckoutFunnelEventOnce('payment_completed', 'order-flaky', {
      order_id: 'order-flaky',
      payment_status: 'paid',
    });

    expect(
      window.sessionStorage.getItem('baci:payment_completed:order-flaky')
    ).toBeNull();

    captureCheckoutFunnelEventOnce('payment_completed', 'order-flaky', {
      order_id: 'order-flaky',
      payment_status: 'paid',
    });

    expect(flakySink).toHaveBeenCalledTimes(2);
    expect(
      window.sessionStorage.getItem('baci:payment_completed:order-flaky')
    ).toBe('1');
  });
});
