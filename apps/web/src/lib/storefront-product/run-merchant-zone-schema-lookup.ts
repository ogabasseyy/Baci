import { after } from 'next/server';

const ZONE_CALLER_WAIT_TIMEOUT_MS = 800;
const ZONE_DETACHED_WARMING_TIMEOUT_MS = 2_500;

class MerchantSchemaCallerBudgetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MerchantSchemaCallerBudgetError';
  }
}

const inFlightZoneLookups = new Map<string, Promise<unknown>>();
let registeredWarmingPromises = new WeakSet<Promise<unknown>>();

function registerDetachedZoneWarming(promise: Promise<unknown>): void {
  if (registeredWarmingPromises.has(promise)) {
    return;
  }
  registeredWarmingPromises.add(promise);
  try {
    after(() => promise.catch(() => undefined));
  } catch {
    // Outside a Next.js request scope (e.g. unit tests); promise continues in-process.
  }
}

function awaitCallerBudget<T>(
  detachedPromise: Promise<T>,
  signal?: AbortSignal,
  onBudgetExceeded?: () => void
): Promise<T> {
  if (signal?.aborted) {
    onBudgetExceeded?.();
    return Promise.reject(
      new MerchantSchemaCallerBudgetError(
        'Merchant schema shipping rates lookup aborted'
      )
    );
  }
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const budgetPromises: Promise<T>[] = [
    detachedPromise,
    new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        onBudgetExceeded?.();
        reject(
          new MerchantSchemaCallerBudgetError(
            'Merchant schema shipping rates lookup timeout'
          )
        );
      }, ZONE_CALLER_WAIT_TIMEOUT_MS);
    }),
  ];
  if (signal) {
    budgetPromises.push(
      new Promise<never>((_, reject) => {
        onAbort = () => {
          onBudgetExceeded?.();
          reject(
            new MerchantSchemaCallerBudgetError(
              'Merchant schema shipping rates lookup aborted'
            )
          );
        };
        signal.addEventListener('abort', onAbort, { once: true });
      })
    );
  }
  return Promise.race(budgetPromises).finally(() => {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
    if (signal && onAbort) signal.removeEventListener('abort', onAbort);
  });
}

function runDetachedZoneLoader<T>(loader: () => Promise<T>): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const safetyTimeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(
      () =>
        reject(
          new Error('Merchant schema shipping rates detached warming timeout')
        ),
      ZONE_DETACHED_WARMING_TIMEOUT_MS
    );
  });
  return Promise.race([
    Promise.resolve().then(loader),
    safetyTimeoutPromise,
  ]).finally(() => {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  });
}

function startDetached<T>(
  zoneKey: string,
  loader: () => Promise<T>,
  options?: { registerAfter?: boolean }
): Promise<T> {
  const existing = inFlightZoneLookups.get(zoneKey) as Promise<T> | undefined;
  if (existing) {
    if (options?.registerAfter) {
      registerDetachedZoneWarming(existing);
    }
    return existing;
  }

  const detachedPromise = (async () => {
    try {
      return await runDetachedZoneLoader(loader);
    } finally {
      inFlightZoneLookups.delete(zoneKey);
    }
  })();
  void detachedPromise.catch(() => undefined);
  inFlightZoneLookups.set(zoneKey, detachedPromise);
  if (options?.registerAfter) {
    registerDetachedZoneWarming(detachedPromise);
  }
  return detachedPromise;
}

/**
 * Deduplicates concurrent in-flight merchant-zone `'use cache'` loads and
 * registers the detached underlying promise (bounded by a 2.5s safety ceiling)
 * with `after()` before applying the caller's 150ms/800ms render budget, so
 * cold zone loads slower than 800ms still finish populating Next.js `'use cache'`
 * in the background without shadowing tag invalidation.
 */
async function run<T>(
  zoneKey: string,
  signal: AbortSignal | undefined,
  loader: () => Promise<T>
): Promise<T> {
  if (signal?.aborted) {
    throw new MerchantSchemaCallerBudgetError(
      'Merchant schema shipping rates lookup aborted'
    );
  }
  const detachedPromise = startDetached(zoneKey, loader, {
    registerAfter: true,
  });
  return await awaitCallerBudget(detachedPromise, signal);
}

function isCallerBudgetError(error: unknown): boolean {
  return error instanceof MerchantSchemaCallerBudgetError;
}

function resetForTests(): void {
  inFlightZoneLookups.clear();
  registeredWarmingPromises = new WeakSet<Promise<unknown>>();
}

export const merchantZoneSchemaWarming = {
  awaitCallerBudget,
  isCallerBudgetError,
  registerDetachedZoneWarming,
  resetForTests,
  run,
  startDetached,
};
