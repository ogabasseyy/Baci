import { createWarmEdgeDomainReadCache } from '@/lib/edge-domain-read-cache';

/**
 * Bounded 60-second positive cache of custom domains verified during live
 * cross-origin cart preflight, route CORS verification, or middleware origin
 * checks, allowing 429 rate-limit/quota responses to reflect verified custom
 * domains synchronously without uncached Edge Config or database lookups.
 */
export const warmCartCorsCustomDomains = createWarmEdgeDomainReadCache({
  maxEntries: 1_000,
  negativeTtlMs: 60_000,
  positiveTtlMs: 60_000,
});
