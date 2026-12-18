import { getRedis } from '@/lib/redis';
import { giglProbeLocalFallback } from './gigl-probe-local-fallback';
import { giglRedisProbeWindow } from './gigl-redis-probe-window';

// Threat model for unauthenticated PDP traffic:
// - Per-merchant sliding caps (2 discoveries / 10m AND <= 252 destination quote
//   calls / 10m) prevent crawling one store's long-tail price/weight combinations
//   from amplifying carrier traffic even at the 120-station + 6-GPS ceiling.
// - Platform-global circuit breakers (24 discoveries / 10m AND <= 504 destination
//   quote calls / 10m across all tenants) bound multi-tenant crawler surges both
//   at discovery entry and before each destination-quote wave fans out.
const MAX_DISCOVERIES_PER_MERCHANT_WINDOW = 2;
const MAX_DISCOVERIES_GLOBAL_WINDOW = 24;
const MAX_QUOTE_CALLS_PER_MERCHANT_WINDOW = 252;
const MAX_QUOTE_CALLS_GLOBAL_WINDOW = 504;
const MERCHANT_DISCOVERY_WINDOW_MS = 10 * 60_000;
const PLATFORM_GLOBAL_BUCKET_KEY = '__platform_global__';
const PLATFORM_GLOBAL_QUOTES_BUCKET_KEY = '__platform_global_quotes__';

class GiglProbeBudgetExhaustedError extends Error {
  constructor() {
    super('GIGL schema probe merchant budget exhausted');
    this.name = 'GiglProbeBudgetExhaustedError';
  }
}

function isProductionRuntime(): boolean {
  return (
    process.env.NODE_ENV === 'production' ||
    Boolean(process.env.VERCEL && process.env.VERCEL !== '0')
  );
}

async function tryConsumeWindow({
  merchantId,
  cost,
  merchantLimit,
  globalLimit,
  localMerchantPrefix,
  localGlobalKey,
  redisNamespace,
  now,
}: {
  merchantId: string | undefined;
  cost: number;
  merchantLimit: number;
  globalLimit: number;
  localMerchantPrefix: string;
  localGlobalKey: string;
  redisNamespace: string;
  now: number;
}): Promise<boolean> {
  const normalizedMerchantId = merchantId?.trim();
  if (!normalizedMerchantId || !Number.isFinite(cost) || cost <= 0) {
    return false;
  }
  const normalizedCost = Math.max(1, Math.trunc(cost));

  const redis = getRedis();
  if (!redis) {
    if (isProductionRuntime()) {
      console.warn(
        'GIGL schema probe Redis unconfigured in production; failing closed',
        { merchantId: normalizedMerchantId, scope: 'redis-global' }
      );
      return false;
    }

    return giglProbeLocalFallback.tryConsumeBuckets({
      buckets: [
        {
          bucketKey: `${localMerchantPrefix}:${normalizedMerchantId}`,
          cost: normalizedCost,
          limit: merchantLimit,
          warnOnExhausted: () =>
            console.warn('GIGL schema probe merchant budget exhausted', {
              merchantId: normalizedMerchantId,
              limit: merchantLimit,
              scope: 'local-dev-in-memory',
              windowMs: MERCHANT_DISCOVERY_WINDOW_MS,
            }),
        },
        {
          bucketKey: localGlobalKey,
          cost: normalizedCost,
          limit: globalLimit,
          warnOnExhausted: () =>
            console.warn('GIGL schema probe global budget exhausted', {
              merchantId: normalizedMerchantId,
              limit: globalLimit,
              scope: 'local-dev-in-memory',
              windowMs: MERCHANT_DISCOVERY_WINDOW_MS,
            }),
        },
      ],
      windowMs: MERCHANT_DISCOVERY_WINDOW_MS,
      now,
    });
  }

  try {
    const outcome = await giglRedisProbeWindow.tryConsumeAtomicMultiBucket({
      redis,
      merchantId: normalizedMerchantId,
      merchantLimit,
      globalLimit,
      windowMs: MERCHANT_DISCOVERY_WINDOW_MS,
      cost: normalizedCost,
      keyNamespace: redisNamespace,
      now,
    });

    if (outcome === 'merchant_exhausted') {
      console.warn('GIGL schema probe merchant budget exhausted', {
        merchantId: normalizedMerchantId,
        limit: merchantLimit,
        scope: 'redis-global',
        windowMs: MERCHANT_DISCOVERY_WINDOW_MS,
      });
      return false;
    }

    if (outcome === 'global_exhausted') {
      console.warn('GIGL schema probe global budget exhausted', {
        merchantId: normalizedMerchantId,
        limit: globalLimit,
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

function tryConsume(
  merchantId: string | undefined,
  now = Date.now()
): Promise<boolean> {
  return tryConsumeWindow({
    merchantId,
    cost: 1,
    merchantLimit: MAX_DISCOVERIES_PER_MERCHANT_WINDOW,
    globalLimit: MAX_DISCOVERIES_GLOBAL_WINDOW,
    localMerchantPrefix: 'merchant',
    localGlobalKey: PLATFORM_GLOBAL_BUCKET_KEY,
    redisNamespace: 'baci:gigl-schema-probe',
    now,
  });
}

function tryConsumeQuotes(
  merchantId: string | undefined,
  quoteCount: number,
  now = Date.now()
): Promise<boolean> {
  return tryConsumeWindow({
    merchantId,
    cost: quoteCount,
    merchantLimit: MAX_QUOTE_CALLS_PER_MERCHANT_WINDOW,
    globalLimit: MAX_QUOTE_CALLS_GLOBAL_WINDOW,
    localMerchantPrefix: 'merchant-quotes',
    localGlobalKey: PLATFORM_GLOBAL_QUOTES_BUCKET_KEY,
    redisNamespace: 'baci:gigl-schema-probe-quotes',
    now,
  });
}

async function consumeLiveProbeOrThrow(
  merchantId: string | undefined
): Promise<void> {
  if (!(await giglMerchantProbeBudget.tryConsume(merchantId))) {
    throw new GiglProbeBudgetExhaustedError();
  }
}

async function consumeQuoteVolumeOrThrow(
  merchantId: string | undefined,
  quoteCount: number
): Promise<void> {
  if (
    !(await giglMerchantProbeBudget.tryConsumeQuotes(merchantId, quoteCount))
  ) {
    throw new GiglProbeBudgetExhaustedError();
  }
}

export const giglMerchantProbeBudget = {
  MAX_DISCOVERIES_GLOBAL_WINDOW,
  MAX_DISCOVERIES_PER_MERCHANT_WINDOW,
  MAX_QUOTE_CALLS_GLOBAL_WINDOW,
  MAX_QUOTE_CALLS_PER_MERCHANT_WINDOW,
  MERCHANT_DISCOVERY_WINDOW_MS,
  consumeLiveProbeOrThrow,
  consumeQuoteVolumeOrThrow,
  isBudgetExhaustedError: (error: unknown): boolean =>
    error instanceof GiglProbeBudgetExhaustedError,
  resetForTests: (): void => {
    giglProbeLocalFallback.resetForTests();
  },
  tryConsume,
  tryConsumeQuotes,
};
