// @vitest-environment jsdom

import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IdleBootReason } from '@/lib/posthog/schedule-idle-boot';

let pathname = '/ogabassey/order-success';

const mocks = vi.hoisted(() => ({
  cancelIdleBoot: vi.fn(),
  hasPostHogBrowserInitialized: vi.fn(() => false),
  initializePostHogBrowser: vi.fn(),
  initializePostHogInstrumentationIfAllowed: vi.fn(),
  scheduleIdleBoot: vi.fn(
    (_callback: (reason?: IdleBootReason) => void) => mocks.cancelIdleBoot
  ),
  waitForLcpWindowEnd: vi.fn(async () => undefined),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
}));

vi.mock('@/instrumentation-client', () => ({
  initializePostHogInstrumentationIfAllowed:
    mocks.initializePostHogInstrumentationIfAllowed,
}));

vi.mock('@/lib/posthog/browser-state', () => ({
  hasPostHogBrowserInitialized: mocks.hasPostHogBrowserInitialized,
}));

vi.mock('@/lib/posthog/browser', () => ({
  initializePostHogBrowser: mocks.initializePostHogBrowser,
}));

vi.mock('@/lib/posthog/schedule-idle-boot', () => ({
  scheduleIdleBoot: mocks.scheduleIdleBoot,
}));

vi.mock('@/lib/posthog/wait-for-lcp', () => ({
  waitForLcpWindowEnd: mocks.waitForLcpWindowEnd,
}));

afterEach(async () => {
  const clientEvents = await import('@/lib/posthog/capture-client-event');
  clientEvents.clearPendingClientEvents();
  pathname = '/ogabassey/order-success';
  vi.clearAllMocks();
  mocks.hasPostHogBrowserInitialized.mockReturnValue(false);
  mocks.scheduleIdleBoot.mockImplementation(() => mocks.cancelIdleBoot);
  vi.resetModules();
  vi.unstubAllGlobals();
});

describe('PostHogClientBootstrap urgent sendInstantly boot', () => {
  it('short-circuits idle and LCP waits when captureClientEvent receives sendInstantly pre-boot', async () => {
    vi.stubGlobal('location', {
      href: 'https://usebaci.com/ogabassey/order-success',
      pathname,
    });
    const clientEvents = await import('@/lib/posthog/capture-client-event');
    const { PostHogClientBootstrap } = await import(
      './posthog-client-bootstrap'
    );

    render(<PostHogClientBootstrap />);
    expect(mocks.initializePostHogBrowser).not.toHaveBeenCalled();

    clientEvents.captureClientEvent(
      'payment_completed',
      { order_id: 'order-urgent-1', payment_status: 'paid' },
      { sendInstantly: true }
    );

    await vi.waitFor(() => {
      expect(mocks.initializePostHogBrowser).toHaveBeenCalledOnce();
    });
    expect(mocks.cancelIdleBoot).toHaveBeenCalled();
    expect(mocks.waitForLcpWindowEnd).not.toHaveBeenCalled();
  });

  it('boots immediately on mount if a sendInstantly event was queued before bootstrap mounted', async () => {
    vi.stubGlobal('location', {
      href: 'https://usebaci.com/ogabassey/order-success',
      pathname,
    });
    const clientEvents = await import('@/lib/posthog/capture-client-event');
    clientEvents.captureClientEvent(
      'payment_completed',
      { order_id: 'order-premounted-1', payment_status: 'paid' },
      { sendInstantly: true }
    );

    const { PostHogClientBootstrap } = await import(
      './posthog-client-bootstrap'
    );
    render(<PostHogClientBootstrap />);

    await vi.waitFor(() => {
      expect(mocks.initializePostHogBrowser).toHaveBeenCalledOnce();
    });
    expect(mocks.waitForLcpWindowEnd).not.toHaveBeenCalled();
  });

  it('aborts an active LCP wait if sendInstantly arrives mid-boot', async () => {
    vi.useFakeTimers();
    try {
      let aborted = false;
      mocks.waitForLcpWindowEnd.mockImplementationOnce(
        (_t?: number, _q?: number, signal?: AbortSignal) =>
          new Promise<undefined>((resolve) => {
            signal?.addEventListener(
              'abort',
              () => {
                aborted = true;
                resolve(undefined);
              },
              { once: true }
            );
          })
      );
      vi.stubGlobal('location', {
        href: 'https://usebaci.com/ogabassey/order-success',
        pathname,
      });
      const clientEvents = await import('@/lib/posthog/capture-client-event');
      const { PostHogClientBootstrap } = await import(
        './posthog-client-bootstrap'
      );

      render(<PostHogClientBootstrap />);
      const scheduledBoot = mocks.scheduleIdleBoot.mock.calls.at(-1)?.[0];
      scheduledBoot?.('idle');

      expect(mocks.waitForLcpWindowEnd).toHaveBeenCalledOnce();
      expect(mocks.initializePostHogBrowser).not.toHaveBeenCalled();

      clientEvents.captureClientEvent(
        'payment_completed',
        { order_id: 'order-mid-lcp-1', payment_status: 'paid' },
        { sendInstantly: true }
      );

      await vi.advanceTimersByTimeAsync(0);
      expect(aborted).toBe(true);
      await vi.waitFor(() => {
        expect(mocks.initializePostHogBrowser).toHaveBeenCalledOnce();
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
