import posthog from 'posthog-js';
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
    expect(
      disablePostHogScrollContextReflow(instance, {
        disable_scroll_properties: true,
        capture_heatmaps: undefined,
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

  it('restores original scrollManager methods when runtime config re-enables heatmaps or scroll properties', () => {
    const resetContext = vi.fn(() => ({ maxScrollY: 80 }));
    const startMeasuringScrollPosition = vi.fn();
    const instance = {
      scrollManager: {
        resetContext,
        startMeasuringScrollPosition,
      },
    };

    expect(
      disablePostHogScrollContextReflow(instance, {
        disable_scroll_properties: true,
        capture_heatmaps: false,
      })
    ).toBe(true);
    expect(instance.scrollManager.resetContext).not.toBe(resetContext);

    // Calling again while still disabled must not lose the original reference.
    expect(
      disablePostHogScrollContextReflow(instance, {
        disable_scroll_properties: true,
        capture_heatmaps: false,
      })
    ).toBe(true);

    expect(
      disablePostHogScrollContextReflow(instance, {
        disable_scroll_properties: true,
        capture_heatmaps: true,
      })
    ).toBe(false);
    expect(instance.scrollManager.resetContext).toBe(resetContext);
    expect(instance.scrollManager.startMeasuringScrollPosition).toBe(
      startMeasuringScrollPosition
    );
  });

  it('returns false without throwing and rolls back partial writes if scrollManager properties are read-only', () => {
    const frozenManager = Object.freeze({
      resetContext: vi.fn(),
      startMeasuringScrollPosition: vi.fn(),
    });

    expect(
      disablePostHogScrollContextReflow(
        { scrollManager: frozenManager },
        {
          disable_scroll_properties: true,
          capture_heatmaps: false,
        }
      )
    ).toBe(false);

    const originalStart = vi.fn();
    const originalReset = vi.fn();
    const halfWritableManager: {
      resetContext: () => void;
      startMeasuringScrollPosition: () => void;
    } = {
      resetContext: originalReset,
      startMeasuringScrollPosition: originalStart,
    };
    Object.defineProperty(halfWritableManager, 'startMeasuringScrollPosition', {
      value: originalStart,
      writable: false,
      configurable: true,
    });

    expect(
      disablePostHogScrollContextReflow(
        { scrollManager: halfWritableManager },
        {
          disable_scroll_properties: true,
          capture_heatmaps: false,
        }
      )
    ).toBe(false);
    expect(halfWritableManager.resetContext).toBe(originalReset);
    expect(halfWritableManager.startMeasuringScrollPosition).toBe(
      originalStart
    );
  });

  it('patches and restores the installed posthog-js scrollManager methods', () => {
    const scrollManager = (
      posthog as unknown as {
        scrollManager?: {
          resetContext?: () => unknown;
          startMeasuringScrollPosition?: () => void;
        };
      }
    ).scrollManager;
    expect(scrollManager).toBeDefined();
    expect(typeof scrollManager?.resetContext).toBe('function');
    expect(typeof scrollManager?.startMeasuringScrollPosition).toBe('function');

    const originalReset = scrollManager?.resetContext;
    const originalStart = scrollManager?.startMeasuringScrollPosition;

    try {
      expect(
        disablePostHogScrollContextReflow(posthog, {
          disable_scroll_properties: true,
          capture_heatmaps: false,
        })
      ).toBe(true);
      expect(scrollManager?.resetContext).not.toBe(originalReset);
      expect(scrollManager?.resetContext?.()).toBeUndefined();
      expect(scrollManager?.startMeasuringScrollPosition).not.toBe(
        originalStart
      );

      expect(
        disablePostHogScrollContextReflow(posthog, {
          disable_scroll_properties: false,
          capture_heatmaps: false,
        })
      ).toBe(false);
      expect(scrollManager?.resetContext).toBe(originalReset);
      expect(scrollManager?.startMeasuringScrollPosition).toBe(originalStart);
    } finally {
      disablePostHogScrollContextReflow(posthog, {
        disable_scroll_properties: false,
        capture_heatmaps: false,
      });
    }
  });
});
