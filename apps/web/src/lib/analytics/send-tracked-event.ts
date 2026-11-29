'use client';

import { isAnalyticsAllowed } from '@/lib/analytics-consent';
import { isMarketingAllowed } from '@/lib/marketing-consent';
import { sanitizeTrackingUrl } from '@/lib/privacy/sanitize-tracking-url';
import type { EventType, TrackedEvent } from './tracked-event-types';

type PreparedTrackedEvent = TrackedEvent & {
  analytics_consent: boolean;
  marketing_consent: boolean;
  timestamp: string;
  session_id?: string;
  user_agent?: string;
  referrer?: string;
  page_url?: string;
};

// Stay under the browser's 64 KB in-flight keepalive budget.
const KEEPALIVE_BODY_LIMIT = 60_000;
const BATCH_BYTE_LIMIT = 50_000;
const MAX_BATCH_SIZE = 10;
const BATCH_FLUSH_DELAY_MS = 1_500;

/**
 * High-volume browsing events are coalesced into a single `/api/events`
 * batch (e.g. PDP `page_view` + `product_view`) to cut serverless invocations.
 * Conversion/action events (`add_to_cart`, `begin_checkout`, `purchase`, etc.)
 * are always sent immediately.
 */
const BATCHABLE_EVENT_TYPES = new Set<EventType>([
  'page_view',
  'product_view',
  'search',
]);

let pendingEvents: PreparedTrackedEvent[] = [];
let pendingBytes = 0;
let inFlightKeepaliveBytes = 0;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let lifecycleListenersRegistered = false;

// Get or create session ID
function getSessionId(): string {
  if (typeof window === 'undefined') return '';

  try {
    let sessionId = sessionStorage.getItem('baci_session_id');
    if (!sessionId) {
      // Use crypto.randomUUID() for cryptographically secure session IDs
      sessionId = `sess_${crypto.randomUUID()}`;
      sessionStorage.setItem('baci_session_id', sessionId);
    }
    return sessionId;
  } catch {
    // Blocked storage (strict privacy modes) must not drop the event.
    return '';
  }
}

// Get common event metadata
function getEventMetadata(): Record<string, string | undefined> {
  if (typeof window === 'undefined') return {};

  return {
    session_id: getSessionId(),
    user_agent: navigator.userAgent,
    // Tokens and shopper details in either address must not leave the browser.
    referrer: document.referrer
      ? sanitizeTrackingUrl(document.referrer)
      : undefined,
    page_url: sanitizeTrackingUrl(window.location.href),
  };
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

async function postEventPayload(body: string, label: string): Promise<void> {
  const size = byteLength(body);
  // Reserve against the shared 64 KiB browser in-flight keepalive budget so
  // concurrent batch flushes and conversion events never exceed the cap.
  const useKeepalive =
    size <= KEEPALIVE_BODY_LIMIT &&
    inFlightKeepaliveBytes + size <= KEEPALIVE_BODY_LIMIT;

  if (useKeepalive) {
    inFlightKeepaliveBytes += size;
  }

  try {
    const response = await fetch('/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: useKeepalive,
    });

    if (!response.ok) {
      console.warn('Failed to track event:', label);
    }
  } catch (error) {
    // Silently fail - don't break user experience for analytics
    console.warn('Event tracking error:', error);
  } finally {
    if (useKeepalive) {
      inFlightKeepaliveBytes = Math.max(0, inFlightKeepaliveBytes - size);
    }
  }
}

function registerLifecycleFlushListeners(): void {
  if (lifecycleListenersRegistered || typeof window === 'undefined') return;
  lifecycleListenersRegistered = true;

  const handleVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      void flushTrackedEvents();
    }
  };
  const handlePageHide = () => {
    void flushTrackedEvents();
  };

  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('pagehide', handlePageHide);
}

/** Flush any buffered browsing events immediately. */
export async function flushTrackedEvents(): Promise<void> {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (pendingEvents.length === 0) return;

  const batch = pendingEvents;
  pendingEvents = [];
  pendingBytes = 0;

  if (batch.length === 1) {
    const [single] = batch;
    await postEventPayload(JSON.stringify(single), single.event_type);
    return;
  }

  await postEventPayload(
    JSON.stringify({ events: batch }),
    `batch(${batch.length})`
  );
}

/** Reset internal queue state (for tests). */
export function resetTrackedEventQueue(): void {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  pendingEvents = [];
  pendingBytes = 0;
  inFlightKeepaliveBytes = 0;
}

// Send event to our API (stores in Supabase)
export async function sendTrackedEvent(event: TrackedEvent): Promise<void> {
  try {
    const prepared: PreparedTrackedEvent = {
      ...event,
      ...getEventMetadata(),
      analytics_consent: isAnalyticsAllowed(),
      marketing_consent: isMarketingAllowed(),
      timestamp: new Date().toISOString(),
    };

    const serialized = JSON.stringify(prepared);
    const size = byteLength(serialized);

    // Send conversion/action events and oversized payloads immediately.
    if (
      !BATCHABLE_EVENT_TYPES.has(event.event_type) ||
      size > BATCH_BYTE_LIMIT
    ) {
      await postEventPayload(serialized, event.event_type);
      return;
    }

    registerLifecycleFlushListeners();

    // If adding this event would exceed the batch byte limit, flush existing first.
    if (pendingEvents.length > 0 && pendingBytes + size > BATCH_BYTE_LIMIT) {
      await flushTrackedEvents();
    }

    pendingEvents.push(prepared);
    pendingBytes += size;

    if (pendingEvents.length >= MAX_BATCH_SIZE) {
      await flushTrackedEvents();
      return;
    }

    if (flushTimer === null) {
      flushTimer = setTimeout(() => {
        void flushTrackedEvents();
      }, BATCH_FLUSH_DELAY_MS);
    }
  } catch (error) {
    // Silently fail - don't break user experience for analytics
    console.warn('Event tracking error:', error);
  }
}
