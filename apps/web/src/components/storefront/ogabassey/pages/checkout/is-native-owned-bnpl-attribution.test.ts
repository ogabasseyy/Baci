import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isNativeOwnedBnplAttribution } from './is-native-owned-bnpl-attribution';

describe('isNativeOwnedBnplAttribution', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.history.replaceState({}, '', '/ogabassey/checkout/bnpl');
    delete window.ReactNativeWebView;
  });

  afterEach(() => {
    window.sessionStorage.clear();
    window.history.replaceState({}, '', '/');
    delete window.ReactNativeWebView;
  });

  it('returns false on standard web browser visits', () => {
    window.history.replaceState(
      {},
      '',
      '/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-1'
    );

    expect(isNativeOwnedBnplAttribution('order-1')).toBe(false);
  });

  it('returns true inside a native BNPL WebView', () => {
    window.ReactNativeWebView = { postMessage: vi.fn() };

    expect(isNativeOwnedBnplAttribution('order-1')).toBe(true);
  });

  it('returns true for attribution=native and persists an order-scoped sessionStorage claim', () => {
    window.history.replaceState(
      {},
      '',
      '/ogabassey/checkout/bnpl?gateway=credit_direct&orderId=order-1&attribution=native'
    );

    expect(isNativeOwnedBnplAttribution('order-1')).toBe(true);

    // Simulate Credit Direct SDK redirecting back without the query param.
    window.history.replaceState(
      {},
      '',
      '/ogabassey/checkout/bnpl?orderId=order-1&creditDirectCompletion=txn-1'
    );

    expect(isNativeOwnedBnplAttribution('order-1')).toBe(true);
    // Unrelated orders in the same browser session stay web-attributed.
    expect(isNativeOwnedBnplAttribution('order-2')).toBe(false);
  });
});
