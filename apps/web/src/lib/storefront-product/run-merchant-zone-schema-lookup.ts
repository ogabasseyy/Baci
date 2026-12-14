import { after } from 'next/server';

const ZONE_CALLER_WAIT_TIMEOUT_MS = 800;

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
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) {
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
      return await loader();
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
 * keeps deadlines strictly on the caller-facing render await (`150ms` / `800ms`)
 * while allowing the detached `after()` promise to run to completion so slow
 * cold zone loads (> 2.5s) still finish populating Next.js `'use cache'`.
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
