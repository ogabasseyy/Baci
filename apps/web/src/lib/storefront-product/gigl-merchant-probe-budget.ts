import { Ratelimit } from '@upstash/ratelimit';
import type { Redis } from '@upstash/redis';
import { getRedis } from '@/lib/redis';

const MAX_DISCOVERIES_PER_MERCHANT_WINDOW = 4;
const MERCHANT_DISCOVERY_WINDOW_MS = 10 * 60_000;
const REDIS_LIMIT_TIMEOUT_MS = 350;
const MAX_TRACKED_MERCHANTS = 512;

let cachedRedisClient: Redis | null = null;
let cachedLimiter: Ratelimit | null = null;

const fallbackWindows = new Map<
  string,
  { timestamps: number[]; alertedForWindowCutoff: number }
>();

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
  });
  return cachedLimiter;
}

function tryConsumeInMemoryFallback(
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
        scope: 'in-memory-fallback',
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

async function tryConsume(
  merchantId: string | undefined,
  now = Date.now()
): Promise<boolean> {
  const normalizedMerchantId = merchantId?.trim();
  if (!normalizedMerchantId) {
    return true;
  }

  const limiter = getDistributedLimiter();
  if (!limiter) {
    return tryConsumeInMemoryFallback(normalizedMerchantId, now);
  }

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      limiter.limit(normalizedMerchantId),
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(
          () => reject(new Error('Redis GIGL probe limiter timeout')),
          REDIS_LIMIT_TIMEOUT_MS
        );
      }),
    ]);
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
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}

function resetForTests(): void {
  fallbackWindows.clear();
  cachedLimiter = null;
  cachedRedisClient = null;
}

export const giglMerchantProbeBudget = {
  MAX_DISCOVERIES_PER_MERCHANT_WINDOW,
  MERCHANT_DISCOVERY_WINDOW_MS,
  resetForTests,
  tryConsume,
};
