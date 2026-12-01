import { runWhenPageActivated } from '@/lib/dom/run-when-page-activated';

const INTERACTION_EVENTS = [
  'pointerdown',
  'keydown',
  'touchstart',
  'scroll',
] as const;

export type PostLoadTriggerReason = 'interaction' | 'idle';

export interface SchedulePostLoadTriggerOptions {
  /**
   * Delay (ms) after `window.load` (or immediately when already `complete`)
   * before scheduling `requestIdleCallback` / firing the idle fallback.
   * Values below 0 clamp to 0.
   */
  idleDelayMs: number;
  /**
   * Maximum wait (ms) passed to `requestIdleCallback` once `idleDelayMs`
   * elapses (values below 0 clamp to 0).
   */
  idleTimeoutMs: number;
}

/**
 * Defers a side effect off the initial critical path until the earliest of:
 * - first meaningful user interaction (`pointerdown`, `keydown`, `touchstart`,
 *   `scroll`), or
 * - a post-load idle fallback (`window.load` + `idleDelayMs` +
 *   `requestIdleCallback`).
 *
 * Prerender-safe, SSR-safe, idempotent (invokes `onTrigger` at most once),
 * and cancels all listeners and timers on teardown.
 */
export function schedulePostLoadTrigger(
  onTrigger: (reason: PostLoadTriggerReason) => void,
  { idleDelayMs, idleTimeoutMs }: SchedulePostLoadTriggerOptions
): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => undefined;
  }

  let settled = false;
  let armed = false;
  let delayTimerId: number | undefined;
  let idleCallbackId: number | undefined;
  let loadListenerAttached = false;
  let cancelActivationGate: (() => void) | undefined;

  const handleInteraction = () => {
    trigger('interaction');
  };

  const handleWindowLoad = () => {
    loadListenerAttached = false;
    armPostLoadFallback();
  };

  const teardown = () => {
    cancelActivationGate?.();
    cancelActivationGate = undefined;

    if (delayTimerId !== undefined) {
      window.clearTimeout(delayTimerId);
      delayTimerId = undefined;
    }

    if (idleCallbackId !== undefined) {
      window.cancelIdleCallback?.(idleCallbackId);
      idleCallbackId = undefined;
    }

    if (loadListenerAttached) {
      window.removeEventListener('load', handleWindowLoad);
      loadListenerAttached = false;
    }

    for (const eventName of INTERACTION_EVENTS) {
      window.removeEventListener(eventName, handleInteraction, {
        capture: true,
      });
    }
  };

  function trigger(reason: PostLoadTriggerReason): void {
    if (settled) return;
    settled = true;
    teardown();
    onTrigger(reason);
  }

  function scheduleIdle(): void {
    if (settled || idleCallbackId !== undefined) return;
    if (typeof window.requestIdleCallback === 'function') {
      const timeout = idleTimeoutMs > 0 ? idleTimeoutMs : 0;
      idleCallbackId = window.requestIdleCallback(() => trigger('idle'), {
        timeout,
      });
      return;
    }
    trigger('idle');
  }

  function armPostLoadFallback(): void {
    if (settled || delayTimerId !== undefined) return;
    const clampedDelay = idleDelayMs > 0 ? idleDelayMs : 0;
    delayTimerId = window.setTimeout(() => {
      delayTimerId = undefined;
      scheduleIdle();
    }, clampedDelay);
  }

  function arm(): void {
    if (settled || armed) return;
    armed = true;

    for (const eventName of INTERACTION_EVENTS) {
      window.addEventListener(eventName, handleInteraction, {
        once: true,
        passive: true,
        capture: true,
      });
    }

    if (document.readyState === 'complete') {
      armPostLoadFallback();
    } else {
      loadListenerAttached = true;
      window.addEventListener('load', handleWindowLoad, { once: true });
    }
  }

  cancelActivationGate = runWhenPageActivated(arm);

  return () => {
    if (settled) return;
    settled = true;
    teardown();
  };
}
