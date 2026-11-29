'use client';

import { isAnalyticsAllowed } from '@/lib/analytics-consent';
import { isMarketingAllowed } from '@/lib/marketing-consent';
import { sanitizeTrackingUrl } from '@/lib/privacy/sanitize-tracking-url';
import type { TrackedEvent } from './tracked-event-types';

// Stay under the browser's 64 KB in-flight keepalive budget.
const KEEPALIVE_BODY_LIMIT = 60_000;
const DEDUP_WINDOW_MS = 3_000;
const MAX_DEDUP_ENTRIES = 50;

const recentViewEvents = new Map<string, number>();
let inFlightKeepaliveBytes = 0;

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

function getDedupeKey(
  event: TrackedEvent,
  pageUrl: string | undefined,
  analyticsConsent: boolean,
  marketingConsent: boolean
): string | null {
  if (event.event_type === 'page_view') {
    return `page_view|${event.merchant_id}|${pageUrl ?? ''}|${analyticsConsent ? 1 : 0}${marketingConsent ? 1 : 0}`;
  }
  if (event.event_type === 'product_view') {
    return `product_view|${event.merchant_id}|${event.product_id}|${pageUrl ?? ''}|${analyticsConsent ? 1 : 0}${marketingConsent ? 1 : 0}`;
  }
  return null;
}

function isDuplicateViewEvent(key: string, now = Date.now()): boolean {
  const lastSent = recentViewEvents.get(key);
  if (lastSent !== undefined && now - lastSent < DEDUP_WINDOW_MS) {
    return true;
  }
  if (recentViewEvents.size >= MAX_DEDUP_ENTRIES) {
    const oldestKey = recentViewEvents.keys().next().value;
    if (oldestKey !== undefined) {
      recentViewEvents.delete(oldestKey);
    }
  }
  recentViewEvents.set(key, now);
  return false;
}

/** Reset internal deduplication and keepalive accounting (for tests). */
export function resetTrackedEventState(): void {
  recentViewEvents.clear();
  inFlightKeepaliveBytes = 0;
}

// Send event to our API (stores in Supabase)
export async function sendTrackedEvent(event: TrackedEvent): Promise<void> {
  let reservedKeepaliveBytes = 0;
  try {
    const metadata = getEventMetadata();
    const analyticsConsent = isAnalyticsAllowed();
    const marketingConsent = isMarketingAllowed();
    const dedupeKey = getDedupeKey(
      event,
      metadata.page_url,
      analyticsConsent,
      marketingConsent
    );
    if (dedupeKey && isDuplicateViewEvent(dedupeKey)) {
      return;
    }

    const body = JSON.stringify({
      ...event,
      ...metadata,
      analytics_consent: analyticsConsent,
      marketing_consent: marketingConsent,
      timestamp: new Date().toISOString(),
    });
    const size = new TextEncoder().encode(body).byteLength;
    const useKeepalive =
      size <= KEEPALIVE_BODY_LIMIT &&
      inFlightKeepaliveBytes + size <= KEEPALIVE_BODY_LIMIT;

    if (useKeepalive) {
      reservedKeepaliveBytes = size;
      inFlightKeepaliveBytes += size;
    }

    const response = await fetch('/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      // Let the request outlive the page so an add-to-cart or checkout
      // click that navigates away is still recorded. Browsers cap
      // in-flight keepalive bodies at 64 KB, so oversized or concurrent
      // payloads fall back to a normal request instead of being rejected.
      keepalive: useKeepalive,
    });

    // Drain the response body before releasing the keepalive reservation so
    // the local counter stays aligned with the browser's in-flight budget.
    if (typeof response.text === 'function') {
      await response.text().catch(() => undefined);
    }

    if (!response.ok) {
      console.warn('Failed to track event:', event.event_type);
    }
  } catch (error) {
    // Silently fail - don't break user experience for analytics
    console.warn('Event tracking error:', error);
  } finally {
    if (reservedKeepaliveBytes > 0) {
      inFlightKeepaliveBytes = Math.max(
        0,
        inFlightKeepaliveBytes - reservedKeepaliveBytes
      );
    }
  }
}
