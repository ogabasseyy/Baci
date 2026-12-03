import { Ratelimit } from '@upstash/ratelimit';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import {
  checkCartClientRateLimit,
  isCartClientRateLimitPath,
} from './cart-client-rate-limit';
import { checkLegacyBridgeRateLimit } from './legacy-bridge-rate-limit';
import {
  checkQuizPlayerRateLimit,
  isQuizPlayerPath,
} from './quiz-player-rate-limit';
import {
  getClientIdentifier,
  getRateLimitBucketKey,
  getTrustedClientIdentifier,
} from './rate-limit-client';
import { rateLimitDiagnostics } from './rate-limit-diagnostics';
import {
  checkMemoryRateLimit,
  resetMemoryRateLimitStore,
} from './rate-limit-memory';
import { getRateLimitConfig } from './rate-limit-routes';
import { getRedis } from './redis';

export { cleanupRateLimitStore } from './rate-limit-memory';
export {
  getClientIdentifier,
  getRateLimitBucketKey,
  getTrustedClientIdentifier,
};

export interface RateLimitConfig {
  maxRequests: number;
  windowMs: number;
  failClosedWithoutRedis?: boolean;
  reportDegraded?: boolean;
  skipMemoryFallback?: boolean;
  /**
   * Count with a fixed window instead of the sliding window. Half the Redis
   * commands per request, at the price of allowing a short burst across a
   * window boundary. For high-volume buckets where that burst is harmless.
   */
  fixedWindow?: boolean;
}

export interface RateLimitResult {
  allowed: boolean;
  degraded?: boolean;
  limit: number;
  remaining: number;
  resetTime: number;
  failureReason?:
    | 'distributed_limiter_unavailable'
    | 'trusted_client_ip_missing';
}

export type { RateLimitDiagnostic } from './rate-limit-diagnostics';
export const setRateLimitDiagnosticHook = rateLimitDiagnostics.setHook;

const IMEI_POLL_RATE_LIMIT: RateLimitConfig = {
  maxRequests: 120,
  windowMs: 60_000,
};

const upstashLimiters = new Map<string, Ratelimit>();

function getUpstashLimiter(config: RateLimitConfig): Ratelimit | null {
  const redis = getRedis();
  if (!redis) return null;

  const windowSeconds = `${Math.ceil(config.windowMs / 1000)} s` as const;
  const key = `${config.fixedWindow ? 'fixed' : 'sliding'}:${config.maxRequests}:${windowSeconds}`;

  let limiter = upstashLimiters.get(key);
  if (!limiter) {
    limiter = new Ratelimit({
      redis,
      limiter: config.fixedWindow
        ? Ratelimit.fixedWindow(config.maxRequests, windowSeconds)
        : Ratelimit.slidingWindow(config.maxRequests, windowSeconds),
      prefix: 'baci:ratelimit',
      ephemeralCache: new Map(),
    });
    upstashLimiters.set(key, limiter);
  }
  return limiter;
}

const LEGACY_BRIDGE_PATH = '/api/storefront/cart/legacy';

export function checkRateLimit(
  request: NextRequest,
  pathnameOverride?: string
): Promise<RateLimitResult> {
  // Alias-shaped API paths (e.g. /old-slug/api/...) must be bucketed by
  // their normalized endpoint pathname: the raw path matches no endpoint
  // pattern and would silently fall back to the generic 50/min default.
  const pathname = pathnameOverride ?? request.nextUrl.pathname;
  const { config, pattern } = getRateLimitConfig(pathname);
  const clientIdentifier = getRateLimitBucketKey(request);

  if (pathname === LEGACY_BRIDGE_PATH) {
    return checkLegacyBridgeRateLimit(
      request,
      pattern,
      config,
      getTrustedClientIdentifier(request),
      applyRateLimit
    );
  }

  if (isCartClientRateLimitPath(pathname)) {
    return checkCartClientRateLimit(
      request,
      pathname,
      pattern,
      config,
      getTrustedClientIdentifier(request),
      applyRateLimit
    ).then(
      (credentialResult) =>
        credentialResult ?? applyRateLimit(clientIdentifier, pattern, config)
    );
  }

  if (isQuizPlayerPath(pathname)) {
    // Quiz app requests are charged per signed-in player, not per shared
    // carrier address. Browser sessions (no access token) fall through.
    return checkQuizPlayerRateLimit(
      request,
      pattern,
      config,
      clientIdentifier,
      applyRateLimit
    ).then(
      (playerResult) =>
        playerResult ?? applyRateLimit(clientIdentifier, pattern, config)
    );
  }

  return applyRateLimit(clientIdentifier, pattern, config);
}

function denyWithoutDistributedBackend(
  config: RateLimitConfig,
  failureReason: NonNullable<
    RateLimitResult['failureReason']
  > = 'distributed_limiter_unavailable'
): RateLimitResult {
  return {
    allowed: false,
    limit: config.maxRequests,
    remaining: 0,
    resetTime: Date.now() + config.windowMs,
    failureReason,
  };
}

export async function applyRateLimit(
  identifier: string,
  pattern: string,
  config: RateLimitConfig
): Promise<RateLimitResult> {
  // Try Upstash first
  const limiter = getUpstashLimiter(config);
  if (limiter) {
    try {
      const upstashKey = `${identifier}:${pattern}`;
      const result = await limiter.limit(upstashKey);
      // Upstash's default timeout returns success=true; sensitive budgets
      // must treat that fallback as a distributed-backend failure.
      if (config.failClosedWithoutRedis && result.reason === 'timeout')
        throw new Error('Distributed rate limiter timed out');
      void rateLimitDiagnostics.report({
        backend: 'redis',
        reason: 'redis_success',
      });
      return {
        allowed: result.success,
        limit: result.limit,
        remaining: result.remaining,
        resetTime: result.reset,
      };
    } catch {
      void rateLimitDiagnostics.report({
        backend: 'memory',
        reason: 'redis_error',
      });
    }
  } else {
    void rateLimitDiagnostics.report({
      backend: 'memory',
      reason: 'redis_unavailable',
    });
  }
  if (config.failClosedWithoutRedis) {
    return denyWithoutDistributedBackend(config);
  }
  if (config.skipMemoryFallback) {
    return {
      allowed: true,
      degraded: true,
      limit: config.maxRequests,
      remaining: config.maxRequests,
      resetTime: Date.now() + config.windowMs,
    };
  }
  const memoryResult = checkMemoryRateLimit(identifier, pattern, config);
  return config.reportDegraded
    ? { ...memoryResult, degraded: true }
    : memoryResult;
}

export function checkTrustedDistributedRateLimit(
  request: NextRequest,
  pattern: string,
  limits: Pick<RateLimitConfig, 'maxRequests' | 'windowMs'>
): Promise<RateLimitResult> {
  const client = getTrustedClientIdentifier(request);
  const config = { ...limits, failClosedWithoutRedis: true };
  if (client === 'unknown') {
    return Promise.resolve(
      denyWithoutDistributedBackend(config, 'trusted_client_ip_missing')
    );
  }
  return applyRateLimit(client, pattern, config);
}

export function checkImeiPollRateLimit(
  request: NextRequest
): Promise<RateLimitResult> {
  return applyRateLimit(
    getRateLimitBucketKey(request),
    '/api/storefront/imei-check/:lookupId:poll',
    IMEI_POLL_RATE_LIMIT
  );
}

/** Authenticated Oxygen provider budgets must be shared across instances. */
export function checkOxygenProviderRateLimit(
  userId: string,
  bucket: string,
  maxRequests: number
): Promise<RateLimitResult> {
  return applyRateLimit(userId, `oxygen-provider:${bucket}`, {
    maxRequests,
    windowMs: 60_000,
    failClosedWithoutRedis: true,
  });
}

export function checkOxygenPhoneRedemptionRateLimit(
  request: NextRequest
): Promise<RateLimitResult> {
  return applyRateLimit(
    getTrustedClientIdentifier(request),
    'oxygen-phone-redemption',
    { maxRequests: 10, windowMs: 60_000, failClosedWithoutRedis: true }
  );
}

/** Per-user + merchant budget for Merchant Agent streaming & action routes. */
export function checkMerchantAgentRateLimit(
  userId: string,
  merchantId: string
): Promise<RateLimitResult> {
  return applyRateLimit(`${merchantId}:${userId}`, '/api/merchant/agent', {
    maxRequests: 25,
    windowMs: 60_000,
  });
}

// ---------------------------------------------------------------------------
// Response helper
// ---------------------------------------------------------------------------

export function createRateLimitResponse(
  limit: number,
  remaining: number,
  resetTime: number
): NextResponse {
  const retryAfterSeconds = Math.max(
    0,
    Math.ceil((resetTime - Date.now()) / 1000)
  );

  const response = NextResponse.json(
    {
      error: 'Too many requests',
      message: 'Rate limit exceeded. Please try again later.',
      retryAfter: retryAfterSeconds,
    },
    { status: 429 }
  );

  response.headers.set('X-RateLimit-Limit', limit.toString());
  response.headers.set('X-RateLimit-Remaining', remaining.toString());
  response.headers.set('X-RateLimit-Reset', new Date(resetTime).toISOString());
  response.headers.set('Retry-After', retryAfterSeconds.toString());

  return response;
}

export function __resetRateLimitStoreForTesting(): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      '__resetRateLimitStoreForTesting should only be called in test environment'
    );
  }
  resetMemoryRateLimitStore();
  upstashLimiters.clear();
  rateLimitDiagnostics.reset();
}
