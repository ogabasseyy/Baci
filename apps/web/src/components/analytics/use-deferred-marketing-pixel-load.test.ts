import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PIXEL_IDLE_DELAY_MS } from '@/lib/analytics/schedule-marketing-pixel-load';
import {
  useConsentSnapshot,
  useDeferredMarketingPixelLoad,
} from './use-deferred-marketing-pixel-load';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('useDeferredMarketingPixelLoad', () => {
  it('defers loading on non-conversion routes until user interaction', () => {
    const { result } = renderHook(() =>
      useDeferredMarketingPixelLoad({
        enabled: true,
        pathname: '/blog/iphone-17-review',
      })
    );

    expect(result.current).toBe(false);

    act(() => {
      window.dispatchEvent(new Event('pointerdown'));
    });

    expect(result.current).toBe(true);
  });

  it('loads after post-load idle fallback when no interaction occurs', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');

    const { result } = renderHook(() =>
      useDeferredMarketingPixelLoad({
        enabled: true,
        pathname: '/',
      })
    );

    expect(result.current).toBe(false);

    act(() => {
      window.dispatchEvent(new Event('load'));
      vi.advanceTimersByTime(DEFAULT_PIXEL_IDLE_DELAY_MS - 1);
    });
    expect(result.current).toBe(false);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe(true);
  });

  it('loads immediately without delay on checkout and order-success routes', () => {
    const { result: checkoutResult } = renderHook(() =>
      useDeferredMarketingPixelLoad({
        enabled: true,
        pathname: '/checkout',
      })
    );
    expect(checkoutResult.current).toBe(true);

    const { result: successResult } = renderHook(() =>
      useDeferredMarketingPixelLoad({
        enabled: true,
        pathname: '/ogabassey/order-success',
      })
    );
    expect(successResult.current).toBe(true);
  });

  it('flips immediately when navigating to checkout before the idle trigger fires', () => {
    const { result, rerender } = renderHook(
      ({ pathname }: { pathname: string }) =>
        useDeferredMarketingPixelLoad({ enabled: true, pathname }),
      { initialProps: { pathname: '/' } }
    );

    expect(result.current).toBe(false);

    rerender({ pathname: '/checkout' });
    expect(result.current).toBe(true);
  });

  it('falls back to window.location.pathname and reacts to SPA pathname events when pathname prop is omitted', () => {
    window.history.replaceState(null, '', '/blog/review');

    const { result } = renderHook(() =>
      useDeferredMarketingPixelLoad({ enabled: true })
    );

    expect(result.current).toBe(false);

    act(() => {
      window.history.pushState(null, '', '/checkout');
      window.dispatchEvent(
        new CustomEvent('baci:pathname-change', { detail: '/checkout' })
      );
    });

    expect(result.current).toBe(true);
  });

  it('stays disabled when consent or pixel validation is false', () => {
    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useDeferredMarketingPixelLoad({ enabled, pathname: '/checkout' }),
      { initialProps: { enabled: false } }
    );

    expect(result.current).toBe(false);

    act(() => {
      window.dispatchEvent(new Event('pointerdown'));
    });
    expect(result.current).toBe(false);

    rerender({ enabled: true });
    expect(result.current).toBe(true);
  });
});

describe('useConsentSnapshot', () => {
  it('re-reads snapshots on cookie-consent-updated and consent storage events', () => {
    let allowed = false;
    const { result } = renderHook(() => useConsentSnapshot(() => allowed));

    expect(result.current).toBe(false);

    act(() => {
      allowed = true;
      window.dispatchEvent(new Event('cookie-consent-updated'));
    });
    expect(result.current).toBe(true);

    act(() => {
      allowed = false;
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'unrelated-key' })
      );
    });
    expect(result.current).toBe(true);

    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'baci-cookie-consent' })
      );
    });
    expect(result.current).toBe(false);
  });
});
