import {
  createStorefrontPreflightCircuitBreaker,
  type StorefrontPreflightCircuitBreaker,
} from '@/lib/storefront-preflight-circuit-breaker';

const MAX_BREAKER_ENTRIES = 500;

const merchantClassificationBreakers = new Map<
  string,
  StorefrontPreflightCircuitBreaker
>();
const overflowClassificationBreaker = createStorefrontPreflightCircuitBreaker({
  threshold: 5,
  cooldownMs: 30_000,
});

const TIMEOUT_NETWORK_CODES = new Set([
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);
const TRANSPORT_NETWORK_CODE_PATTERN =
  /^(?:ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|EAI_AGAIN|EPIPE|UND_ERR_[A-Z0-9_]+)$/;

/** Normalized error carrying sanitized reason/code for optional classification fail-open logs. */
export class BlogClassificationReadError extends Error {
  readonly code?: string;
  readonly reason: string;

  constructor(message: string, reason: string, code?: string) {
    super(message);
    this.name = 'BlogClassificationReadError';
    this.reason = reason;
    this.code = code;
  }
}

/** Returns the per-merchant breaker, preserving active open breakers across capacity eviction. */
export function getMerchantClassificationBreaker(
  merchantId: string
): StorefrontPreflightCircuitBreaker {
  const existing = merchantClassificationBreakers.get(merchantId);
  if (existing) {
    // Refresh insertion order so active merchants stay resident (LRU).
    merchantClassificationBreakers.delete(merchantId);
    merchantClassificationBreakers.set(merchantId, existing);
    return existing;
  }
  if (merchantClassificationBreakers.size >= MAX_BREAKER_ENTRIES) {
    const now = Date.now();
    let evictKey: string | undefined;
    for (const [key, entry] of merchantClassificationBreakers) {
      if (!entry.peekOpen(now)) {
        evictKey = key;
        break;
      }
    }
    if (!evictKey) {
      // Never evict an unexpired open breaker during a broad outage.
      return overflowClassificationBreaker;
    }
    merchantClassificationBreakers.delete(evictKey);
  }
  const breaker = createStorefrontPreflightCircuitBreaker({
    threshold: 5,
    cooldownMs: 30_000,
  });
  merchantClassificationBreakers.set(merchantId, breaker);
  return breaker;
}

/** Classifies thrown RPC/client errors so only transport or timeout failures trip the breaker. */
export function classifyThrownTransportError(
  error: unknown
): 'timeout' | 'fetch-error' | null {
  if (error instanceof DOMException) {
    return error.name === 'AbortError' || error.name === 'TimeoutError'
      ? 'timeout'
      : null;
  }
  if (!(error instanceof Error)) {
    return null;
  }
  if (error.name === 'AbortError' || error.name === 'TimeoutError') {
    return 'timeout';
  }
  const code =
    'code' in error && typeof error.code === 'string' ? error.code.trim() : '';
  const cause =
    'cause' in error && error.cause && typeof error.cause === 'object'
      ? (error.cause as { code?: unknown })
      : undefined;
  const causeCode = typeof cause?.code === 'string' ? cause.code.trim() : '';
  if (TIMEOUT_NETWORK_CODES.has(code) || TIMEOUT_NETWORK_CODES.has(causeCode)) {
    return 'timeout';
  }
  if (
    TRANSPORT_NETWORK_CODE_PATTERN.test(code) ||
    TRANSPORT_NETWORK_CODE_PATTERN.test(causeCode) ||
    (error instanceof TypeError && /fetch failed/i.test(error.message))
  ) {
    return 'fetch-error';
  }
  return null;
}

/** Test hook to clear all per-merchant and overflow blog-classification breakers. */
export function resetBlogClassificationsCircuitBreaker(): void {
  merchantClassificationBreakers.clear();
  overflowClassificationBreaker.reset();
}
