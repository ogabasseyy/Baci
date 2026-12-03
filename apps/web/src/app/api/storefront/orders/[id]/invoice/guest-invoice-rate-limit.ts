import { Ratelimit } from '@upstash/ratelimit';
import type { NextRequest } from 'next/server';
import type { RateLimitConfig, RateLimitResult } from '@/lib/rate-limit';
import { getRateLimitBucketKey } from '@/lib/rate-limit-client';
import { checkMemoryRateLimit } from '@/lib/rate-limit-memory';
import { getRedis } from '@/lib/redis';

const GUEST_INVOICE_PATTERN = '/api/storefront/orders/:id/invoice';
const GUEST_INVOICE_RATE_LIMIT: RateLimitConfig = {
  maxRequests: 5,
  windowMs: 60_000,
};

let upstashLimiter: Ratelimit | null = null;

function getGuestInvoiceLimiter(): Ratelimit | null {
  const redis = getRedis();
  if (!redis) return null;
  if (!upstashLimiter) {
    upstashLimiter = new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(
        GUEST_INVOICE_RATE_LIMIT.maxRequests,
        '60 s'
      ),
      prefix: 'baci:ratelimit',
      ephemeralCache: new Map(),
    });
  }
  return upstashLimiter;
}

export async function checkGuestInvoiceRateLimit(
  request: NextRequest,
  orderId: string
): Promise<RateLimitResult> {
  const identifier = `${orderId}:${getRateLimitBucketKey(request)}`;
  const limiter = getGuestInvoiceLimiter();
  if (limiter) {
    try {
      const result = await limiter.limit(
        `${GUEST_INVOICE_PATTERN}:${identifier}`
      );
      return {
        allowed: result.success,
        limit: result.limit,
        remaining: result.remaining,
        resetTime: result.reset,
      };
    } catch {
      // Fall back to bounded in-memory limiter if Redis is temporarily unavailable.
    }
  }
  return checkMemoryRateLimit(
    identifier,
    GUEST_INVOICE_PATTERN,
    GUEST_INVOICE_RATE_LIMIT
  );
}
