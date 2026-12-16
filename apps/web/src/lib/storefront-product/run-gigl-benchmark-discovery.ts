import { after } from 'next/server';
import { giglMerchantProbeBudget } from './gigl-merchant-probe-budget';
import { GiglBenchmarkTimeoutAbortError } from './gigl-schema-quote-scheduler';
import { giglSharedTariffCache } from './gigl-shared-tariff-cache';

const MAX_CONCURRENT_GIGL_BENCHMARK_DISCOVERIES = 2;
const MAX_QUEUED_GIGL_BENCHMARK_DISCOVERIES = 16;
const MAX_WARMED_BENCHMARK_ENTRIES = 256;
const WARMED_POSITIVE_TTL_MS = 60 * 60_000;
const WARMED_EMPTY_TTL_MS = 3 * 60_000;

let activeGiglBenchmarkDiscoveries = 0;
const pendingDiscoverySlotWaiters: (() => void)[] = [];
const inFlightDiscoveriesByKey = new Map<string, Promise<unknown>>();
const warmedBenchmarkCache = new Map<
  string,
  { expiresAt: number; value: unknown }
>();

let registeredDiscoveryAfterPromises = new WeakSet<Promise<unknown>>();

export function resetGiglBenchmarkDiscoveryCacheForTests(): void {
  warmedBenchmarkCache.clear();
  registeredDiscoveryAfterPromises = new WeakSet<Promise<unknown>>();
  giglMerchantProbeBudget.resetForTests();
}

export function evictMerchantGiglBenchmarkDiscoveryCache(
  merchantId: string
): void {
  const prefix = `${merchantId}|`;
  for (const key of warmedBenchmarkCache.keys()) {
    if (key.startsWith(prefix)) {
      warmedBenchmarkCache.delete(key);
    }
  }
  giglSharedTariffCache.evictMerchant(merchantId);
}

function readWarmedBenchmark<T>(key: string): { hit: true; value: T } | null {
  const entry = warmedBenchmarkCache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    warmedBenchmarkCache.delete(key);
    return null;
  }
  return { hit: true, value: entry.value as T };
}

function storeWarmedBenchmark<T>(key: string, value: T): void {
  const isEmptyArray = Array.isArray(value) && value.length === 0;
  const ttlMs = isEmptyArray ? WARMED_EMPTY_TTL_MS : WARMED_POSITIVE_TTL_MS;
  if (
    !warmedBenchmarkCache.has(key) &&
    warmedBenchmarkCache.size >= MAX_WARMED_BENCHMARK_ENTRIES
  ) {
    const oldestKey = warmedBenchmarkCache.keys().next().value;
    if (oldestKey !== undefined) {
      warmedBenchmarkCache.delete(oldestKey);
    }
  }
  warmedBenchmarkCache.set(key, {
    expiresAt: Date.now() + ttlMs,
    value,
  });
}

function registerActiveRequestAfterHook(promise: Promise<unknown>): void {
  if (registeredDiscoveryAfterPromises.has(promise)) {
    return;
  }
  registeredDiscoveryAfterPromises.add(promise);
  try {
    after(() => promise.catch(() => undefined));
  } catch {
    // Outside a Next.js request scope (e.g. unit tests); promise continues in-process.
  }
}

async function acquireDiscoverySlot(): Promise<void> {
  if (
    activeGiglBenchmarkDiscoveries < MAX_CONCURRENT_GIGL_BENCHMARK_DISCOVERIES
  ) {
    activeGiglBenchmarkDiscoveries += 1;
    return;
  }
  await new Promise<void>((resolve) => {
    pendingDiscoverySlotWaiters.push(resolve);
  });
}

function releaseDiscoverySlot(): void {
  const next = pendingDiscoverySlotWaiters.shift();
  if (next) {
    next();
    return;
  }
  activeGiglBenchmarkDiscoveries -= 1;
}

function awaitWithCallerDeadline<T>(
  sharedPromise: Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  if (!signal) return sharedPromise;
  if (signal.aborted) {
    return Promise.reject(new GiglBenchmarkTimeoutAbortError());
  }
  let onAbort: (() => void) | undefined;
  const abortPromise = new Promise<never>((_, reject) => {
    onAbort = () => {
      reject(new GiglBenchmarkTimeoutAbortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
  return Promise.race([sharedPromise, abortPromise]).finally(() => {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  });
}

export interface GiglBenchmarkDiscoveryOptions<T> {
  merchantId?: string;
  fallbackWhenBudgetExhausted?: T;
  registerAfter?: boolean;
}

/**
 * Deduplicates concurrent GIGL benchmark discoveries by `(origin, weight, price)`
 * key before yielding on slot or distributed Redis probe-budget checks,
 * registers the detached discovery promise synchronously with `after()` so
 * even queued cold discoveries finish warming the cache after a 150ms PDP
 * deadline fires, and enforces a per-merchant sliding-window probe cap.
 */
export async function runGiglBenchmarkDiscovery<T>(
  benchmarkKey: string,
  signal: AbortSignal | undefined,
  runner: () => Promise<T>,
  options?: GiglBenchmarkDiscoveryOptions<T>
): Promise<T> {
  if (signal?.aborted) {
    throw new GiglBenchmarkTimeoutAbortError();
  }

  const warmed = readWarmedBenchmark<T>(benchmarkKey);
  if (warmed) {
    return warmed.value;
  }

  const shouldRegisterAfter = options?.registerAfter !== false;
  const existing = inFlightDiscoveriesByKey.get(benchmarkKey) as
    | Promise<T>
    | undefined;
  if (existing) {
    if (shouldRegisterAfter) {
      registerActiveRequestAfterHook(existing);
    }
    return await awaitWithCallerDeadline(existing, signal);
  }

  if (
    activeGiglBenchmarkDiscoveries >=
      MAX_CONCURRENT_GIGL_BENCHMARK_DISCOVERIES &&
    pendingDiscoverySlotWaiters.length >= MAX_QUEUED_GIGL_BENCHMARK_DISCOVERIES
  ) {
    if (options && 'fallbackWhenBudgetExhausted' in options) {
      return options.fallbackWhenBudgetExhausted as T;
    }
    throw new GiglBenchmarkTimeoutAbortError();
  }

  const sharedPromise = (async () => {
    let slotAcquired = false;
    try {
      if (giglSharedTariffCache.isAvailable()) {
        const sharedHit = await giglSharedTariffCache.read<T>(
          benchmarkKey,
          options?.merchantId
        );
        if (sharedHit) {
          storeWarmedBenchmark(benchmarkKey, sharedHit.value);
          return sharedHit.value;
        }
      }

      await acquireDiscoverySlot();
      slotAcquired = true;

      const warmedAfterWait = readWarmedBenchmark<T>(benchmarkKey);
      if (warmedAfterWait) {
        return warmedAfterWait.value;
      }

      if (giglSharedTariffCache.isAvailable()) {
        const sharedAfterWait = await giglSharedTariffCache.read<T>(
          benchmarkKey,
          options?.merchantId
        );
        if (sharedAfterWait) {
          storeWarmedBenchmark(benchmarkKey, sharedAfterWait.value);
          return sharedAfterWait.value;
        }
      }

      try {
        const value = await runner();
        storeWarmedBenchmark(benchmarkKey, value);
        await giglSharedTariffCache.write(
          benchmarkKey,
          options?.merchantId,
          value
        );
        return value;
      } catch (error) {
        if (giglMerchantProbeBudget.isBudgetExhaustedError(error)) {
          if (options && 'fallbackWhenBudgetExhausted' in options) {
            const fallback = options.fallbackWhenBudgetExhausted as T;
            storeWarmedBenchmark(benchmarkKey, fallback);
            return fallback;
          }
          throw new GiglBenchmarkTimeoutAbortError();
        }
        throw error;
      }
    } finally {
      inFlightDiscoveriesByKey.delete(benchmarkKey);
      if (slotAcquired) {
        releaseDiscoverySlot();
      }
    }
  })();
  void sharedPromise.catch(() => undefined);
  inFlightDiscoveriesByKey.set(benchmarkKey, sharedPromise);
  if (shouldRegisterAfter) {
    registerActiveRequestAfterHook(sharedPromise);
  }

  return await awaitWithCallerDeadline(sharedPromise, signal);
}
