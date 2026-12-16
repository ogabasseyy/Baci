// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureClientEvent } from '@/lib/posthog/capture-client-event';
import {
  captureCreditDirectInitFailed,
  classifyCreditDirectInitFailureReason,
} from './capture-credit-direct-init-failed';

vi.mock('@/lib/posthog/capture-client-event', () => ({
  captureClientEvent: vi.fn(),
}));

describe('captureCreditDirectInitFailed', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete (window as { ReactNativeWebView?: unknown }).ReactNativeWebView;
  });

  afterEach(() => {
    delete (window as { ReactNativeWebView?: unknown }).ReactNativeWebView;
  });

  it('classifies script-load and setup failures cleanly', () => {
    expect(
      classifyCreditDirectInitFailureReason(
        'Failed to load Credit Direct script'
      )
    ).toBe('script_load_failed');
    expect(
      classifyCreditDirectInitFailureReason(
        'Timed out loading Credit Direct script'
      )
    ).toBe('script_load_timeout');
    expect(
      classifyCreditDirectInitFailureReason('Credit Direct SDK failed to load')
    ).toBe('sdk_missing_after_load');
    expect(
      classifyCreditDirectInitFailureReason('Failed to initialize Credit Direct')
    ).toBe('sign_request_failed');
    expect(
      classifyCreditDirectInitFailureReason('Payment preparation failed')
    ).toBe('popup_setup_failed');
    expect(classifyCreditDirectInitFailureReason('Unexpected timeout')).toBe(
      'init_failed'
    );
  });

  it('emits allowlisted diagnostic metadata without forwarding arbitrary SDK text', () => {
    captureCreditDirectInitFailed({
      amount: 530168.18,
      currency: 'NGN',
      merchantSlug: 'ogabassey',
      orderId: 'order-1',
      orderNumber: 'ORD-100',
      reason: 'Unexpected SDK payload secret=abc123 customer=ada@example.com',
      source: 'bnpl_launcher',
    });

    expect(captureClientEvent).toHaveBeenCalledWith(
      'credit_direct_checkout_init_failed',
      {
        amount: 530168.18,
        currency: 'NGN',
        is_native_webview: false,
        merchant_slug: 'ogabassey',
        order_id: 'order-1',
        order_number: 'ORD-100',
        payment_method: 'credit_direct',
        reason_code: 'init_failed',
        error_message: 'Credit Direct checkout initialization failed',
        source: 'bnpl_launcher',
      }
    );
  });

  it('still emits inside native BNPL WebView with is_native_webview=true', () => {
    (
      window as { ReactNativeWebView?: { postMessage: () => void } }
    ).ReactNativeWebView = { postMessage: vi.fn() };

    captureCreditDirectInitFailed({
      amount: 530168.18,
      merchantSlug: 'ogabassey',
      orderId: 'order-1',
      reason: 'Failed to load Credit Direct script',
      source: 'bnpl_launcher',
    });

    expect(captureClientEvent).toHaveBeenCalledWith(
      'credit_direct_checkout_init_failed',
      expect.objectContaining({
        is_native_webview: true,
        reason_code: 'script_load_failed',
        error_message: 'Failed to load Credit Direct checkout script',
        source: 'bnpl_launcher',
      })
    );
  });

  it('never throws when telemetry delivery fails so recovery cleanup still runs', () => {
    vi.mocked(captureClientEvent).mockImplementationOnce(() => {
      throw new Error('posthog unavailable');
    });

    expect(() =>
      captureCreditDirectInitFailed({
        amount: 5000,
        orderId: 'order-1',
        reason: 'Failed to load Credit Direct script',
        source: 'bnpl_launcher',
      })
    ).not.toThrow();
  });

  it('forwards safe bounded script-load diagnostics without leaking raw reasons', () => {
    captureCreditDirectInitFailed({
      amount: 12000,
      attemptCount: 3,
      elapsedMs: 2642,
      isOnline: false,
      merchantSlug: 'ogabassey',
      orderId: 'order-2',
      preloadFailed: true,
      reason: 'Failed to load Credit Direct script',
      source: 'bnpl_launcher',
    });

    expect(captureClientEvent).toHaveBeenCalledWith(
      'credit_direct_checkout_init_failed',
      expect.objectContaining({
        attempt_count: 3,
        elapsed_ms: 2642,
        is_online: false,
        preload_failed: true,
        reason_code: 'script_load_failed',
      })
    );
  });

  it('clamps oversized diagnostics and drops non-finite or negative values', () => {
    captureCreditDirectInitFailed({
      attemptCount: 99,
      elapsedMs: 999_999,
      orderId: 'order-3',
      reason: 'Failed to load Credit Direct script',
      source: 'checkout_redirect',
    });

    expect(captureClientEvent).toHaveBeenLastCalledWith(
      'credit_direct_checkout_init_failed',
      expect.objectContaining({
        attempt_count: 20,
        elapsed_ms: 300_000,
      })
    );

    captureCreditDirectInitFailed({
      attemptCount: -1,
      elapsedMs: Number.NaN,
      orderId: 'order-4',
      reason: 'Failed to load Credit Direct script',
      source: 'place_order_checkout',
    });

    const payload = vi.mocked(captureClientEvent).mock.calls.at(-1)?.[1] as Record<
      string,
      unknown
    >;
    expect(payload).not.toHaveProperty('attempt_count');
    expect(payload).not.toHaveProperty('elapsed_ms');
    expect(payload).not.toHaveProperty('is_online');
    expect(payload).not.toHaveProperty('preload_failed');
  });
});
