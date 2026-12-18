import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearCreditDirectPopupMarker,
  writeCreditDirectPopupMarker,
} from '../credit-direct-popup-return';
import { useCreditDirectScriptPreload } from './use-credit-direct-script-preload';

const mockLoadCreditDirectScript =
  vi.fn<(options?: { preload?: boolean }) => Promise<void>>();

vi.mock('@/lib/credit-direct-script-loader', () => ({
  loadCreditDirectScript: (options?: { preload?: boolean }) =>
    mockLoadCreditDirectScript(options),
}));

describe('useCreditDirectScriptPreload', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    mockLoadCreditDirectScript.mockResolvedValue(undefined);
  });

  afterEach(() => {
    window.sessionStorage.clear();
  });

  it('does not preload when disabled', () => {
    renderHook(() =>
      useCreditDirectScriptPreload({
        enabled: false,
        orderId: 'order-1',
      })
    );

    expect(mockLoadCreditDirectScript).not.toHaveBeenCalled();
  });

  it('does not preload when orderId is missing', () => {
    renderHook(() =>
      useCreditDirectScriptPreload({
        enabled: true,
        orderId: null,
      })
    );

    expect(mockLoadCreditDirectScript).not.toHaveBeenCalled();
  });

  it('skips preloading when a popup return marker exists for the order', () => {
    writeCreditDirectPopupMarker('order-1', 'txn-123');

    renderHook(() =>
      useCreditDirectScriptPreload({
        enabled: true,
        orderId: 'order-1',
      })
    );

    expect(mockLoadCreditDirectScript).not.toHaveBeenCalled();
  });

  it('starts preloading when enabled for an order without a popup marker', () => {
    renderHook(() =>
      useCreditDirectScriptPreload({
        enabled: true,
        orderId: 'order-1',
      })
    );

    expect(mockLoadCreditDirectScript).toHaveBeenCalledTimes(1);
    expect(mockLoadCreditDirectScript).toHaveBeenCalledWith({ preload: true });
  });

  it('preloads on retry after a popup marker is cleared and enabled flips true', () => {
    writeCreditDirectPopupMarker('order-1', 'txn-123');

    const { rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useCreditDirectScriptPreload({
          enabled,
          orderId: 'order-1',
        }),
      { initialProps: { enabled: false } }
    );

    expect(mockLoadCreditDirectScript).not.toHaveBeenCalled();

    clearCreditDirectPopupMarker('order-1');
    rerender({ enabled: true });

    expect(mockLoadCreditDirectScript).toHaveBeenCalledTimes(1);
  });

  it('swallows best-effort preload rejections without an unhandled rejection', async () => {
    vi.useFakeTimers();
    const unhandledRejections: unknown[] = [];
    const onUnhandledRejection = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on('unhandledRejection', onUnhandledRejection);

    try {
      mockLoadCreditDirectScript.mockRejectedValueOnce(
        new Error('3G script timeout')
      );

      renderHook(() =>
        useCreditDirectScriptPreload({
          enabled: true,
          orderId: 'order-1',
        })
      );

      await vi.runAllTimersAsync();

      expect(mockLoadCreditDirectScript).toHaveBeenCalledTimes(1);
      expect(unhandledRejections).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandledRejection);
      vi.useRealTimers();
    }
  });
});
