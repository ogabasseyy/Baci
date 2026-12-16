// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CREDIT_DIRECT_SCRIPT_URL,
  CreditDirectScriptLoadError,
  isCreditDirectLoaded,
  loadSingleScriptAttempt,
} from './credit-direct-script-dom';

describe('credit-direct-script-dom', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    delete (window as { Connect?: unknown }).Connect;
    vi.useFakeTimers();
  });

  afterEach(() => {
    document.head.innerHTML = '';
    delete (window as { Connect?: unknown }).Connect;
    vi.useRealTimers();
  });

  it('constructs CreditDirectScriptLoadError with safe diagnostics', () => {
    const error = new CreditDirectScriptLoadError(
      'Failed to load Credit Direct script',
      {
        attemptCount: 3,
        elapsedMs: 2600,
        isOnline: true,
        preloadFailed: true,
      }
    );

    expect(error.name).toBe('CreditDirectScriptLoadError');
    expect(error.message).toBe('Failed to load Credit Direct script');
    expect(error.attemptCount).toBe(3);
    expect(error.elapsedMs).toBe(2600);
    expect(error.isOnline).toBe(true);
    expect(error.preloadFailed).toBe(true);
  });

  it('detects window.Connect function presence cleanly', () => {
    expect(isCreditDirectLoaded()).toBe(false);
    (window as { Connect?: unknown }).Connect = vi.fn();
    expect(isCreditDirectLoaded()).toBe(true);
  });

  it('removes failed script tag and rejects when script errors', async () => {
    const promise = loadSingleScriptAttempt(false, 1);
    const script = document.head.querySelector('script');
    expect(script?.getAttribute('src')).toBe(
      `${CREDIT_DIRECT_SCRIPT_URL}?retry=1`
    );

    script?.dispatchEvent(new Event('error'));

    await expect(promise).rejects.toThrow(
      'Failed to load Credit Direct script'
    );
    expect(document.head.querySelector('script')).toBeNull();
  });

  it('rejects when script loads without defining window.Connect', async () => {
    const promise = loadSingleScriptAttempt(false, 0);
    const script = document.head.querySelector('script');

    script?.dispatchEvent(new Event('load'));

    await expect(promise).rejects.toThrow('Credit Direct SDK failed to load');
  });

  it('supports cancelling an in-flight attempt cleanly', async () => {
    let cancelFn: (() => void) | undefined;
    const promise = loadSingleScriptAttempt(false, 0, (cancel) => {
      cancelFn = cancel;
    });

    expect(document.head.querySelector('script')).not.toBeNull();
    cancelFn?.();
    await expect(promise).resolves.toBeUndefined();
    expect(document.head.querySelector('script')).toBeNull();
  });
});
