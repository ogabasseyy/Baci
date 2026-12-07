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
 * Builds RFC/IETF standard `RateLimit-*` headers derived from the route's
 * configured rate-limit policy without performing a second Redis/memory charge
 * inside the route handler.
 */
export function buildRouteRateLimitHeaders(
  pathname: string
): Record<string, string> {
  const { config } = getRateLimitConfig(pathname);
  return buildStandardRateLimitHeaders({
    limit: config.maxRequests,
    remaining: Math.max(0, config.maxRequests - 1),
    resetSeconds: Math.ceil(config.windowMs / 1000),
  });
}
