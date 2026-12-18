import { after } from 'next/server';
import { giglMerchantProbeBudget } from './gigl-merchant-probe-budget';
import { GiglBenchmarkTimeoutAbortError } from './gigl-schema-quote-scheduler';
import {
  giglSharedTariffCache,
  type SharedTariffLookupResult,
} from './gigl-shared-tariff-cache';
import {
  clearWarmedBenchmarkCache,
  evictWarmedMerchantBenchmarks,
  readLocalMerchantEvictionEpoch,
  readWarmedBenchmark,
  runWithBudgetDeferralTracking,
  storeWarmedBenchmark,
  WARMED_BUDGET_DEFERRED_TTL_MS,
} from './gigl-warmed-benchmark-cache';

const MAX_CONCURRENT_GIGL_BENCHMARK_DISCOVERIES = 2;
const MAX_QUEUED_GIGL_BENCHMARK_DISCOVERIES = 16;

let activeGiglBenchmarkDiscoveries = 0;
const pendingDiscoverySlotWaiters: (() => void)[] = [];
const inFlightDiscoveriesByKey = new Map<string, Promise<unknown>>();

let registeredDiscoveryAfterPromises = new WeakSet<Promise<unknown>>();

export function resetGiglBenchmarkDiscoveryCacheForTests(): void {
  clearWarmedBenchmarkCache();
  registeredDiscoveryAfterPromises = new WeakSet<Promise<unknown>>();
  giglMerchantProbeBudget.resetForTests();
}

function resolveLocalMerchantScope(
  benchmarkKey: string,
  merchantId?: string
): string {
  return merchantId?.trim() || benchmarkKey.split('|')[0]?.trim() || '';
}

async function readConsistentSharedTariff<T>(
  benchmarkKey: string,
  merchantScope: string,
  merchantId?: string
): Promise<SharedTariffLookupResult<T>> {
  const epochBeforeRead = readLocalMerchantEvictionEpoch(merchantScope);
  const result = await giglSharedTariffCache.read<T>(benchmarkKey, merchantId);
  if (readLocalMerchantEvictionEpoch(merchantScope) === epochBeforeRead) {
    return result;
  }
  const postEvictionEpoch = readLocalMerchantEvictionEpoch(merchantScope);
  const refreshed = await giglSharedTariffCache.read<T>(
    benchmarkKey,
    merchantId
  );
  return readLocalMerchantEvictionEpoch(merchantScope) === postEvictionEpoch
    ? refreshed
    : { hit: false, generation: null };
}

export function evictMerchantGiglBenchmarkDiscoveryCache(
  merchantId: string
): Promise<void> {
  evictWarmedMerchantBenchmarks(merchantId);
  return giglSharedTariffCache.evictMerchant(merchantId);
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

function resolveBudgetExhaustedFallback<T>(
  benchmarkKey: string,
  merchantScope: string,
  localEpochBeforeRun: number,
  options?: GiglBenchmarkDiscoveryOptions<T>
): T {
  if (!options || !('fallbackWhenBudgetExhausted' in options)) {
    throw new GiglBenchmarkTimeoutAbortError();
  }
  const fallback = options.fallbackWhenBudgetExhausted as T;
  if (readLocalMerchantEvictionEpoch(merchantScope) === localEpochBeforeRun) {
    storeWarmedBenchmark(benchmarkKey, fallback, WARMED_BUDGET_DEFERRED_TTL_MS);
  }
  return fallback;
}

function resolveImmediateQueueExhaustedFallback<T>(
  options?: GiglBenchmarkDiscoveryOptions<T>
): T {
  if (options && 'fallbackWhenBudgetExhausted' in options) {
    return options.fallbackWhenBudgetExhausted as T;
  }
  throw new GiglBenchmarkTimeoutAbortError();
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
    return resolveImmediateQueueExhaustedFallback(options);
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
        return resolveImmediateQueueExhaustedFallback(options);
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

      const localEpochBeforeRun = readLocalMerchantEvictionEpoch(merchantScope);

      try {
        const outcome = await runWithBudgetDeferralTracking(
          benchmarkKey,
          runner
        );
        if ('budgetDeferred' in outcome) {
          return resolveBudgetExhaustedFallback(
            benchmarkKey,
            merchantScope,
            localEpochBeforeRun,
            options
          );
        }
        const { value } = outcome;
        if (
          readLocalMerchantEvictionEpoch(merchantScope) === localEpochBeforeRun
        ) {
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
          return resolveBudgetExhaustedFallback(
            benchmarkKey,
            merchantScope,
            localEpochBeforeRun,
            options
          );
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
