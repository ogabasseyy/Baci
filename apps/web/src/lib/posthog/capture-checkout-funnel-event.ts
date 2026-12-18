import type { CheckoutFunnelEventName } from '@baci/shared/contracts';
import { captureClientEvent } from './capture-client-event';

const deliveredCheckoutEvents = new Set<string>();
const inFlightCheckoutEvents = new Set<string>();

function readSessionDedupe(eventKey: string): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  try {
    return window.sessionStorage.getItem(`baci:${eventKey}`) === '1';
  } catch {
    return false;
  }
}

function writeSessionDedupe(eventKey: string): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.sessionStorage.setItem(`baci:${eventKey}`, '1');
  } catch {
    // Session storage can be unavailable in privacy modes; memory dedupe
    // still protects repeated renders within the current page.
  }
}

/**
 * Confirmation pages can be revisited or refreshed. Keep conversion events
 * once per browser session and order so a refresh cannot inflate payment
 * completion or invoice-generation counts.
 *
 * Durable sessionStorage deduplication is committed only after the live
 * PostHog sink captures the event: marking it before deferred SDK boot or
 * before capture succeeds would drop conversions across immediate redirects
 * or reloads.
 */
export function captureCheckoutFunnelEventOnce(
  event: CheckoutFunnelEventName,
  orderId: string | undefined,
  properties: Record<string, unknown>
): void {
  const eventKey = orderId ? `${event}:${orderId}` : null;
  if (
    eventKey &&
    (deliveredCheckoutEvents.has(eventKey) ||
      inFlightCheckoutEvents.has(eventKey))
  ) {
    return;
  }

  if (eventKey && readSessionDedupe(eventKey)) {
    deliveredCheckoutEvents.add(eventKey);
    return;
  }

  if (eventKey) {
    inFlightCheckoutEvents.add(eventKey);
  }

  captureClientEvent(event, properties, {
    sendInstantly: true,
    onDelivered: eventKey
      ? () => {
          inFlightCheckoutEvents.delete(eventKey);
          deliveredCheckoutEvents.add(eventKey);
          writeSessionDedupe(eventKey);
        }
      : undefined,
    onDropped: eventKey
      ? () => {
          inFlightCheckoutEvents.delete(eventKey);
        }
      : undefined,
  });
}
