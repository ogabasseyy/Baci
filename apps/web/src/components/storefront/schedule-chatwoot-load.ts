import { runWhenPageActivated } from '@/lib/dom/run-when-page-activated';

export const DEFAULT_CHATWOOT_IDLE_DELAY_MS = 6_000;
export const DEFAULT_CHATWOOT_IDLE_TIMEOUT_MS = 2_000;

const INTERACTION_EVENTS = [
  'pointerdown',
  'keydown',
  'touchstart',
  'scroll',
] as const;

export type ChatwootLoadTriggerReason = 'interaction' | 'idle';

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

  function trigger(reason: ChatwootLoadTriggerReason): void {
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
