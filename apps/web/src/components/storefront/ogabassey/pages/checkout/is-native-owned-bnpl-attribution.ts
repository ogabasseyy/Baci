import { isNativeBnplWebView } from './is-native-bnpl-web-view';

const NATIVE_BNPL_ATTRIBUTION_PREFIX = 'baci:bnpl-native-attribution:';

function readOrderIdFromSearch(search: string): string | null {
  try {
    return new URLSearchParams(search).get('orderId')?.trim() || null;
  } catch {
    return null;
  }
}

function readNativeAttributionClaim(orderId: string | null): boolean {
  if (!orderId || typeof window === 'undefined') {
    return false;
  }
  try {
    return (
      window.sessionStorage.getItem(
        `${NATIVE_BNPL_ATTRIBUTION_PREFIX}${orderId}`
      ) === '1'
    );
  } catch {
    return false;
  }
}

function writeNativeAttributionClaim(orderId: string | null): void {
  if (!orderId || typeof window === 'undefined') {
    return;
  }
  try {
    const key = `${NATIVE_BNPL_ATTRIBUTION_PREFIX}${orderId}`;
    if (window.sessionStorage.getItem(key) !== '1') {
      window.sessionStorage.setItem(key, '1');
    }
  } catch {
    // Best-effort session persistence when storage is unavailable.
  }
}

/**
 * Returns true when the native mobile shell owns conversion attribution for
 * this BNPL checkout — either inside a native WebView or inside an external
 * browser launched from the native shell (`attribution=native`). Persists an
 * order-scoped sessionStorage claim so provider redirects or reloads within
 * the external browser tab cannot revert attribution to web.
 */
export function isNativeOwnedBnplAttribution(
  orderId?: string | null
): boolean {
  if (isNativeBnplWebView()) {
    return true;
  }
  if (typeof window === 'undefined') {
    return false;
  }

  const resolvedOrderId =
    orderId?.trim() || readOrderIdFromSearch(window.location.search);

  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('attribution') === 'native') {
      writeNativeAttributionClaim(resolvedOrderId);
      return true;
    }
  } catch {
    // Ignore malformed search strings.
  }

  return readNativeAttributionClaim(resolvedOrderId);
}
