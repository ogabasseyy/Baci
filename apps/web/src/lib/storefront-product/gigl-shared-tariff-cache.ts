import { after } from 'next/server';
import { getRedis } from '@/lib/redis';

const SHARED_TARIFF_KEY_PREFIX = 'baci:gigl-schema-tariff:v1';
const MERCHANT_GEN_KEY_PREFIX = 'baci:gigl-schema-tariff-gen:v1';
const SHARED_TARIFF_TTL_SECONDS = 86_400;
const MERCHANT_GEN_TTL_SECONDS = 7 * 86_400;
const REDIS_OP_TIMEOUT_MS = 1_200;

interface SharedTariffEnvelope<T> {
  gen: number;
  value: T;
}

export type SharedTariffLookupResult<T> =
  | { hit: true; generation: number; value: T }
  | { hit: false; generation: number | null };

interface TariffRedisClient {
  eval?: (
    script: string,
    keys: string[],
    args: (number | string)[]
  ) => Promise<unknown>;
  expire?: (key: string, seconds: number) => Promise<unknown>;
  get?: (key: string) => Promise<unknown>;
  incr?: (key: string) => Promise<number>;
  mget?: (...keys: string[]) => Promise<unknown[]>;
  set?: (
    key: string,
    value: string,
    opts?: { ex?: number }
  ) => Promise<unknown>;
}

const COMPARE_GEN_AND_SET_SCRIPT = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0') or 0
if current ~= tonumber(ARGV[1]) then
  return 0
end
redis.call('SET', KEYS[2], ARGV[2], 'EX', tonumber(ARGV[3]))
return 1
`;

function getCapableRedis():
  | (Required<Pick<TariffRedisClient, 'get' | 'mget' | 'set'>> &
      TariffRedisClient)
  | null {
  const client = getRedis() as unknown as TariffRedisClient | null;
  if (
    !client ||
    typeof client.get !== 'function' ||
    typeof client.mget !== 'function' ||
    typeof client.set !== 'function'
  ) {
    return null;
  }
  return client as Required<Pick<TariffRedisClient, 'get' | 'mget' | 'set'>> &
    TariffRedisClient;
}

function resolveMerchantScope(
  benchmarkKey: string,
  merchantId?: string
): string {
  const explicit = merchantId?.trim();
  if (explicit) return explicit;
  const prefix = benchmarkKey.split('|')[0]?.trim();
  return prefix || '__unscoped__';
}

function buildKeys(benchmarkKey: string, merchantId?: string) {
  const scope = resolveMerchantScope(benchmarkKey, merchantId);
  return {
    genKey: `${MERCHANT_GEN_KEY_PREFIX}:${scope}`,
    tariffKey: `${SHARED_TARIFF_KEY_PREFIX}:${benchmarkKey}`,
  };
}

function parseGeneration(raw: unknown): number {
  const parsed = typeof raw === 'number' ? raw : Number(raw ?? 0);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
}

function parseEnvelope<T>(raw: unknown): SharedTariffEnvelope<T> | null {
  if (raw === null || raw === undefined) return null;
  let candidate: unknown = raw;
  if (typeof raw === 'string') {
    try {
      candidate = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!candidate || typeof candidate !== 'object') return null;
  const record = candidate as Partial<SharedTariffEnvelope<T>>;
  if (
    typeof record.gen !== 'number' ||
    !Number.isInteger(record.gen) ||
    record.gen < 0 ||
    !('value' in record)
  ) {
    return null;
  }
  if (Array.isArray(record.value) && record.value.length === 0) {
    return null;
  }
  return { gen: record.gen, value: record.value as T };
}

function withBoundedRedisTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('GIGL shared tariff Redis timeout')),
      REDIS_OP_TIMEOUT_MS
    );
    timer.unref?.();
  });
  return Promise.race([work, timeoutPromise]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

async function read<T>(
  benchmarkKey: string,
  merchantId?: string
): Promise<SharedTariffLookupResult<T>> {
  const redis = getCapableRedis();
  if (!redis) return { hit: false, generation: null };
  const { genKey, tariffKey } = buildKeys(benchmarkKey, merchantId);
  try {
    const [rawGen, rawEnvelope] = await withBoundedRedisTimeout(
      redis.mget(genKey, tariffKey)
    );
    const generation = parseGeneration(rawGen);
    const envelope = parseEnvelope<T>(rawEnvelope);
    if (!envelope || envelope.gen !== generation) {
      return { hit: false, generation };
    }
    return { hit: true, generation, value: envelope.value };
  } catch {
    return { hit: false, generation: null };
  }
}

async function write<T>(
  benchmarkKey: string,
  merchantId: string | undefined,
  value: T,
  capturedGeneration: number | null
): Promise<void> {
  if (
    capturedGeneration === null ||
    value === null ||
    value === undefined ||
    (Array.isArray(value) && value.length === 0)
  ) {
    return;
  }
  const redis = getCapableRedis();
  if (!redis) return;
  const { genKey, tariffKey } = buildKeys(benchmarkKey, merchantId);
  const serializedPayload = JSON.stringify({
    gen: capturedGeneration,
    value,
  } satisfies SharedTariffEnvelope<T>);
  try {
    if (typeof redis.eval === 'function') {
      await withBoundedRedisTimeout(
        redis.eval(
          COMPARE_GEN_AND_SET_SCRIPT,
          [genKey, tariffKey],
          [capturedGeneration, serializedPayload, SHARED_TARIFF_TTL_SECONDS]
        )
      );
      return;
    }
    const currentGen = parseGeneration(
      await withBoundedRedisTimeout(redis.get(genKey))
    );
    // Do not publish pre-invalidation results when an eviction occurred mid-discovery.
    if (currentGen !== capturedGeneration) {
      return;
    }
    await withBoundedRedisTimeout(
      redis.set(tariffKey, serializedPayload, {
        ex: SHARED_TARIFF_TTL_SECONDS,
      })
    );
  } catch {
    // Fail open: local in-process cache remains populated for this Lambda.
  }
}

function evictMerchant(merchantId: string): Promise<void> {
  const normalized = merchantId.trim();
  if (!normalized) return Promise.resolve();
  const client = getRedis() as unknown as TariffRedisClient | null;
  if (!client || typeof client.incr !== 'function') return Promise.resolve();
  const genKey = `${MERCHANT_GEN_KEY_PREFIX}:${normalized}`;
  const evictionPromise = withBoundedRedisTimeout(
    client.incr(genKey).then(async () => {
      if (typeof client.expire === 'function') {
        await client.expire(genKey, MERCHANT_GEN_TTL_SECONDS);
      }
    })
  ).catch(() => undefined);
  try {
    after(() => evictionPromise);
  } catch {
    // Outside a Next.js request scope (e.g. unit tests); caller may await directly.
  }
  return evictionPromise;
}

export const giglSharedTariffCache = {
  SHARED_TARIFF_TTL_SECONDS,
  evictMerchant,
  isAvailable: (): boolean => getCapableRedis() !== null,
  read,
  write,
};
