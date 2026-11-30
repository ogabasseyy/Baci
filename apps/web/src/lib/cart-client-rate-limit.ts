import { createHash } from 'node:crypto';
import {
  CART_CLIENT_CREDENTIAL_HEADER,
  isValidCartClientCredential,
} from '@baci/shared/cart';
import type { NextRequest } from 'next/server';
import type { RateLimitConfig, RateLimitResult } from './rate-limit';

type ApplyRateLimit = (
  identifier: string,
  pattern: string,
  config: RateLimitConfig
) => Promise<RateLimitResult>;

/**
 * Shared-egress multiplier matching `NETWORK_BACKSTOP_MULTIPLIER` in
 * `cart/request-quota.ts`, with a 600/min floor so 500+ distinct CGNAT
 * shoppers sharing one mobile carrier IP can bootstrap, create carts, and
 * issue handoffs within a single minute without colliding at middleware.
 */
const CART_CGNAT_MULTIPLIER = 25;
const CART_CGNAT_MIN_CEILING_PER_MINUTE = 600;
const HANDOFF_PREVIEW_TOKEN_PATTERN = /^ch1\.\S{3,2044}$/;

export function isCartClientRateLimitPath(pathname: string): boolean {
  return (
    pathname === '/api/storefront/cart' ||
    (pathname.startsWith('/api/storefront/cart/') &&
      pathname !== '/api/storefront/cart/legacy' &&
      pathname !== '/api/storefront/cart/preflight')
  );
}

/**
 * Pre-authentication CGNAT-safe rate limiting for storefront cart endpoints.
 *
 * When the caller presents a well-formed `x-baci-client-credential`, middleware
 * first enforces a distributed aggregate ceiling keyed by the non-spoofable
 * trusted client IP (bounding forged-credential rotation without allocating
 * per-credential keys past the ceiling), then enforces the endpoint's normal
 * budget (`20/min` on bootstrap/handoff, `100/min` on `/api/storefront`) per
 * hashed credential so shoppers behind carrier NAT do not starve each other.
 *
 * Callers without a valid credential return `null` and keep the standard
 * per-address bucket.
 */
export async function checkCartClientRateLimit(
  request: NextRequest,
  pattern: string,
  config: RateLimitConfig,
  trustedClientIdentifier: string,
  applyRateLimit: ApplyRateLimit
): Promise<RateLimitResult | null> {
  const credential = request.headers.get(CART_CLIENT_CREDENTIAL_HEADER);
  let bucketSubject: string | null = null;
  if (isValidCartClientCredential(credential)) {
    const normalizedHash = createHash('sha256')
      .update(credential.toLowerCase())
      .digest('hex');
    bucketSubject = `cart-credential:${normalizedHash}`;
  } else if (
    request.method === 'GET' &&
    pattern === '/api/storefront/cart/handoff'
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
    windowMs: config.windowMs,
    ...(config.failClosedWithoutRedis ? { failClosedWithoutRedis: true } : {}),
  };

  const ipCeiling = await applyRateLimit(
    trustedClientIdentifier,
    `${pattern}:cgnat-ip-ceiling`,
    ceilingConfig
  );
  if (!ipCeiling.allowed) {
    return ipCeiling;
  }

  return applyRateLimit(bucketSubject, pattern, config);
}
