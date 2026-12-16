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

interface TariffRedisClient {
  get?: (key: string) => Promise<unknown>;
  incr?: (key: string) => Promise<number>;
  mget?: (...keys: string[]) => Promise<unknown[]>;
  set?: (
    key: string,
    value: string,
    opts?: { ex?: number }
  ) => Promise<unknown>;
  expire?: (key: string, seconds: number) => Promise<unknown>;
}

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
): Promise<{ hit: true; value: T } | null> {
  const redis = getCapableRedis();
  if (!redis) return null;
  const { genKey, tariffKey } = buildKeys(benchmarkKey, merchantId);
  try {
    const [rawGen, rawEnvelope] = await withBoundedRedisTimeout(
      redis.mget(genKey, tariffKey)
    );
    const envelope = parseEnvelope<T>(rawEnvelope);
    if (!envelope || envelope.gen !== parseGeneration(rawGen)) {
      return null;
    }
    return { hit: true, value: envelope.value };
  } catch {
    return null;
  }
}

async function write<T>(
  benchmarkKey: string,
  merchantId: string | undefined,
  value: T
): Promise<void> {
  if (value === null || value === undefined) return;
  if (Array.isArray(value) && value.length === 0) return;
  const redis = getCapableRedis();
  if (!redis) return;
  const { genKey, tariffKey } = buildKeys(benchmarkKey, merchantId);
  try {
    const currentGen = parseGeneration(
      await withBoundedRedisTimeout(redis.get(genKey))
    );
    const payload: SharedTariffEnvelope<T> = { gen: currentGen, value };
    await withBoundedRedisTimeout(
      redis.set(tariffKey, JSON.stringify(payload), {
        ex: SHARED_TARIFF_TTL_SECONDS,
      })
    );
  } catch {
    // Fail open: local in-process cache remains populated for this Lambda.
  }
}

function evictMerchant(merchantId: string): void {
  const normalized = merchantId.trim();
  if (!normalized) return;
  const client = getRedis() as unknown as TariffRedisClient | null;
  if (!client || typeof client.incr !== 'function') return;
  const genKey = `${MERCHANT_GEN_KEY_PREFIX}:${normalized}`;
  void withBoundedRedisTimeout(
    client.incr(genKey).then(async () => {
      if (typeof client.expire === 'function') {
        await client.expire(genKey, MERCHANT_GEN_TTL_SECONDS);
      }
    })
  ).catch(() => undefined);
}

export const giglSharedTariffCache = {
  SHARED_TARIFF_TTL_SECONDS,
  evictMerchant,
  isAvailable: (): boolean => getCapableRedis() !== null,
  read,
  write,
};
