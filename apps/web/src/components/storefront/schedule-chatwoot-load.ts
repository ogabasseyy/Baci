import { runWhenPageActivated } from '@/lib/dom/run-when-page-activated';

export const DEFAULT_CHATWOOT_IDLE_DELAY_MS = 6_000;
export const DEFAULT_CHATWOOT_IDLE_TIMEOUT_MS = 2_000;
export const CHATWOOT_OPEN_EVENT = 'baci:chatwoot-open';
export const CHATWOOT_OPEN_TRIGGER_SELECTOR = '[data-chatwoot-open]';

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

function isDocumentPrerendering(): boolean {
  return (
    typeof document !== 'undefined' &&
    (document as Document & { prerendering?: boolean }).prerendering === true
  );
}

/**
 * Requests the storefront Chatwoot widget to load immediately (if deferred)
 * and open its chat window as soon as the SDK is ready.
 */
export function requestChatwootOpen(): void {
  if (typeof window === 'undefined') {
    return;
  }
  window.dispatchEvent(new Event(CHATWOOT_OPEN_EVENT));
}

/**
 * Listens for explicit open-chat requests (`baci:chatwoot-open` /
 * `requestChatwootOpen()` or clicks on `[data-chatwoot-open]` triggers).
 */
export function bindChatwootOpenTriggers(onOpen: () => void): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => undefined;
  }

  const handleOpenEvent = () => {
    if (isDocumentPrerendering()) return;
    onOpen();
  };

  const handleDocumentClick = (event: Event) => {
    if (isDocumentPrerendering()) return;
    if (
      event.target instanceof Element &&
      event.target.closest(CHATWOOT_OPEN_TRIGGER_SELECTOR)
    ) {
      onOpen();
    }
  };

  window.addEventListener(CHATWOOT_OPEN_EVENT, handleOpenEvent);
  document.addEventListener('click', handleDocumentClick, { capture: true });

  return () => {
    window.removeEventListener(CHATWOOT_OPEN_EVENT, handleOpenEvent);
    document.removeEventListener('click', handleDocumentClick, {
      capture: true,
    });
  };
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
