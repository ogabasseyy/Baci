export const CHATWOOT_OPEN_EVENT = 'baci:chatwoot-open';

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
