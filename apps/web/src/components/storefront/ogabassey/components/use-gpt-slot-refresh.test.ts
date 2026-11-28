import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AD_CONFIG } from '../config/ads';
import { useGptSlotRefresh } from './use-gpt-slot-refresh';

describe('useGptSlotRefresh', () => {
  let refreshMock: ReturnType<typeof vi.fn>;
  let slotRef: { current: googletag.Slot | null };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-28T12:00:00Z'));
    refreshMock = vi.fn();
    slotRef = { current: {} as googletag.Slot };

    window.googletag = {
      cmd: {
        push: (fn: () => void) => {
          fn();
          return 1;
        },
      },
      pubads: () => ({ refresh: refreshMock }),
    } as unknown as typeof window.googletag;
  });

  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(document, 'visibilityState');
  });

  it('does not refresh on initial mount, refreshes on user key change, and enforces cooldown', () => {
    const { rerender } = renderHook(
      ({ refreshKey }: { refreshKey: string }) =>
        useGptSlotRefresh({
          config: AD_CONFIG.SIDEBAR_HALF_PAGE,
          isActive: true,
          minIntervalMs: 30_000,
          refreshKey,
          slotRef,
        }),
      { initialProps: { refreshKey: 'page-1' } }
    );

    expect(refreshMock).not.toHaveBeenCalled();

    rerender({ refreshKey: 'page-2' });
    expect(refreshMock).toHaveBeenCalledTimes(1);
    expect(refreshMock).toHaveBeenCalledWith([slotRef.current]);

    // Rapid filter click 5s later is throttled by the 30s cooldown.
    vi.advanceTimersByTime(5_000);
    rerender({ refreshKey: 'page-3' });
    expect(refreshMock).toHaveBeenCalledTimes(1);

    // After 30s elapsed, next user key change refreshes cleanly.
    vi.advanceTimersByTime(25_000);
    rerender({ refreshKey: 'page-4' });
    expect(refreshMock).toHaveBeenCalledTimes(2);
  });

  it('treats numeric zero as a valid refreshKey change', () => {
    const { rerender } = renderHook(
      ({ refreshKey }: { refreshKey: number }) =>
        useGptSlotRefresh({
          config: AD_CONFIG.SIDEBAR_HALF_PAGE,
          isActive: true,
          refreshKey,
          slotRef,
        }),
      { initialProps: { refreshKey: 12 } }
    );

    rerender({ refreshKey: 0 });
    expect(refreshMock).toHaveBeenCalledTimes(1);
  });

  it('skips refresh when the tab is hidden', () => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });

    const { rerender } = renderHook(
      ({ refreshKey }: { refreshKey: string }) =>
        useGptSlotRefresh({
          config: AD_CONFIG.BLOG_SIDEBAR,
          isActive: true,
          refreshKey,
          slotRef,
        }),
      { initialProps: { refreshKey: 'All' } }
    );

    rerender({ refreshKey: 'Reviews' });
    expect(refreshMock).not.toHaveBeenCalled();
  });
});
