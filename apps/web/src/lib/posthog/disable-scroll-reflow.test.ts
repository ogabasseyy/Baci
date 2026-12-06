import { describe, expect, it, vi } from 'vitest';
import { disablePostHogScrollContextReflow } from './disable-scroll-reflow';

describe('disablePostHogScrollContextReflow', () => {
  it('neutralizes scrollManager.resetContext and startMeasuringScrollPosition when scroll properties and heatmaps are disabled', () => {
    const resetContext = vi.fn(() => ({ maxScrollY: 120 }));
    const startMeasuringScrollPosition = vi.fn();
    const instance = {
      scrollManager: {
        resetContext,
        startMeasuringScrollPosition,
      },
    };

    const patched = disablePostHogScrollContextReflow(instance, {
      disable_scroll_properties: true,
      capture_heatmaps: false,
    });

    expect(patched).toBe(true);
    expect(instance.scrollManager.resetContext()).toBeUndefined();
    expect(
      instance.scrollManager.startMeasuringScrollPosition()
    ).toBeUndefined();
    expect(resetContext).not.toHaveBeenCalled();
    expect(startMeasuringScrollPosition).not.toHaveBeenCalled();
  });

  it('leaves scrollManager untouched when disable_scroll_properties is false or undefined', () => {
    const resetContext = vi.fn(() => ({ maxScrollY: 50 }));
    const startMeasuringScrollPosition = vi.fn();
    const instance = {
      scrollManager: {
        resetContext,
        startMeasuringScrollPosition,
      },
    };

    expect(
      disablePostHogScrollContextReflow(instance, {
        disable_scroll_properties: false,
        capture_heatmaps: false,
      })
    ).toBe(false);
    expect(
      disablePostHogScrollContextReflow(instance, {
        capture_heatmaps: false,
      })
    ).toBe(false);
    expect(instance.scrollManager.resetContext).toBe(resetContext);
    expect(instance.scrollManager.startMeasuringScrollPosition).toBe(
      startMeasuringScrollPosition
    );
  });

  it('leaves scrollManager untouched when heatmaps are enabled', () => {
    const resetContext = vi.fn();
    const instance = {
      scrollManager: {
        resetContext,
      },
    };

    expect(
      disablePostHogScrollContextReflow(instance, {
        disable_scroll_properties: true,
        capture_heatmaps: true,
      })
    ).toBe(false);
    expect(
      disablePostHogScrollContextReflow(instance, {
        disable_scroll_properties: true,
        capture_heatmaps: { flush_interval_milliseconds: 1000 },
      })
    ).toBe(false);
    expect(instance.scrollManager.resetContext).toBe(resetContext);
  });

  it('returns false safely when scrollManager is absent or non-object', () => {
    expect(
      disablePostHogScrollContextReflow(null, {
        disable_scroll_properties: true,
        capture_heatmaps: false,
      })
    ).toBe(false);
    expect(
      disablePostHogScrollContextReflow(
        {},
        {
          disable_scroll_properties: true,
          capture_heatmaps: false,
        }
      )
    ).toBe(false);
  });
});
