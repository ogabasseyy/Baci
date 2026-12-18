import {
  type PostLoadTriggerReason,
  schedulePostLoadTrigger,
} from '@/lib/dom/schedule-post-load-trigger';

export const DEFAULT_CHATWOOT_IDLE_DELAY_MS = 6_000;
export const DEFAULT_CHATWOOT_IDLE_TIMEOUT_MS = 2_000;

export type ChatwootLoadTriggerReason = PostLoadTriggerReason;

export interface ScheduleChatwootLoadOptions {
  /**
   * Delay (ms) after `window.load` (or immediately when already `complete`)
   * before scheduling `requestIdleCallback` / firing the idle fallback.
   * @default 6000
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
 * Defers Chatwoot SDK injection off the initial critical path until the
 * earliest of:
 * - first meaningful user interaction (`pointerdown`, `keydown`, `touchstart`,
 *   `scroll`), or
 * - a generous post-load idle fallback (`window.load` + `idleDelayMs` +
 *   `requestIdleCallback`).
 *
 * Prerender-safe, SSR-safe, idempotent (invokes `onTrigger` at most once),
 * and cancels all listeners and timers on teardown.
 */
export function scheduleChatwootLoad(
  onTrigger: (reason: ChatwootLoadTriggerReason) => void,
  {
    idleDelayMs = DEFAULT_CHATWOOT_IDLE_DELAY_MS,
    idleTimeoutMs = DEFAULT_CHATWOOT_IDLE_TIMEOUT_MS,
  }: ScheduleChatwootLoadOptions = {}
): () => void {
  return schedulePostLoadTrigger(onTrigger, {
    idleDelayMs,
    idleTimeoutMs,
  });
}
