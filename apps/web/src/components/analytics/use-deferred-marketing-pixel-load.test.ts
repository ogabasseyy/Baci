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

  it('latches immediately on conversion routes and stays loaded when navigating to browsing routes', async () => {
    const { result, rerender } = renderHook(
      ({ enabled, pathname }: { enabled: boolean; pathname: string }) =>
        useDeferredMarketingPixelLoad({ enabled, pathname }),
      { initialProps: { enabled: true, pathname: '/checkout' } }
    );

    expect(result.current).toBe(true);
    await act(async () => {});

    rerender({ enabled: true, pathname: '/blog/review' });
    expect(result.current).toBe(true);

    // Revoking consent must still unmount the pixel immediately.
    rerender({ enabled: false, pathname: '/blog/review' });
    expect(result.current).toBe(false);
  });

  it('flips immediately when navigating from browsing to checkout before the idle trigger fires', () => {
    const { result, rerender } = renderHook(
      ({ pathname }: { pathname: string }) =>
        useDeferredMarketingPixelLoad({ enabled: true, pathname }),
      { initialProps: { pathname: '/' } }
    );

    expect(result.current).toBe(false);

    rerender({ pathname: '/checkout' });
    expect(result.current).toBe(true);
  });

  it('does not latch on conversion routes while disabled and stays gated on consent', async () => {
    const { result, rerender } = renderHook(
      ({ enabled, pathname }: { enabled: boolean; pathname: string }) =>
        useDeferredMarketingPixelLoad({ enabled, pathname }),
      { initialProps: { enabled: false, pathname: '/checkout' } }
    );

    expect(result.current).toBe(false);
    await act(async () => {});

    // Visiting checkout while consent is denied must not latch once moving back to /.
    rerender({ enabled: false, pathname: '/' });
    rerender({ enabled: true, pathname: '/' });
    expect(result.current).toBe(false);

    rerender({ enabled: true, pathname: '/checkout' });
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
