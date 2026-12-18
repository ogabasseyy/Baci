import { COOKIE_CONSENT_KEY } from '@/components/storefront/cookie-consent-types';
import { isAnalyticsAllowed } from '@/lib/analytics-consent';

const TTL = 30 * 60 * 1000;
function key(shop: string) {
  return `baci:search-click:${shop}`;
}

// Carry only a short-lived opaque click reference into first-party checkout.
// Reporting must also verify the merchant, paid order, time and purchased SKU.
export function searchCheckoutRef(
  shop: string,
  clickId?: string
): { searchClickId?: string } {
  try {
    const storageKey = key(shop);
    if (!isAnalyticsAllowed()) {
      sessionStorage.removeItem(storageKey);
      return {};
    }
    // Every saved consent choice has a new timestamp, including changes in
    // another tab while no search component is mounted.
    const consentTimestamp =
      JSON.parse(localStorage.getItem(COOKIE_CONSENT_KEY) ?? 'null')
        ?.timestamp ?? null;
    if (clickId !== undefined) {
      sessionStorage.setItem(
        storageKey,
        JSON.stringify({ id: clickId, time: Date.now(), consentTimestamp })
      );
    }
    const value = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null');
    const age = Date.now() - value?.time;
    if (
      value?.consentTimestamp === consentTimestamp &&
      typeof value?.id === 'string' &&
      /^sc_[a-f0-9-]{36}$/i.test(value.id) &&
      age >= 0 &&
      age < TTL
    )
      return { searchClickId: value.id };
    sessionStorage.removeItem(storageKey);
  } catch {
    /* Private browsing must never block checkout. */
  }
  return {};
}
