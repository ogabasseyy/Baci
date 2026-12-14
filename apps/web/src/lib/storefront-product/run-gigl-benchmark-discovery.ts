import {
  GiglBenchmarkTimeoutAbortError,
  registerGiglBenchmarkWaiter,
} from './gigl-schema-quote-scheduler';

const MAX_CONCURRENT_GIGL_BENCHMARK_DISCOVERIES = 2;

let activeGiglBenchmarkDiscoveries = 0;
const pendingDiscoverySlotWaiters: Array<{
  grant: () => boolean;
}> = [];
const inFlightDiscoveriesByKey = new Map<string, Promise<unknown>>();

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

function awaitWithSignal<T>(
  promise: Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(new GiglBenchmarkTimeoutAbortError());
  }
  let onAbort: (() => void) | undefined;
  const abortPromise = new Promise<never>((_, reject) => {
    onAbort = () => reject(new GiglBenchmarkTimeoutAbortError());
    signal.addEventListener('abort', onAbort, { once: true });
  });
  return Promise.race([promise, abortPromise]).finally(() => {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  });
}

/**
 * Joins an already-running GIGL benchmark discovery for identical
 * `(origin, weight, price)` keys or queues FIFO up to
 * `MAX_CONCURRENT_GIGL_BENCHMARK_DISCOVERIES` (`2`) for distinct keys instead
 * of dropping concurrent deferred PDP renders to `undefined`.
 */
export async function runGiglBenchmarkDiscovery<T>(
  benchmarkKey: string,
  signal: AbortSignal | undefined,
  runner: () => Promise<T>
): Promise<T> {
  if (signal?.aborted) {
    throw new GiglBenchmarkTimeoutAbortError();
  }

  const unregisterWaiter = registerGiglBenchmarkWaiter(benchmarkKey, signal);
  try {
    const existing = inFlightDiscoveriesByKey.get(benchmarkKey) as
      | Promise<T>
      | undefined;
    if (existing) {
      return await awaitWithSignal(existing, signal);
    }

    await acquireDiscoverySlot(signal);
    const joinedAfterWait = inFlightDiscoveriesByKey.get(benchmarkKey) as
      | Promise<T>
      | undefined;
    if (joinedAfterWait) {
      releaseDiscoverySlot();
      return await awaitWithSignal(joinedAfterWait, signal);
    }

    if (signal?.aborted) {
      releaseDiscoverySlot();
      throw new GiglBenchmarkTimeoutAbortError();
    }

    const sharedPromise = (async () => {
      try {
        return await runner();
      } finally {
        inFlightDiscoveriesByKey.delete(benchmarkKey);
        releaseDiscoverySlot();
      }
    })();
    void sharedPromise.catch(() => undefined);
    inFlightDiscoveriesByKey.set(benchmarkKey, sharedPromise);

    return await awaitWithSignal(sharedPromise, signal);
  } finally {
    unregisterWaiter();
  }
}
