import type PostHog from 'posthog-react-native';
import { sanitizeAnalyticsProperties } from './analytics-privacy';

export interface PendingAnalyticsEvent {
  kind?: 'event' | 'screen';
  name: string;
  properties?: Record<string, unknown>;
  timestamp: string;
  flush?: boolean;
}

const MAX_PENDING_EVENTS = 50;
const pendingEvents: PendingAnalyticsEvent[] = [];

/**
 * Buffers pre-init analytics events up to capacity. Never evicts an accepted
 * high-priority (`flush: true`) completion event: if every slot holds a
 * completion event, rejects the incoming event (`false`) so callers do not
 * mark durable claims for dropped events.
 */
export function enqueuePendingAnalyticsEvent(
  event: PendingAnalyticsEvent
): boolean {
  if (pendingEvents.length >= MAX_PENDING_EVENTS) {
    const evictIndex = pendingEvents.findIndex((item) => !item.flush);
    if (evictIndex === -1) {
      return false;
    }
    pendingEvents.splice(evictIndex, 1);
  }
  pendingEvents.push(event);
  return true;
}

export function drainPendingAnalyticsEvents(): PendingAnalyticsEvent[] {
  return pendingEvents.splice(0, pendingEvents.length);
}

export function clearPendingAnalyticsEvents(): void {
  pendingEvents.length = 0;
}

export function flushPendingAnalyticsEvents(
  client: PostHog,
  runSafely: (action: string, operation: () => unknown) => boolean
): void {
  let shouldFlush = false;
  for (const event of drainPendingAnalyticsEvents()) {
    const props = sanitizeAnalyticsProperties(event.properties);
    const captured =
      event.kind === 'screen'
        ? runSafely('screen', () =>
            client.screen(event.name, { ...props, timestamp: event.timestamp })
          )
        : runSafely('capture', () =>
            client.capture(
              event.name,
              { ...props },
              { timestamp: new Date(event.timestamp) }
            )
          );
    if (captured && event.flush) {
      shouldFlush = true;
    }
  }
  if (shouldFlush) {
    runSafely('flush', () => client.flush());
  }
}
