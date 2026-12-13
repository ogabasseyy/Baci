import { createHash } from 'node:crypto';
import {
  CART_CLIENT_CREDENTIAL_HEADER,
  isValidCartClientCredential,
} from '@baci/shared/cart';
import type { NextRequest } from 'next/server';
import { isShoppingSessionRequest } from './cart-session-rate-limit-paths';
import type { RateLimitConfig, RateLimitResult } from './rate-limit';

type ApplyRateLimit = (
  identifier: string,
  pattern: string,
  config: RateLimitConfig
) => Promise<RateLimitResult>;

/**
 * Shared-egress multiplier matching `NETWORK_BACKSTOP_MULTIPLIER` in
 * `cart/request-quota.ts`, with a 1,500/min floor per endpoint+method so 500+
 * distinct CGNAT shoppers behind one mobile carrier IP can bootstrap, create
 * carts, issue handoffs, preview handoffs, and redeem handoffs within the same
 * minute without colliding at middleware.
 */
const CART_CGNAT_MULTIPLIER = 25;
const CART_CGNAT_MIN_CEILING_PER_MINUTE = 1_500;
const HANDOFF_PREVIEW_TOKEN_PATTERN = /^ch1\.\S{3,2044}$/;

const CART_CGNAT_CLIENT_CREDENTIAL_PATHS: ReadonlySet<string> = new Set([
  '/api/csrf',
  '/api/storefront/cart',
  '/api/storefront/cart/bootstrap',
  '/api/storefront/cart/commands',
  '/api/storefront/cart/handoff',
  '/api/storefront/cart/handoff/redeem',
  '/api/storefront/cart/checkout',
]);

export function isCartClientRateLimitPath(
  pathname: string,
  method: string
): boolean {
  return (
    CART_CGNAT_CLIENT_CREDENTIAL_PATHS.has(pathname) ||
    isShoppingSessionRequest(pathname, method)
  );
}

/**
 * Pre-authentication CGNAT-safe rate limiting for storefront cart endpoints.
 *
 * Returns `null` when the pathname is not an eligible cart path or when the
 * caller supplies neither a valid `x-baci-client-credential` nor (on `GET`
 * handoff preview) a valid `ch1.*` `x-handoff-token`, letting `checkRateLimit`
 * fall back to the standard per-IP bucket.
 */
export async function checkCartClientRateLimit(
  request: NextRequest,
  pathname: string,
  pattern: string,
  config: RateLimitConfig,
  trustedClientIdentifier: string,
  applyRateLimit: ApplyRateLimit
): Promise<RateLimitResult | null> {
  if (!isCartClientRateLimitPath(pathname, request.method)) {
    return null;
  }

  const credential = request.headers.get(CART_CLIENT_CREDENTIAL_HEADER);
  let bucketSubject: string | null = null;
  if (isValidCartClientCredential(credential)) {
    const normalizedHash = createHash('sha256')
      .update(credential.toLowerCase())
      .digest('hex');
    bucketSubject = `cart-credential:${normalizedHash}`;
  } else if (
    request.method === 'GET' &&
    pathname === '/api/storefront/cart/handoff'
  ) {
    const handoffToken = request.headers.get('x-handoff-token')?.trim() ?? '';
    if (HANDOFF_PREVIEW_TOKEN_PATTERN.test(handoffToken)) {
      const tokenHash = createHash('sha256').update(handoffToken).digest('hex');
      bucketSubject = `handoff-preview:${tokenHash}`;
    }
  }
  if (!bucketSubject) {
    return null;
  }

  const ceilingConfig: RateLimitConfig = {
    maxRequests: Math.max(
      CART_CGNAT_MIN_CEILING_PER_MINUTE,
      config.maxRequests * CART_CGNAT_MULTIPLIER
    ),
    reportDegraded: true,
    windowMs: config.windowMs,
    ...(config.failClosedWithoutRedis ? { failClosedWithoutRedis: true } : {}),
  };

  // Partition the CGNAT IP ceiling by normalized pathname + method so POST
  // issuance, credentialless GET preview, and POST redeem on /handoff (or
  // sibling endpoints under /api/storefront) never starve each other.
  const ipCeiling = await applyRateLimit(
    trustedClientIdentifier,
    `${pathname}:${request.method}:cgnat-ip-ceiling`,
    ceilingConfig
  );
  if (!ipCeiling.allowed || ipCeiling.degraded) {
    // When Redis is unavailable (`degraded`), counters live in the bounded
    // 10,000-entry in-memory fallback. Skip per-credential/per-token buckets
    // and rely solely on the trusted-IP ceiling so rotating headers cannot
    // exhaust `memoryStore` and starve unrelated routes or shoppers.
    const { degraded: _degraded, ...publicCeiling } = ipCeiling;
    return publicCeiling;
  }

  const credentialResult = await applyRateLimit(bucketSubject, pattern, {
    ...config,
    skipMemoryFallback: true,
  });
  if (credentialResult.degraded) {
    const { degraded: _degraded, ...publicCeiling } = ipCeiling;
    return publicCeiling;
  }
  return credentialResult;
}
