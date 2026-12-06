import type { PostHogConfig } from 'posthog-js';

interface PostHogScrollManager {
  resetContext?: () => unknown;
  startMeasuringScrollPosition?: () => void;
}

interface PostHogInstanceWithScrollManager {
  scrollManager?: PostHogScrollManager;
}

interface SavedScrollManagerMethods {
  hasResetContext: boolean;
  hasStartMeasuringScrollPosition: boolean;
  resetContext: PostHogScrollManager['resetContext'];
  startMeasuringScrollPosition: PostHogScrollManager['startMeasuringScrollPosition'];
}

export type DisablePostHogScrollReflowConfig = Pick<
  PostHogConfig,
  'capture_heatmaps' | 'disable_scroll_properties'
>;

// Tracks unpatched methods per PostHog scrollManager (verified against
// posthog-js@1.396.6) so repeated calls remain idempotent and runtime config
// updates that re-enable scroll properties or heatmaps can restore them.
const originalScrollManagerMethods = new WeakMap<
  PostHogScrollManager,
  SavedScrollManagerMethods
>();

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function restoreScrollManagerMethods(
  scrollManager: PostHogScrollManager
): void {
  const saved = originalScrollManagerMethods.get(scrollManager);
  if (!saved) {
    return;
  }

  try {
    if (saved.hasResetContext) {
      scrollManager.resetContext = saved.resetContext;
    } else {
      delete scrollManager.resetContext;
    }

    if (saved.hasStartMeasuringScrollPosition) {
      scrollManager.startMeasuringScrollPosition =
        saved.startMeasuringScrollPosition;
    } else {
      delete scrollManager.startMeasuringScrollPosition;
    }
  } catch {
    return;
  } finally {
    originalScrollManagerMethods.delete(scrollManager);
  }
}

/**
 * Neutralizes PostHog SDK scroll-geometry measurement (`scrollHeight` /
 * `clientHeight`) when scroll properties and heatmaps are disabled, and
 * restores the original methods if a subsequent runtime config re-enables them.
 * Setting `disable_scroll_properties: true` skips scroll/resize listeners, while
 * neutralizing `scrollManager.resetContext` also stops `PageViewManager` from
 * scheduling `setTimeout(_updateScrollData, 0)` forced reflows.
 */
export function disablePostHogScrollContextReflow(
  instance: unknown,
  config: DisablePostHogScrollReflowConfig
): boolean {
  if (!isObjectRecord(instance)) {
    return false;
  }

  const candidate = (instance as PostHogInstanceWithScrollManager)
    .scrollManager;
  if (!isObjectRecord(candidate)) {
    return false;
  }

  const scrollManager = candidate as PostHogScrollManager;
  if (
    config.disable_scroll_properties !== true ||
    config.capture_heatmaps !== false
  ) {
    restoreScrollManagerMethods(scrollManager);
    return false;
  }

  if (!originalScrollManagerMethods.has(scrollManager)) {
    originalScrollManagerMethods.set(scrollManager, {
      hasResetContext: Object.hasOwn(scrollManager, 'resetContext'),
      hasStartMeasuringScrollPosition: Object.hasOwn(
        scrollManager,
        'startMeasuringScrollPosition'
      ),
      resetContext: scrollManager.resetContext,
      startMeasuringScrollPosition: scrollManager.startMeasuringScrollPosition,
    });
  }

  try {
    scrollManager.resetContext = () => undefined;
    scrollManager.startMeasuringScrollPosition = () => undefined;
    return true;
  } catch {
    originalScrollManagerMethods.delete(scrollManager);
    return false;
  }
}
