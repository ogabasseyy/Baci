import type { PostHogConfig } from 'posthog-js';

interface PostHogScrollManager {
  resetContext?: () => unknown;
  startMeasuringScrollPosition?: () => void;
}

interface PostHogInstanceWithScrollManager {
  scrollManager?: PostHogScrollManager;
}

export type DisablePostHogScrollReflowConfig = Pick<
  PostHogConfig,
  'capture_heatmaps' | 'disable_scroll_properties'
>;

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Neutralizes PostHog SDK scroll-geometry measurement (`scrollHeight` /
 * `clientHeight`) when scroll properties and heatmaps are disabled. Setting
 * `disable_scroll_properties: true` skips scroll/resize listeners, while
 * neutralizing `scrollManager.resetContext` also stops `PageViewManager` from
 * scheduling `setTimeout(_updateScrollData, 0)` forced reflows.
 */
export function disablePostHogScrollContextReflow(
  instance: unknown,
  config: DisablePostHogScrollReflowConfig
): boolean {
  if (
    config.disable_scroll_properties !== true ||
    config.capture_heatmaps ||
    !isObjectRecord(instance)
  ) {
    return false;
  }

  const candidate = (instance as PostHogInstanceWithScrollManager)
    .scrollManager;
  if (!isObjectRecord(candidate)) {
    return false;
  }

  const scrollManager = candidate as PostHogScrollManager;
  scrollManager.resetContext = () => undefined;
  scrollManager.startMeasuringScrollPosition = () => undefined;
  return true;
}
