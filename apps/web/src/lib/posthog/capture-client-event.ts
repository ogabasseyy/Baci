import {
  armPendingInstantClientEventsFlush,
  disarmPendingInstantClientEventsFlush,
  flushPendingInstantClientEventsBeacon,
  type PendingClientEventEntry,
} from '@/lib/posthog/flush-pending-client-events';

const MAX_PENDING_CLIENT_EVENTS = 20;

export interface ClientEventSinkOptions {
  sendInstantly?: boolean;
}

type ClientEventSink = (
  event: string,
  properties: Record<string, unknown>,
  options?: ClientEventSinkOptions
) => unknown;

export interface CaptureClientEventOptions extends ClientEventSinkOptions {
  onDelivered?: () => void;
  onDropped?: () => void;
}

type UrgentBootListener = () => void;

let sink: ClientEventSink | null = null;
let pendingClientEvents: PendingClientEventEntry[] = [];
const urgentBootListeners = new Set<UrgentBootListener>();

function removePendingClientEvent(entry: PendingClientEventEntry): void {
  const index = pendingClientEvents.indexOf(entry);
  if (index !== -1) {
    pendingClientEvents.splice(index, 1);
  }
}

function flushPendingInstantClientEvents(): number {
  if (sink !== null) {
    return 0;
  }
  return flushPendingInstantClientEventsBeacon({
    pendingEvents: pendingClientEvents,
    removeEvent: removePendingClientEvent,
  });
}

function invokeSafely(callback?: () => void): void {
  if (!callback) {
    return;
  }
  try {
    callback();
  } catch {
    // Lifecycle hooks are best-effort and must never break capture callers.
  }
}

function enqueuePendingClientEvent(entry: PendingClientEventEntry): void {
  pendingClientEvents.push(entry);
  while (pendingClientEvents.length > MAX_PENDING_CLIENT_EVENTS) {
    // Prefer evicting non-instant background events ahead of critical funnel
    // conversion events so noisy surface traffic cannot drop payment_completed.
    const evictIndex = pendingClientEvents.findIndex(
      (item) => !item.sendInstantly && !item.onDelivered
    );
    const [evicted] = pendingClientEvents.splice(
      evictIndex === -1 ? 0 : evictIndex,
      1
    );
    invokeSafely(evicted?.onDropped);
  }
}

export function hasPendingClientEvents(): boolean {
  return pendingClientEvents.length > 0;
}

export function hasPendingInstantClientEvents(): boolean {
  return pendingClientEvents.some((entry) => Boolean(entry.sendInstantly));
}

export function subscribeToUrgentClientEvent(
  listener: UrgentBootListener
): () => void {
  urgentBootListeners.add(listener);
  return () => {
    urgentBootListeners.delete(listener);
  };
}

export function clearPendingClientEvents(): void {
  disarmPendingInstantClientEventsFlush();
  const dropped = pendingClientEvents;
  pendingClientEvents = [];
  for (const entry of dropped) {
    invokeSafely(entry.onDropped);
  }
}

/**
 * Fire-and-forget product-event capture for the browser. The app has no generic
 * capture helper (only `$pageview`/`web_vitals`/exception paths in
 * `lib/posthog/browser.ts`); this lets wallet-funding surfaces emit custom
 * events WITHOUT importing the SDK — a static `posthog-js` import here would
 * drag the SDK into every consuming route's initial bundle, defeating the
 * bootstrap's deliberate lazy dynamic-import of `lib/posthog/browser`.
 *
 * Until the bootstrap initializes and connects a sink, events queue (bounded);
 * `browser.ts` connects `posthog.capture` as the sink post-init and drains the
 * queue, so first-load surface events are neither dropped nor eagerly loaded.
 *
 * Telemetry must never break a user flow, so every call is wrapped in
 * try/catch. `undefined` property values are dropped (keeps `merchant_slug`/
 * `customer_id` absent rather than reporting `undefined`), and every event is
 * stamped with `app_surface: 'web'` after property copying so callers cannot
 * override it.
 */
export function captureClientEvent(
  event: string,
  properties?: Record<string, unknown>,
  options?: CaptureClientEventOptions
): void {
  try {
    const stamped: Record<string, unknown> = {};
    if (properties) {
      for (const [key, value] of Object.entries(properties)) {
        if (value !== undefined) {
          stamped[key] = value;
        }
      }
    }
    stamped.app_surface = 'web';

    if (sink) {
      const delivered = options?.sendInstantly
        ? sink(event, stamped, { sendInstantly: true })
        : sink(event, stamped);
      if (delivered === false) {
        invokeSafely(options?.onDropped);
        return;
      }
      invokeSafely(options?.onDelivered);
      return;
    }

    enqueuePendingClientEvent({
      event,
      properties: stamped,
      ...(options?.sendInstantly ? { sendInstantly: true } : {}),
      ...(options?.onDelivered ? { onDelivered: options.onDelivered } : {}),
      ...(options?.onDropped ? { onDropped: options.onDropped } : {}),
    });

    if (options?.sendInstantly) {
      armPendingInstantClientEventsFlush(() => {
        flushPendingInstantClientEvents();
      });
      for (const listener of urgentBootListeners) {
        invokeSafely(listener);
      }
    }
  } catch {
    invokeSafely(options?.onDropped);
    // Telemetry is best-effort — never surface capture failures to the user.
  }
}

/**
 * Connects the live delivery path and drains the pre-init queue. Called by the
 * browser bootstrap (`markPostHogReadyAndFlush` in `lib/posthog/browser.ts`,
 * itself behind the lazy import boundary) once `posthog.init` completes.
 */
export function connectClientEventSink(nextSink: ClientEventSink): void {
  sink = nextSink;
  disarmPendingInstantClientEventsFlush();

  const queued = pendingClientEvents;
  pendingClientEvents = [];

  for (const {
    event,
    properties,
    sendInstantly,
    onDelivered,
    onDropped,
  } of queued) {
    try {
      const delivered = sendInstantly
        ? nextSink(event, properties, { sendInstantly: true })
        : nextSink(event, properties);
      if (delivered === false) {
        invokeSafely(onDropped);
      } else {
        invokeSafely(onDelivered);
      }
    } catch {
      invokeSafely(onDropped);
      // Best-effort — a failed pre-init event is dropped, not retried here.
    }
  }
}
