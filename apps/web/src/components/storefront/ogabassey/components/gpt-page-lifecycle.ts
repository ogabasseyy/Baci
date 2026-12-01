import { runWhenPageActivated } from '@/lib/dom/run-when-page-activated';

const INTERACTION_EVENTS = [
  'pointerdown',
  'keydown',
  'touchstart',
  'scroll',
] as const;

type NavigationTimingWithPrerender = PerformanceNavigationTiming & {
  activationStart?: number;
};

function inferDocumentLoadTimestampMs(): number {
  if (
    typeof performance !== 'undefined' &&
    typeof performance.getEntriesByType === 'function' &&
    typeof performance.now === 'function'
  ) {
    const navEntry = performance.getEntriesByType('navigation')[0] as
      | NavigationTimingWithPrerender
      | undefined;
    if (
      navEntry &&
      typeof navEntry.loadEventEnd === 'number' &&
      navEntry.loadEventEnd > 0
    ) {
      const effectiveLoadMs = Math.max(
        navEntry.loadEventEnd,
        typeof navEntry.activationStart === 'number' &&
          navEntry.activationStart > 0
          ? navEntry.activationStart
          : 0
      );
      const elapsedSinceLoadMs = Math.max(
        0,
        performance.now() - effectiveLoadMs
      );
      return Date.now() - elapsedSinceLoadMs;
    }
  }
  return Date.now();
}

let activeObserverCount = 0;
let hasPageInteracted = false;
let pageLoadedAtMs: number | null = null;
let teardownActiveListeners: (() => void) | null = null;

function startObserving(): void {
  if (
    teardownActiveListeners ||
    typeof window === 'undefined' ||
    typeof document === 'undefined'
  ) {
    return;
  }

  let armed = false;
  let loadListenerAttached = false;
  let cancelActivationGate: (() => void) | undefined;

  const removeInteractionListeners = () => {
    for (const eventName of INTERACTION_EVENTS) {
      window.removeEventListener(eventName, handleInteraction, {
        capture: true,
      });
    }
  };

  function handleInteraction(): void {
    hasPageInteracted = true;
    removeInteractionListeners();
  }

  function handleLoad(): void {
    loadListenerAttached = false;
    pageLoadedAtMs ??= Date.now();
  }

  function arm(): void {
    if (armed) {
      return;
    }
    armed = true;

    if (!hasPageInteracted) {
      for (const eventName of INTERACTION_EVENTS) {
        window.addEventListener(eventName, handleInteraction, {
          once: true,
          passive: true,
          capture: true,
        });
      }
    }

    if (document.readyState === 'complete') {
      pageLoadedAtMs ??= inferDocumentLoadTimestampMs();
    } else {
      loadListenerAttached = true;
      window.addEventListener('load', handleLoad, { once: true });
    }
  }

  cancelActivationGate = runWhenPageActivated(arm);

  teardownActiveListeners = () => {
    cancelActivationGate?.();
    cancelActivationGate = undefined;
    if (loadListenerAttached) {
      window.removeEventListener('load', handleLoad);
      loadListenerAttached = false;
    }
    removeInteractionListeners();
    teardownActiveListeners = null;
  };
}

/**
 * Observes page-level interaction and `window.load` timing across persistent
 * layout mounts so lazily imported `DeferredAdUnit` slots know whether the
 * shopper already engaged or how long ago `window.load` completed.
 */
export function observeGptPageLifecycle(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => undefined;
  }

  activeObserverCount += 1;
  startObserving();

  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    activeObserverCount = Math.max(0, activeObserverCount - 1);
    if (activeObserverCount === 0) {
      teardownActiveListeners?.();
      hasPageInteracted = false;
      pageLoadedAtMs = null;
    }
  };
}

export function hasGptPageInteracted(): boolean {
  return hasPageInteracted;
}

export function resolveGptIdleDelayMs(baseDelayMs: number): number {
  if (baseDelayMs <= 0) {
    return 0;
  }
  if (
    pageLoadedAtMs === null ||
    typeof document === 'undefined' ||
    document.readyState !== 'complete'
  ) {
    return baseDelayMs;
  }
  const elapsedMs = Math.max(0, Date.now() - pageLoadedAtMs);
  return Math.max(0, baseDelayMs - elapsedMs);
}
