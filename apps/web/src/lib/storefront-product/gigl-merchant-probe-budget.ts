import { getRedis } from '@/lib/redis';
import { giglProbeLocalFallback } from './gigl-probe-local-fallback';
import { giglRedisProbeWindow } from './gigl-redis-probe-window';

// Threat model for unauthenticated PDP traffic:
// - Per-merchant sliding cap (2 discoveries / 10m -> <= ~86 GIGL quotes / 10m)
//   prevents crawling one store's long-tail price/weight combinations from
//   amplifying carrier traffic.
// - Platform-global circuit breaker (24 discoveries / 10m across all tenants)
//   bounds multi-tenant crawler surges while ensuring 4+ unrelated products
//   across a handful of merchants never starve another merchant's cold PDPs.
const MAX_DISCOVERIES_PER_MERCHANT_WINDOW = 2;
const MAX_DISCOVERIES_GLOBAL_WINDOW = 24;
const MERCHANT_DISCOVERY_WINDOW_MS = 10 * 60_000;
const PLATFORM_GLOBAL_BUCKET_KEY = '__platform_global__';

class GiglProbeBudgetExhaustedError extends Error {
  constructor() {
    super('GIGL schema probe merchant budget exhausted');
    this.name = 'GiglProbeBudgetExhaustedError';
  }
}

async function tryConsume(
  merchantId: string | undefined,
  now = Date.now()
): Promise<boolean> {
  const normalizedMerchantId = merchantId?.trim();
  if (!normalizedMerchantId) {
    return false;
  }

  const redis = getRedis();
  if (!redis) {
    const isProductionRuntime =
      process.env.NODE_ENV === 'production' ||
      Boolean(process.env.VERCEL && process.env.VERCEL !== '0');
    if (isProductionRuntime) {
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
    const outcome = await giglRedisProbeWindow.tryConsumeAtomicMultiBucket({
      redis,
      merchantId: normalizedMerchantId,
      merchantLimit: MAX_DISCOVERIES_PER_MERCHANT_WINDOW,
      globalLimit: MAX_DISCOVERIES_GLOBAL_WINDOW,
      windowMs: MERCHANT_DISCOVERY_WINDOW_MS,
      now,
    });

    if (outcome === 'merchant_exhausted') {
      console.warn('GIGL schema probe merchant budget exhausted', {
        merchantId: normalizedMerchantId,
        maxDiscoveriesPerWindow: MAX_DISCOVERIES_PER_MERCHANT_WINDOW,
        scope: 'redis-global',
        windowMs: MERCHANT_DISCOVERY_WINDOW_MS,
      });
      return false;
    }

    if (outcome === 'global_exhausted') {
      console.warn('GIGL schema probe global budget exhausted', {
        merchantId: normalizedMerchantId,
        maxDiscoveriesGlobalWindow: MAX_DISCOVERIES_GLOBAL_WINDOW,
        scope: 'redis-global',
        windowMs: MERCHANT_DISCOVERY_WINDOW_MS,
      });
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
  },
  tryConsume,
};
