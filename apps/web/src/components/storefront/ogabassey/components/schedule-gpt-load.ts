import {
  type PostLoadTriggerReason,
  schedulePostLoadTrigger,
} from '@/lib/dom/schedule-post-load-trigger';

export const DEFAULT_GPT_IDLE_DELAY_MS = 4_000;
export const DEFAULT_GPT_IDLE_TIMEOUT_MS = 2_000;

export type GptLoadTriggerReason = PostLoadTriggerReason;

export interface ScheduleGptLoadOptions {
  /**
   * Delay (ms) after `window.load` (or immediately when already `complete`)
   * before scheduling `requestIdleCallback` / firing the idle fallback.
   * @default 4000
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
 * Defers Google Publisher Tag (`gpt.js`) script injection off the initial
 * critical path until the earliest of:
 * - first meaningful user interaction (`pointerdown`, `keydown`, `touchstart`,
 *   `scroll`), or
 * - a post-load idle fallback (`window.load` + `idleDelayMs` +
 *   `requestIdleCallback`).
 *
 * Prerender-safe, SSR-safe, idempotent (invokes `onTrigger` at most once),
 * and cancels all listeners and timers on teardown.
 */
export function scheduleGptLoad(
  onTrigger: (reason: GptLoadTriggerReason) => void,
  {
    idleDelayMs = DEFAULT_GPT_IDLE_DELAY_MS,
    idleTimeoutMs = DEFAULT_GPT_IDLE_TIMEOUT_MS,
  }: ScheduleGptLoadOptions = {}
): () => void {
  return schedulePostLoadTrigger(onTrigger, {
    idleDelayMs,
    idleTimeoutMs,
  });
}
