import { after } from 'next/server';
import { giglMerchantProbeBudget } from './gigl-merchant-probe-budget';
import { GiglBenchmarkTimeoutAbortError } from './gigl-schema-quote-scheduler';
import {
  giglSharedTariffCache,
  type SharedTariffLookupResult,
} from './gigl-shared-tariff-cache';

const MAX_CONCURRENT_GIGL_BENCHMARK_DISCOVERIES = 2;
const MAX_QUEUED_GIGL_BENCHMARK_DISCOVERIES = 16;
const MAX_WARMED_BENCHMARK_ENTRIES = 256;
const WARMED_POSITIVE_TTL_MS = 60 * 60_000;
const WARMED_EMPTY_TTL_MS = 3 * 60_000;
const WARMED_BUDGET_DEFERRED_TTL_MS = 10_000;

let activeGiglBenchmarkDiscoveries = 0;
const pendingDiscoverySlotWaiters: (() => void)[] = [];
const inFlightDiscoveriesByKey = new Map<string, Promise<unknown>>();
const localMerchantEvictionEpoch = new Map<string, number>();
const warmedBenchmarkCache = new Map<
  string,
  { expiresAt: number; value: unknown }
>();

let registeredDiscoveryAfterPromises = new WeakSet<Promise<unknown>>();

export function resetGiglBenchmarkDiscoveryCacheForTests(): void {
  warmedBenchmarkCache.clear();
  localMerchantEvictionEpoch.clear();
  registeredDiscoveryAfterPromises = new WeakSet<Promise<unknown>>();
  giglMerchantProbeBudget.resetForTests();
}

function resolveLocalMerchantScope(
  benchmarkKey: string,
  merchantId?: string
): string {
  return merchantId?.trim() || benchmarkKey.split('|')[0]?.trim() || '';
}

function readLocalEvictionEpoch(scope: string): number {
  return scope ? (localMerchantEvictionEpoch.get(scope) ?? 0) : 0;
}

async function readConsistentSharedTariff<T>(
  benchmarkKey: string,
  merchantScope: string,
  merchantId?: string
): Promise<SharedTariffLookupResult<T>> {
  const epochBeforeRead = readLocalEvictionEpoch(merchantScope);
  const result = await giglSharedTariffCache.read<T>(benchmarkKey, merchantId);
  if (readLocalEvictionEpoch(merchantScope) === epochBeforeRead) {
    return result;
  }
  const postEvictionEpoch = readLocalEvictionEpoch(merchantScope);
  const refreshed = await giglSharedTariffCache.read<T>(
    benchmarkKey,
    merchantId
  );
  return readLocalEvictionEpoch(merchantScope) === postEvictionEpoch
    ? refreshed
    : { hit: false, generation: null };
}

export function evictMerchantGiglBenchmarkDiscoveryCache(
  merchantId: string
): Promise<void> {
  const normalized = merchantId.trim();
  if (normalized) {
    localMerchantEvictionEpoch.set(
      normalized,
      (localMerchantEvictionEpoch.get(normalized) ?? 0) + 1
    );
  }
  const prefix = `${merchantId}|`;
  for (const key of warmedBenchmarkCache.keys()) {
    if (key.startsWith(prefix)) warmedBenchmarkCache.delete(key);
  }
  return giglSharedTariffCache.evictMerchant(merchantId);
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

function storeWarmedBenchmark<T>(
  key: string,
  value: T,
  overrideTtlMs?: number
): void {
  const isEmpty = Array.isArray(value) && value.length === 0;
  const ttlMs =
    overrideTtlMs ?? (isEmpty ? WARMED_EMPTY_TTL_MS : WARMED_POSITIVE_TTL_MS);
  if (
    !warmedBenchmarkCache.has(key) &&
    warmedBenchmarkCache.size >= MAX_WARMED_BENCHMARK_ENTRIES
  ) {
    const oldestKey = warmedBenchmarkCache.keys().next().value;
    if (oldestKey !== undefined) warmedBenchmarkCache.delete(oldestKey);
  }
  warmedBenchmarkCache.set(key, { expiresAt: Date.now() + ttlMs, value });
}

function registerActiveRequestAfterHook(promise: Promise<unknown>): void {
  if (registeredDiscoveryAfterPromises.has(promise)) return;
  registeredDiscoveryAfterPromises.add(promise);
  try {
    after(() => promise.catch(() => undefined));
  } catch {
    // Outside a Next.js request scope (e.g. unit tests); promise continues in-process.
  }
}

function isDiscoveryQueueFull(): boolean {
  return (
    activeGiglBenchmarkDiscoveries >=
      MAX_CONCURRENT_GIGL_BENCHMARK_DISCOVERIES &&
    pendingDiscoverySlotWaiters.length >= MAX_QUEUED_GIGL_BENCHMARK_DISCOVERIES
  );
}

async function tryAcquireDiscoverySlot(): Promise<boolean> {
  if (
    activeGiglBenchmarkDiscoveries < MAX_CONCURRENT_GIGL_BENCHMARK_DISCOVERIES
  ) {
    activeGiglBenchmarkDiscoveries += 1;
    return true;
  }
  if (isDiscoveryQueueFull()) {
    return false;
  }
  await new Promise<void>((resolve) => {
    pendingDiscoverySlotWaiters.push(resolve);
  });
  return true;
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

  if (!giglSharedTariffCache.isAvailable() && isDiscoveryQueueFull()) {
    if (options && 'fallbackWhenBudgetExhausted' in options) {
      return options.fallbackWhenBudgetExhausted as T;
    }
    throw new GiglBenchmarkTimeoutAbortError();
  }

  const merchantScope = resolveLocalMerchantScope(
    benchmarkKey,
    options?.merchantId
  );

  const sharedPromise = (async () => {
    let slotAcquired = false;
    try {
      let capturedRedisGen: number | null = null;
      if (giglSharedTariffCache.isAvailable()) {
        const sharedLookup = await readConsistentSharedTariff<T>(
          benchmarkKey,
          merchantScope,
          options?.merchantId
        );
        if (sharedLookup.hit) {
          storeWarmedBenchmark(benchmarkKey, sharedLookup.value);
          return sharedLookup.value;
        }
        capturedRedisGen = sharedLookup.generation;
      }

      if (!(await tryAcquireDiscoverySlot())) {
        if (options && 'fallbackWhenBudgetExhausted' in options) {
          return options.fallbackWhenBudgetExhausted as T;
        }
        throw new GiglBenchmarkTimeoutAbortError();
      }
      slotAcquired = true;

      const warmedAfterWait = readWarmedBenchmark<T>(benchmarkKey);
      if (warmedAfterWait) {
        return warmedAfterWait.value;
      }

      if (giglSharedTariffCache.isAvailable()) {
        const sharedAfterWait = await readConsistentSharedTariff<T>(
          benchmarkKey,
          merchantScope,
          options?.merchantId
        );
        if (sharedAfterWait.hit) {
          storeWarmedBenchmark(benchmarkKey, sharedAfterWait.value);
          return sharedAfterWait.value;
        }
        capturedRedisGen = sharedAfterWait.generation;
      }

      const localEpochBeforeRun = readLocalEvictionEpoch(merchantScope);

      try {
        const value = await runner();
        if (readLocalEvictionEpoch(merchantScope) === localEpochBeforeRun) {
          storeWarmedBenchmark(benchmarkKey, value);
          await giglSharedTariffCache.write(
            benchmarkKey,
            options?.merchantId,
            value,
            capturedRedisGen
          );
        }
        return value;
      } catch (error) {
        if (giglMerchantProbeBudget.isBudgetExhaustedError(error)) {
          if (options && 'fallbackWhenBudgetExhausted' in options) {
            const fallback = options.fallbackWhenBudgetExhausted as T;
            if (readLocalEvictionEpoch(merchantScope) === localEpochBeforeRun) {
              storeWarmedBenchmark(
                benchmarkKey,
                fallback,
                WARMED_BUDGET_DEFERRED_TTL_MS
              );
            }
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
