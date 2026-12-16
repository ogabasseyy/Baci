import posthog from 'posthog-js';
import {
  clearPendingClientEvents,
  connectClientEventSink,
  hasPendingClientEvents,
} from '@/lib/posthog/capture-client-event';
import { registerPostHogClientDistinctIdReader } from '@/lib/posthog/client-distinct-id';
import { pendingClientExceptionQueue } from '@/lib/posthog/pending-client-exception-queue';
import {
  clearPendingPostHogWebVitals,
  drainPendingPostHogWebVitals,
  enqueuePostHogWebVital,
  type PostHogWebVitalsPayload,
} from '@/lib/posthog/web-vitals-queue';
import { yieldToScheduler } from '@/lib/yield-to-scheduler';
import { hasPostHogBrowserInitialized as isInitialized } from './browser-state';

// The SDK and the event queues are shared. A single capture lifecycle owns
// the sink and the polling timer, even across checkout reconfiguration.
const POSTHOG_PAGEVIEW_CAPTURE_OPTIONS = { send_instantly: true } as const;
const POSTHOG_LOADED_STATE_CHECK_INTERVAL_MS = 250;
const POSTHOG_LOADED_STATE_CHECK_ATTEMPTS = 40;
let isPostHogReadyForCapture = false;
let isPostHogBrowserDisabled = false;
let lastCapturedPostHogPageviewUrl: string | undefined;
let postHogLoadedStateCheckAttempts = 0;
let postHogLoadedStateCheckTimer:
  | ReturnType<typeof globalThis.setTimeout>
  | undefined;
type PageviewExtraProperties = Record<string, string | undefined> | object;

interface PendingPostHogPageview {
  url: string;
  properties?: PageviewExtraProperties;
}
const pendingPostHogPageviews: PendingPostHogPageview[] = [];

function flushPendingClientExceptions(): void {
  for (const queuedException of pendingClientExceptionQueue.drain()) {
    try {
      posthog.captureException(
        queuedException.error,
        queuedException.properties
      );
    } catch {
      // Keep the claimed entry durable for a later successful initialization.
      pendingClientExceptionQueue.restore(queuedException);
    }
  }
}

function resolvePostHogPageviewUrl(currentUrl?: string) {
  const resolvedUrl =
    currentUrl ||
    (typeof globalThis.location === 'undefined'
      ? undefined
      : globalThis.location.href);

  return resolvedUrl;
}

function queuePostHogPageview(
  resolvedUrl: string,
  properties?: PageviewExtraProperties
) {
  const lastPending =
    pendingPostHogPageviews[pendingPostHogPageviews.length - 1];
  if (
    !lastPending ||
    lastPending.url !== resolvedUrl ||
    lastPending.properties !== properties
  ) {
    pendingPostHogPageviews.push({ url: resolvedUrl, properties });
  }

  flushPendingPostHogPageviewsIfClientLoaded();
  schedulePostHogLoadedStateCheck();
}

function isPostHogClientLoaded() {
  // The public PostHog path is the `loaded` callback above. `posthog-js@1.387.0`
  // also exposes `__loaded` in its bundled TypeScript definitions; use it only as
  // a fallback for missed callback races, and re-check this line during SDK bumps.
  return posthog.__loaded === true;
}

function markPostHogReadyAndFlush() {
  if (isPostHogReadyForCapture) {
    return;
  }

  isPostHogReadyForCapture = true;
  clearPostHogLoadedStateCheck();
  flushPendingClientExceptions();
  flushPendingPostHogPageviews();
  // Product events (wallet funding funnel etc.) captured before init queue in
  // the capture helper — connect the live sink and drain them.
  connectClientEventSink((event, properties, options) => {
    const result = options?.sendInstantly
      ? posthog.capture(event, properties, { send_instantly: true })
      : posthog.capture(event, properties);
    return result !== undefined;
  });
}

function clearPostHogLoadedStateCheck() {
  if (postHogLoadedStateCheckTimer === undefined) {
    return;
  }

  globalThis.clearTimeout(postHogLoadedStateCheckTimer);
  postHogLoadedStateCheckTimer = undefined;
}

function schedulePostHogLoadedStateCheck() {
  if (
    postHogLoadedStateCheckTimer !== undefined ||
    isPostHogReadyForCapture ||
    !isInitialized() ||
    (pendingPostHogPageviews.length === 0 && !hasPendingClientEvents()) ||
    postHogLoadedStateCheckAttempts >= POSTHOG_LOADED_STATE_CHECK_ATTEMPTS
  ) {
    return;
  }

  postHogLoadedStateCheckTimer = globalThis.setTimeout(() => {
    postHogLoadedStateCheckTimer = undefined;
    flushPendingPostHogPageviewsIfClientLoaded();

    if (
      isPostHogReadyForCapture ||
      (pendingPostHogPageviews.length === 0 && !hasPendingClientEvents())
    ) {
      return;
    }

    postHogLoadedStateCheckAttempts += 1;
    schedulePostHogLoadedStateCheck();
  }, POSTHOG_LOADED_STATE_CHECK_INTERVAL_MS);
}

function flushPendingPostHogPageviewsIfClientLoaded() {
  if (isPostHogReadyForCapture || !isPostHogClientLoaded()) {
    return;
  }

  markPostHogReadyAndFlush();
}

function flushPendingPostHogPageviews() {
  const pendingPageviews = pendingPostHogPageviews.splice(0);

  for (const pending of pendingPageviews) {
    sendPostHogPageview(pending.url, pending.properties);
  }
}

function sendPostHogPageview(
  resolvedUrl: string,
  properties?: PageviewExtraProperties
) {
  if (lastCapturedPostHogPageviewUrl === resolvedUrl) {
    return;
  }

  lastCapturedPostHogPageviewUrl = resolvedUrl;
  posthog.capture(
    '$pageview',
    {
      $current_url: resolvedUrl,
      app_surface: 'web',
      ...properties,
    },
    POSTHOG_PAGEVIEW_CAPTURE_OPTIONS
  );
}

function capturePostHogPageview(
  currentUrl?: string,
  properties?: PageviewExtraProperties
) {
  if (isPostHogBrowserDisabled) {
    return;
  }

  const resolvedUrl = resolvePostHogPageviewUrl(currentUrl);

  if (!resolvedUrl) {
    return;
  }

  if (!isInitialized() || !isPostHogReadyForCapture) {
    queuePostHogPageview(resolvedUrl, properties);
    return;
  }

  sendPostHogPageview(resolvedUrl, properties);
}

/**
 * Emits a single flat `web_vitals` event for a Core Web Vitals report. When the
 * browser client has not been initialized yet the payload is buffered (rather
 * than dropped) so early metrics — TTFB/FCP fire before the idle boot — flush
 * once init runs; it never boots PostHog on its own. Once init has been called,
 * posthog-js buffers the capture via its own request queue even before the
 * `loaded` callback fires. The `before_send` sanitizer still runs at capture
 * time on every flushed event, so blog/SEO drop rules keep applying.
 */
function capturePostHogWebVitals(payload: PostHogWebVitalsPayload) {
  if (isPostHogBrowserDisabled) {
    return;
  }

  if (!isInitialized()) {
    enqueuePostHogWebVital(payload);
    return;
  }

  // Buffered payloads carry the origin `$current_url`/`$pathname` stamped at
  // enqueue time (see `withOriginUrl` in web-vitals-queue.ts); passing them here
  // overrides the LATER page posthog-js would otherwise attribute post-flush.
  posthog.capture('web_vitals', payload);
}

function flushPendingPostHogWebVitals() {
  const pending = drainPendingPostHogWebVitals();
  // Keep the first capture synchronous. Separate subsequent SDK calls from
  // startup, but never leave queued measurements behind on a page exit.
  if (
    pending.length < 2 ||
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    document.visibilityState === 'hidden'
  ) {
    for (const payload of pending) capturePostHogWebVitals(payload);
    return;
  }
  function removeListeners() {
    window.removeEventListener('pagehide', flushOnExit);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  }
  function onVisibilityChange() {
    if (document.visibilityState === 'hidden') flushOnExit();
  }
  function flushOnExit() {
    removeListeners();
    for (const payload of pending.splice(0)) capturePostHogWebVitals(payload);
  }
  window.addEventListener('pagehide', flushOnExit, { once: true });
  document.addEventListener('visibilitychange', onVisibilityChange);
  function captureNext() {
    const next = pending.shift();
    if (next) capturePostHogWebVitals(next);
    if (pending.length) {
      void yieldToScheduler().then(captureNext);
    } else {
      removeListeners();
    }
  }
  captureNext();
}

export const browserCapture = {
  capturePostHogPageview,
  capturePostHogWebVitals,
  markReady: markPostHogReadyAndFlush,
  resetReady() {
    isPostHogReadyForCapture = false;
    registerPostHogClientDistinctIdReader(null);
  },
  setDisabled(disabled: boolean) {
    isPostHogBrowserDisabled = disabled;
    if (disabled) {
      registerPostHogClientDistinctIdReader(null);
      clearPostHogLoadedStateCheck();
      pendingPostHogPageviews.length = 0;
      pendingClientExceptionQueue.clear();
      clearPendingPostHogWebVitals();
      clearPendingClientEvents();
    }
  },
  start() {
    postHogLoadedStateCheckAttempts = 0;
    flushPendingPostHogPageviewsIfClientLoaded();
    flushPendingPostHogWebVitals();
    schedulePostHogLoadedStateCheck();
  },
};
