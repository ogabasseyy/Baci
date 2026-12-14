import { Ratelimit } from '@upstash/ratelimit';
import type { Redis } from '@upstash/redis';
import { getRedis } from '@/lib/redis';

const MAX_DISCOVERIES_PER_MERCHANT_WINDOW = 4;
const MERCHANT_DISCOVERY_WINDOW_MS = 10 * 60_000;
const REDIS_PREFLIGHT_TIMEOUT_MS = 500;
const REDIS_CONSUME_TIMEOUT_MS = 2_000;
const MAX_TRACKED_MERCHANTS = 512;

class GiglProbeBudgetExhaustedError extends Error {
  constructor() {
    super('GIGL schema probe merchant budget exhausted');
    this.name = 'GiglProbeBudgetExhaustedError';
  }
}

let cachedRedisClient: Redis | null = null;
let cachedLimiter: Ratelimit | null = null;

const fallbackWindows = new Map<
  string,
  { timestamps: number[]; alertedForWindowCutoff: number }
>();

function isProductionServerlessRuntime(): boolean {
  return (
    process.env.NODE_ENV === 'production' ||
    Boolean(process.env.VERCEL && process.env.VERCEL !== '0')
  );
}

function getDistributedLimiter(): Ratelimit | null {
  const redis = getRedis();
  if (!redis) return null;
  if (cachedLimiter && cachedRedisClient === redis) {
    return cachedLimiter;
  }
  cachedRedisClient = redis;
  cachedLimiter = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(
      MAX_DISCOVERIES_PER_MERCHANT_WINDOW,
      '10 m'
    ),
    prefix: 'baci:gigl-schema-probe',
    timeout: REDIS_CONSUME_TIMEOUT_MS,
  });
  return cachedLimiter;
}

function withRedisDeadline<T>(
  operation: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    operation,
    new Promise<never>((_, reject) => {
      timeoutId = setTimeout(
        () => reject(new Error(`Redis GIGL probe ${label} timeout`)),
        timeoutMs
      );
    }),
  ]).finally(() => {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  });
}

function tryConsumeLocalDevFallback(
  normalizedMerchantId: string,
  now = Date.now()
): boolean {
  const cutoff = now - MERCHANT_DISCOVERY_WINDOW_MS;
  const existing = fallbackWindows.get(normalizedMerchantId);
  const activeTimestamps = (existing?.timestamps ?? []).filter(
    (timestamp) => timestamp > cutoff
  );

  if (activeTimestamps.length >= MAX_DISCOVERIES_PER_MERCHANT_WINDOW) {
    const oldestActive = activeTimestamps[0] ?? now;
    const alreadyAlerted =
      existing !== undefined && existing.alertedForWindowCutoff >= oldestActive;
    fallbackWindows.set(normalizedMerchantId, {
      timestamps: activeTimestamps,
      alertedForWindowCutoff: alreadyAlerted
        ? existing.alertedForWindowCutoff
        : oldestActive,
    });
    if (!alreadyAlerted) {
      console.warn('GIGL schema probe merchant budget exhausted', {
        merchantId: normalizedMerchantId,
        maxDiscoveriesPerWindow: MAX_DISCOVERIES_PER_MERCHANT_WINDOW,
        scope: 'local-dev-in-memory',
        windowMs: MERCHANT_DISCOVERY_WINDOW_MS,
      });
    }
    return false;
  }

  if (
    !fallbackWindows.has(normalizedMerchantId) &&
    fallbackWindows.size >= MAX_TRACKED_MERCHANTS
  ) {
    const oldestMerchant = fallbackWindows.keys().next().value;
    if (oldestMerchant !== undefined) {
      fallbackWindows.delete(oldestMerchant);
    }
  }

  activeTimestamps.push(now);
  fallbackWindows.set(normalizedMerchantId, {
    timestamps: activeTimestamps,
    alertedForWindowCutoff: existing?.alertedForWindowCutoff ?? 0,
  });
  return true;
}

/**
 * Enforces a merchant-global sliding-window probe cap across serverless
 * instances via Upstash Redis.
 *
 * Fails closed when `merchantId` is missing, when Upstash Redis is unconfigured
 * in production/Vercel runtimes (preventing per-instance budget multiplication),
 * or when Redis errors/times out. Bounded in-memory fallback is permitted only
 * in non-production local/test environments.
 */
async function tryConsume(
  merchantId: string | undefined,
  now = Date.now()
): Promise<boolean> {
  const normalizedMerchantId = merchantId?.trim();
  if (!normalizedMerchantId) {
    return false;
  }

  const limiter = getDistributedLimiter();
  if (!limiter) {
    if (isProductionServerlessRuntime()) {
      console.warn(
        'GIGL schema probe Redis unconfigured in production; failing closed',
        {
          merchantId: normalizedMerchantId,
          scope: 'redis-global',
        }
      );
      return false;
    }
    return tryConsumeLocalDevFallback(normalizedMerchantId, now);
  }

  try {
    const preflight = await withRedisDeadline(
      limiter.getRemaining(normalizedMerchantId),
      REDIS_PREFLIGHT_TIMEOUT_MS,
      'preflight'
    );
    if (preflight.remaining <= 0) {
      console.warn('GIGL schema probe merchant budget exhausted', {
        merchantId: normalizedMerchantId,
        maxDiscoveriesPerWindow: MAX_DISCOVERIES_PER_MERCHANT_WINDOW,
        scope: 'redis-global',
        windowMs: MERCHANT_DISCOVERY_WINDOW_MS,
      });
      return false;
    }

    const result = await withRedisDeadline(
      limiter.limit(normalizedMerchantId),
      REDIS_CONSUME_TIMEOUT_MS,
      'consume'
    );
    if (result.reason === 'timeout') {
      console.warn(
        'GIGL schema probe Redis limiter timed out; failing closed',
        {
          merchantId: normalizedMerchantId,
          scope: 'redis-global',
        }
      );
      return false;
    }
    if (!result.success) {
      console.warn('GIGL schema probe merchant budget exhausted', {
        merchantId: normalizedMerchantId,
        maxDiscoveriesPerWindow: MAX_DISCOVERIES_PER_MERCHANT_WINDOW,
        scope: 'redis-global',
        windowMs: MERCHANT_DISCOVERY_WINDOW_MS,
      });
    }
    return result.success;
  } catch (error) {
    console.warn(
      'GIGL schema probe Redis limiter unavailable; failing closed',
      {
        error: error instanceof Error ? error.message : String(error),
        merchantId: normalizedMerchantId,
        scope: 'redis-global',
      }
    );
    return false;
  }
}

async function consumeLiveProbeOrThrow(
  merchantId: string | undefined
): Promise<void> {
  if (!(await giglMerchantProbeBudget.tryConsume(merchantId))) {
    throw new GiglProbeBudgetExhaustedError();
  }
}

function isBudgetExhaustedError(error: unknown): boolean {
  return error instanceof GiglProbeBudgetExhaustedError;
}

function resetForTests(): void {
  fallbackWindows.clear();
  cachedLimiter = null;
  cachedRedisClient = null;
}

export const giglMerchantProbeBudget = {
  MAX_DISCOVERIES_PER_MERCHANT_WINDOW,
  MERCHANT_DISCOVERY_WINDOW_MS,
  consumeLiveProbeOrThrow,
  isBudgetExhaustedError,
  resetForTests,
  tryConsume,
};
