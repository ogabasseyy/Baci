// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { isNativeBnplWebView } from './is-native-bnpl-web-view';

describe('isNativeBnplWebView', () => {
  afterEach(() => {
    delete (window as { ReactNativeWebView?: unknown }).ReactNativeWebView;
  });

  it('returns false when ReactNativeWebView bridge is absent', () => {
    delete (window as { ReactNativeWebView?: unknown }).ReactNativeWebView;
    expect(isNativeBnplWebView()).toBe(false);
  });

  it('returns true when ReactNativeWebView bridge is attached', () => {
    (
      window as { ReactNativeWebView?: { postMessage: () => void } }
    ).ReactNativeWebView = { postMessage: () => undefined };
    expect(isNativeBnplWebView()).toBe(true);
  });
});
