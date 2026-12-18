import {
  type PostLoadTriggerReason,
  schedulePostLoadTrigger,
} from '@/lib/dom/schedule-post-load-trigger';

export const DEFAULT_PIXEL_IDLE_DELAY_MS = 3_500;
export const DEFAULT_PIXEL_IDLE_TIMEOUT_MS = 2_000;

export type MarketingPixelLoadReason = PostLoadTriggerReason;

export interface ScheduleMarketingPixelLoadOptions {
  /**
   * Delay (ms) after `window.load` (or immediately when already `complete`)
   * before scheduling `requestIdleCallback` / firing the idle fallback.
   * @default 3500
   */
  idleDelayMs?: number;
  /**
   * Maximum wait (ms) passed to `requestIdleCallback` once `idleDelayMs`
   * elapses (values below 0 clamp to 0).
   * @default 2000
   */
  idleTimeoutMs?: number;
}

/**
 * Defers third-party marketing pixel script injection off the initial critical
 * path until the earliest of:
 * - first meaningful user interaction (`pointerdown`, `keydown`, `touchstart`,
 *   `scroll`), or
 * - a post-load idle fallback (`window.load` + `idleDelayMs` +
 *   `requestIdleCallback`).
 */
export function scheduleMarketingPixelLoad(
  onTrigger: (reason: MarketingPixelLoadReason) => void,
  {
    idleDelayMs = DEFAULT_PIXEL_IDLE_DELAY_MS,
    idleTimeoutMs = DEFAULT_PIXEL_IDLE_TIMEOUT_MS,
  }: ScheduleMarketingPixelLoadOptions = {}
): () => void {
  return schedulePostLoadTrigger(onTrigger, {
    idleDelayMs,
    idleTimeoutMs,
  });
}
