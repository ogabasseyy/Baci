import { after } from 'next/server';
import { giglMerchantProbeBudget } from './gigl-merchant-probe-budget';
import { GiglBenchmarkTimeoutAbortError } from './gigl-schema-quote-scheduler';

const MAX_CONCURRENT_GIGL_BENCHMARK_DISCOVERIES = 2;
const MAX_WARMED_BENCHMARK_ENTRIES = 256;
const WARMED_POSITIVE_TTL_MS = 5 * 60_000;
const WARMED_EMPTY_TTL_MS = 3 * 60_000;

let activeGiglBenchmarkDiscoveries = 0;
const pendingDiscoverySlotWaiters: Array<{
  grant: () => boolean;
}> = [];
const inFlightDiscoveriesByKey = new Map<string, Promise<unknown>>();
const warmedBenchmarkCache = new Map<
  string,
  { expiresAt: number; value: unknown }
>();

export function resetGiglBenchmarkDiscoveryCacheForTests(): void {
  warmedBenchmarkCache.clear();
  giglMerchantProbeBudget.resetForTests();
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
  try {
    after(() => promise.catch(() => undefined));
  } catch {
    // Outside a Next.js request scope (e.g. unit tests); promise continues in-process.
  }
}

async function acquireDiscoverySlot(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    throw new GiglBenchmarkTimeoutAbortError();
  }
  if (
    activeGiglBenchmarkDiscoveries < MAX_CONCURRENT_GIGL_BENCHMARK_DISCOVERIES
  ) {
    activeGiglBenchmarkDiscoveries += 1;
    return;
  }
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      const idx = pendingDiscoverySlotWaiters.indexOf(entry);
      if (idx !== -1) pendingDiscoverySlotWaiters.splice(idx, 1);
      reject(new GiglBenchmarkTimeoutAbortError());
    };
    const entry = {
      grant: (): boolean => {
        if (settled || signal?.aborted) {
          if (!settled) {
            settled = true;
            if (signal) signal.removeEventListener('abort', onAbort);
            reject(new GiglBenchmarkTimeoutAbortError());
          }
          return false;
        }
        settled = true;
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve();
        return true;
      },
    };
    if (signal?.aborted) {
      settled = true;
      reject(new GiglBenchmarkTimeoutAbortError());
      return;
    }
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    pendingDiscoverySlotWaiters.push(entry);
  });
}

function releaseDiscoverySlot(): void {
  while (pendingDiscoverySlotWaiters.length > 0) {
    const next = pendingDiscoverySlotWaiters.shift();
    if (next?.grant()) {
      return;
    }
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
}

/**
 * Deduplicates concurrent GIGL benchmark discoveries by `(origin, weight, price)`
 * key, enforces a per-merchant sliding-window probe cap so catalog crawls cannot
 * trigger unbounded 43x provider traffic, registers `after()` synchronously
 * within the active RSC request scope, and decouples caller render deadlines
 * from running cache-warming discoveries.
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

  const existing = inFlightDiscoveriesByKey.get(benchmarkKey) as
    | Promise<T>
    | undefined;
  if (existing) {
    registerActiveRequestAfterHook(existing);
    return await awaitWithCallerDeadline(existing, signal);
  }

  await acquireDiscoverySlot(signal);

  const warmedAfterWait = readWarmedBenchmark<T>(benchmarkKey);
  if (warmedAfterWait) {
    releaseDiscoverySlot();
    return warmedAfterWait.value;
  }

  const joinedAfterWait = inFlightDiscoveriesByKey.get(benchmarkKey) as
    | Promise<T>
    | undefined;
  if (joinedAfterWait) {
    releaseDiscoverySlot();
    registerActiveRequestAfterHook(joinedAfterWait);
    return await awaitWithCallerDeadline(joinedAfterWait, signal);
  }

  if (signal?.aborted) {
    releaseDiscoverySlot();
    throw new GiglBenchmarkTimeoutAbortError();
  }

  if (!(await giglMerchantProbeBudget.tryConsume(options?.merchantId))) {
    releaseDiscoverySlot();
    if (options && 'fallbackWhenBudgetExhausted' in options) {
      return options.fallbackWhenBudgetExhausted as T;
    }
    throw new GiglBenchmarkTimeoutAbortError();
  }

  const sharedPromise = (async () => {
    try {
      const value = await runner();
      storeWarmedBenchmark(benchmarkKey, value);
      return value;
    } finally {
      inFlightDiscoveriesByKey.delete(benchmarkKey);
      releaseDiscoverySlot();
    }
  })();
  void sharedPromise.catch(() => undefined);
  inFlightDiscoveriesByKey.set(benchmarkKey, sharedPromise);
  registerActiveRequestAfterHook(sharedPromise);

  return await awaitWithCallerDeadline(sharedPromise, signal);
}
