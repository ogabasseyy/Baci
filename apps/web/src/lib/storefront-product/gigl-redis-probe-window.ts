import { randomUUID } from 'node:crypto';
import type { Redis } from '@upstash/redis';

const REDIS_CONSUME_TIMEOUT_MS = 2_000;

const ATOMIC_MULTI_BUCKET_SLIDING_WINDOW_LUA = `
local now = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local merchantLimit = tonumber(ARGV[3])
local globalLimit = tonumber(ARGV[4])
local tokenId = ARGV[5]
local cost = tonumber(ARGV[6]) or 1
local cutoff = now - windowMs

redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', cutoff)
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', cutoff)

if redis.call('ZCARD', KEYS[1]) + cost > merchantLimit then
  return 'merchant_exhausted'
end
if redis.call('ZCARD', KEYS[2]) + cost > globalLimit then
  return 'global_exhausted'
end

if cost <= 1 then
  redis.call('ZADD', KEYS[1], now, tokenId)
  redis.call('ZADD', KEYS[2], now, tokenId)
else
  for idx = 1, cost do
    local member = tokenId .. ':' .. idx
    redis.call('ZADD', KEYS[1], now, member)
    redis.call('ZADD', KEYS[2], now, member)
  end
end
redis.call('PEXPIRE', KEYS[1], windowMs)
redis.call('PEXPIRE', KEYS[2], windowMs)
return 'ok'
`;

export type AtomicProbeConsumeOutcome =
  | 'ok'
  | 'merchant_exhausted'
  | 'global_exhausted';

async function releaseOrphanedTokenInRedis(
  redis: Redis,
  merchantKey: string,
  globalKey: string,
  tokenId: string,
  cost = 1
): Promise<void> {
  const members =
    cost <= 1
      ? [tokenId]
      : Array.from({ length: cost }, (_, idx) => `${tokenId}:${idx + 1}`);
  await Promise.allSettled([
    redis.zrem(merchantKey, ...members),
    redis.zrem(globalKey, ...members),
  ]);
}

function parseLuaOutcome(rawOutcome: unknown): AtomicProbeConsumeOutcome {
  if (
    rawOutcome === 'ok' ||
    rawOutcome === 'merchant_exhausted' ||
    rawOutcome === 'global_exhausted'
  ) {
    return rawOutcome;
  }
  throw new Error(`Unexpected GIGL Redis Lua outcome: ${String(rawOutcome)}`);
}

/**
 * Atomically checks and consumes both per-merchant and platform-global GIGL
 * probe sliding windows inside Upstash Redis in one Lua transaction, using a
 * single mutually-exclusive settlement latch (`settledOwner`) so every token
 * whose caller timed out is unconditionally released via `ZREM` and no token
 * delivered to a winning caller is ever released.
 */
export const giglRedisProbeWindow = {
  REDIS_CONSUME_TIMEOUT_MS,

  tryConsumeAtomicMultiBucket({
    redis,
    merchantId,
    merchantLimit,
    globalLimit,
    windowMs,
    cost = 1,
    keyNamespace = 'baci:gigl-schema-probe',
    now = Date.now(),
  }: {
    redis: Redis;
    merchantId: string;
    merchantLimit: number;
    globalLimit: number;
    windowMs: number;
    cost?: number;
    keyNamespace?: string;
    now?: number;
  }): Promise<AtomicProbeConsumeOutcome> {
    const normalizedCost = Math.max(1, Math.trunc(cost));
    const merchantKey = `${keyNamespace}:merchant:${merchantId}`;
    const globalKey = `${keyNamespace}:global`;
    const tokenId = `${now}:${randomUUID()}`;
    const evalArgs = [
      String(now),
      String(windowMs),
      String(merchantLimit),
      String(globalLimit),
      tokenId,
      ...(normalizedCost > 1 ? [String(normalizedCost)] : []),
    ];

    return new Promise<AtomicProbeConsumeOutcome>((resolve, reject) => {
      let settledOwner: 'caller' | 'timeout' | null = null;
      const timeoutId = setTimeout(() => {
        if (settledOwner !== null) return;
        settledOwner = 'timeout';
        reject(new Error('Redis GIGL probe consume timeout'));
      }, REDIS_CONSUME_TIMEOUT_MS);

      redis
        .eval(
          ATOMIC_MULTI_BUCKET_SLIDING_WINDOW_LUA,
          [merchantKey, globalKey],
          evalArgs
        )
        .then(
          (rawOutcome) => {
            if (settledOwner === null) {
              settledOwner = 'caller';
              clearTimeout(timeoutId);
              try {
                resolve(parseLuaOutcome(rawOutcome));
              } catch (parseError) {
                reject(parseError);
              }
              return;
            }
            if (rawOutcome === 'ok') {
              void releaseOrphanedTokenInRedis(
                redis,
                merchantKey,
                globalKey,
                tokenId,
                normalizedCost
              );
            }
          },
          (error: unknown) => {
            if (settledOwner === null) {
              settledOwner = 'caller';
              clearTimeout(timeoutId);
              reject(error);
            }
          }
        );
    });
  },
};
