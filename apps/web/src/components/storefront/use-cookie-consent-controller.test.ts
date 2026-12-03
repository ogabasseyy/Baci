import { act, cleanup, fireEvent, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getStoredConsent } from '@/lib/consent-mode';
import { useCookieConsentController } from './use-cookie-consent-controller';

const mocks = vi.hoisted(() => ({
  waitForLcpWindowEnd: vi.fn(async () => undefined),
}));

vi.mock('@/lib/posthog/wait-for-lcp', () => ({
  waitForLcpWindowEnd: mocks.waitForLcpWindowEnd,
}));

async function settlePromptDelay() {
  await act(async () => {
    await Promise.resolve();
  });
  act(() => {
    vi.advanceTimersByTime(6000);
  });
}

describe('useCookieConsentController', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    mocks.waitForLcpWindowEnd.mockReset();
    mocks.waitForLcpWindowEnd.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('persists edited categories and publishes only the saved choice', async () => {
    const onConsent = vi.fn();
    window.addEventListener('cookie-consent-updated', onConsent);
    try {
      const { result } = renderHook(useCookieConsentController);
      await settlePromptDelay();
      expect(result.current.isVisible).toBe(true);
      act(() => {
        result.current.setShowDetails(true);
        result.current.setPreferences((previous) => ({
          ...previous,
          analytics: true,
          functional: false,
        }));
      });
      expect(result.current.showDetails).toBe(true);
      expect(getStoredConsent()).toBeNull();
      act(() => result.current.savePreferences());
      expect(getStoredConsent()).toMatchObject({
        necessary: true,
        analytics: true,
        marketing: false,
        functional: false,
      });
      expect(onConsent).toHaveBeenCalledTimes(1);
      expect(onConsent.mock.calls[0][0].detail).toEqual({
        necessary: true,
        analytics: true,
        marketing: false,
        functional: false,
      });
      expect(result.current.isClosing).toBe(true);
      act(() => vi.advanceTimersByTime(200));
      expect(result.current.isVisible).toBe(false);
    } finally {
      window.removeEventListener('cookie-consent-updated', onConsent);
    }
  });

  it('retains the prompt without granting consent after a failed write and permits retry', async () => {
    const gtag = vi.fn();
    vi.stubGlobal('gtag', gtag);
    const writeConsent = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('Storage full', 'QuotaExceededError');
      });
    const { result } = renderHook(useCookieConsentController);
    await settlePromptDelay();
    act(() => result.current.acceptAll());
    expect(result.current.hasStorageError).toBe(true);
    expect(result.current.isVisible).toBe(true);
    expect(result.current.isClosing).toBe(false);
    expect(getStoredConsent()).toBeNull();
    expect(gtag).not.toHaveBeenCalled();
    writeConsent.mockRestore();
    act(() => result.current.acceptNecessary());
    expect(result.current.hasStorageError).toBe(false);
    expect(getStoredConsent()).toMatchObject({
      functional: false,
      analytics: false,
      marketing: false,
    });
    expect(gtag).toHaveBeenCalledWith(
      'consent',
      'update',
      expect.objectContaining({
        functionality_storage: 'denied',
        personalization_storage: 'denied',
        security_storage: 'granted',
      })
    );
  });

  it('offers consent when reading storage is denied', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Storage denied', 'SecurityError');
    });
    const { result } = renderHook(useCookieConsentController);
    await settlePromptDelay();
    expect(result.current.isVisible).toBe(true);
    expect(result.current.preferences).toMatchObject({
      analytics: false,
      marketing: false,
    });
  });

  it.each([
    'null',
    '[]',
    JSON.stringify({
      necessary: true,
      analytics: false,
      marketing: 'false',
      functional: true,
    }),
    JSON.stringify({ analytics: true }),
  ])('offers a fresh prompt for invalid stored preferences %s', async (saved) => {
    localStorage.setItem('baci-cookie-consent', saved);
    const { result } = renderHook(useCookieConsentController);
    await settlePromptDelay();
    expect(result.current.isVisible).toBe(true);
    expect(result.current.preferences.marketing).toBe(false);
  });

  it('waits for LCP window end plus 6000ms on cold loads', async () => {
    let resolveLcp: () => void = () => undefined;
    mocks.waitForLcpWindowEnd.mockReturnValueOnce(
      new Promise<undefined>((resolve) => {
        resolveLcp = () => resolve(undefined);
      })
    );

    const { result } = renderHook(useCookieConsentController);

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(result.current.isVisible).toBe(false);

    await act(async () => {
      resolveLcp();
      await Promise.resolve();
    });

    act(() => {
      vi.advanceTimersByTime(5999);
    });
    expect(result.current.isVisible).toBe(false);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.isVisible).toBe(true);
  });

  it('waits for the first click to complete instead of mounting synchronously on pointerdown', () => {
    mocks.waitForLcpWindowEnd.mockReturnValueOnce(new Promise(() => undefined));

    const { result } = renderHook(useCookieConsentController);
    expect(result.current.isVisible).toBe(false);

    // pointerdown must NOT mount the fixed bottom banner synchronously or it
    // would intercept the completing pointerup/click on a bottom control.
    act(() => {
      fireEvent.pointerDown(window);
    });
    expect(result.current.isVisible).toBe(false);

    act(() => {
      fireEvent.click(window);
    });
    expect(result.current.isVisible).toBe(false);

    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(result.current.isVisible).toBe(true);
  });

  it('cancels the pending prompt timer on unmount', async () => {
    const { unmount } = renderHook(useCookieConsentController);
    await act(async () => {
      await Promise.resolve();
    });
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels the pending exit timer on unmount', async () => {
    const { result, unmount } = renderHook(useCookieConsentController);
    await settlePromptDelay();
    const schedule = vi.spyOn(window, 'setTimeout');
    const cancel = vi.spyOn(window, 'clearTimeout');
    act(() => result.current.acceptAll());
    const exitTimerIndex = schedule.mock.calls.findIndex(
      ([, delay]) => delay === 200
    );
    expect(exitTimerIndex).toBeGreaterThanOrEqual(0);
    const exitTimer = schedule.mock.results[exitTimerIndex].value;
    unmount();
    expect(cancel).toHaveBeenCalledWith(exitTimer);
  });
});
