import { Ratelimit } from '@upstash/ratelimit';
import type { Redis } from '@upstash/redis';
import { getRedis } from '@/lib/redis';
import { giglProbeLocalFallback } from './gigl-probe-local-fallback';
import { giglRedisProbeWindow } from './gigl-redis-probe-window';

const MAX_DISCOVERIES_PER_MERCHANT_WINDOW = 2;
const MAX_DISCOVERIES_GLOBAL_WINDOW = 4;
const MERCHANT_DISCOVERY_WINDOW_MS = 10 * 60_000;
const PLATFORM_GLOBAL_BUCKET_KEY = '__platform_global__';

class GiglProbeBudgetExhaustedError extends Error {
  constructor() {
    super('GIGL schema probe merchant budget exhausted');
    this.name = 'GiglProbeBudgetExhaustedError';
  }
}

let cachedRedisClient: Redis | null = null;
let cachedMerchantLimiter: Ratelimit | null = null;
let cachedGlobalLimiter: Ratelimit | null = null;

function isProductionServerlessRuntime(): boolean {
  return (
    process.env.NODE_ENV === 'production' ||
    Boolean(process.env.VERCEL && process.env.VERCEL !== '0')
  );
}

function getDistributedLimiters(): {
  merchantLimiter: Ratelimit;
  globalLimiter: Ratelimit;
} | null {
  const redis = getRedis();
  if (!redis) return null;
  if (
    cachedMerchantLimiter &&
    cachedGlobalLimiter &&
    cachedRedisClient === redis
  ) {
    return {
      merchantLimiter: cachedMerchantLimiter,
      globalLimiter: cachedGlobalLimiter,
    };
  }
  cachedRedisClient = redis;
  cachedMerchantLimiter = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(
      MAX_DISCOVERIES_PER_MERCHANT_WINDOW,
      '10 m'
    ),
    prefix: 'baci:gigl-schema-probe',
    timeout: giglRedisProbeWindow.REDIS_CONSUME_TIMEOUT_MS,
  });
  cachedGlobalLimiter = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(MAX_DISCOVERIES_GLOBAL_WINDOW, '10 m'),
    prefix: 'baci:gigl-schema-probe:global',
    timeout: giglRedisProbeWindow.REDIS_CONSUME_TIMEOUT_MS,
  });
  return {
    merchantLimiter: cachedMerchantLimiter,
    globalLimiter: cachedGlobalLimiter,
  };
}

async function tryConsume(
  merchantId: string | undefined,
  now = Date.now()
): Promise<boolean> {
  const normalizedMerchantId = merchantId?.trim();
  if (!normalizedMerchantId) {
    return false;
  }

  const limiters = getDistributedLimiters();
  if (!limiters) {
    if (isProductionServerlessRuntime()) {
      console.warn(
        'GIGL schema probe Redis unconfigured in production; failing closed',
        { merchantId: normalizedMerchantId, scope: 'redis-global' }
      );
      return false;
    }
    const merchantAllowed = giglProbeLocalFallback.tryConsumeBucket({
      bucketKey: `merchant:${normalizedMerchantId}`,
      limit: MAX_DISCOVERIES_PER_MERCHANT_WINDOW,
      windowMs: MERCHANT_DISCOVERY_WINDOW_MS,
      now,
      warnOnExhausted: () =>
        console.warn('GIGL schema probe merchant budget exhausted', {
          merchantId: normalizedMerchantId,
          maxDiscoveriesPerWindow: MAX_DISCOVERIES_PER_MERCHANT_WINDOW,
          scope: 'local-dev-in-memory',
          windowMs: MERCHANT_DISCOVERY_WINDOW_MS,
        }),
    });
    if (!merchantAllowed) return false;

    return giglProbeLocalFallback.tryConsumeBucket({
      bucketKey: PLATFORM_GLOBAL_BUCKET_KEY,
      limit: MAX_DISCOVERIES_GLOBAL_WINDOW,
      windowMs: MERCHANT_DISCOVERY_WINDOW_MS,
      now,
      warnOnExhausted: () =>
        console.warn('GIGL schema probe global budget exhausted', {
          merchantId: normalizedMerchantId,
          maxDiscoveriesGlobalWindow: MAX_DISCOVERIES_GLOBAL_WINDOW,
          scope: 'local-dev-in-memory',
          windowMs: MERCHANT_DISCOVERY_WINDOW_MS,
        }),
    });
  }

  try {
    const merchantHasCapacity = await giglRedisProbeWindow.preflightHasCapacity(
      limiters.merchantLimiter,
      normalizedMerchantId,
      'preflight',
      now
    );
    if (!merchantHasCapacity) {
      console.warn('GIGL schema probe merchant budget exhausted', {
        merchantId: normalizedMerchantId,
        maxDiscoveriesPerWindow: MAX_DISCOVERIES_PER_MERCHANT_WINDOW,
        scope: 'redis-global',
        windowMs: MERCHANT_DISCOVERY_WINDOW_MS,
      });
      return false;
    }

    const globalHasCapacity = await giglRedisProbeWindow.preflightHasCapacity(
      limiters.globalLimiter,
      PLATFORM_GLOBAL_BUCKET_KEY,
      'global-preflight',
      now
    );
    if (!globalHasCapacity) {
      console.warn('GIGL schema probe global budget exhausted', {
        merchantId: normalizedMerchantId,
        maxDiscoveriesGlobalWindow: MAX_DISCOVERIES_GLOBAL_WINDOW,
        scope: 'redis-global',
        windowMs: MERCHANT_DISCOVERY_WINDOW_MS,
      });
      return false;
    }

    const globalResult =
      await giglRedisProbeWindow.consumeWithLateTokenAccounting(
        limiters.globalLimiter,
        PLATFORM_GLOBAL_BUCKET_KEY,
        MERCHANT_DISCOVERY_WINDOW_MS,
        now
      );
    if (!globalResult.ok) {
      console.warn(
        globalResult.reason === 'timeout'
          ? 'GIGL schema probe Redis limiter timed out; failing closed'
          : 'GIGL schema probe global budget exhausted',
        { merchantId: normalizedMerchantId, scope: 'redis-global' }
      );
      return false;
    }

    let merchantResult: Awaited<
      ReturnType<typeof giglRedisProbeWindow.consumeWithLateTokenAccounting>
    >;
    try {
      merchantResult =
        await giglRedisProbeWindow.consumeWithLateTokenAccounting(
          limiters.merchantLimiter,
          normalizedMerchantId,
          MERCHANT_DISCOVERY_WINDOW_MS,
          now
        );
    } catch (error) {
      giglRedisProbeWindow.recordOrphanedToken(
        PLATFORM_GLOBAL_BUCKET_KEY,
        globalResult.reset,
        MERCHANT_DISCOVERY_WINDOW_MS,
        now
      );
      throw error;
    }

    if (!merchantResult.ok) {
      giglRedisProbeWindow.recordOrphanedToken(
        PLATFORM_GLOBAL_BUCKET_KEY,
        globalResult.reset,
        MERCHANT_DISCOVERY_WINDOW_MS,
        now
      );
      console.warn(
        merchantResult.reason === 'timeout'
          ? 'GIGL schema probe Redis limiter timed out; failing closed'
          : 'GIGL schema probe merchant budget exhausted',
        { merchantId: normalizedMerchantId, scope: 'redis-global' }
      );
      return false;
    }
    return true;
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

export const giglMerchantProbeBudget = {
  MAX_DISCOVERIES_GLOBAL_WINDOW,
  MAX_DISCOVERIES_PER_MERCHANT_WINDOW,
  MERCHANT_DISCOVERY_WINDOW_MS,
  consumeLiveProbeOrThrow,
  isBudgetExhaustedError: (error: unknown): boolean =>
    error instanceof GiglProbeBudgetExhaustedError,
  resetForTests: (): void => {
    giglProbeLocalFallback.resetForTests();
    giglRedisProbeWindow.resetForTests();
    cachedMerchantLimiter = null;
    cachedGlobalLimiter = null;
    cachedRedisClient = null;
  },
  tryConsume,
};
