import { getRateLimitConfig } from '@/lib/rate-limit-routes';

export interface StandardRateLimitHeaderValues {
  limit: number;
  remaining: number;
  resetSeconds: number;
}

export function buildStandardRateLimitHeaders({
  limit,
  remaining,
  resetSeconds,
}: StandardRateLimitHeaderValues): Record<string, string> {
  return {
    'RateLimit-Limit': String(Math.max(0, Math.floor(limit))),
    'RateLimit-Remaining': String(Math.max(0, Math.floor(remaining))),
    'RateLimit-Reset': String(Math.max(0, Math.ceil(resetSeconds))),
  };
}

/**
 * Builds static, CDN-cache-safe IETF rate-limit policy headers from the
 * route's configured quota without performing a second limiter charge inside
 * the route handler.
 *
 * Dynamic `RateLimit-Remaining` and `RateLimit-Reset` are intentionally
 * omitted when only the static policy is available so clients never receive a
 * fabricated remaining budget or reset countdown (real per-client counts are
 * emitted from the live limiter on 429 responses in `createRateLimitResponse`).
 */
export function buildRouteRateLimitHeaders(
  pathname: string
): Record<string, string> {
  const { config } = getRateLimitConfig(pathname);
  const limit = Math.max(0, Math.floor(config.maxRequests));
  const windowSeconds = Math.max(1, Math.ceil(config.windowMs / 1000));
  return {
    'RateLimit-Limit': String(limit),
    'RateLimit-Policy': `${limit};w=${windowSeconds}`,
  };
}
