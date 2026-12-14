import { after } from 'next/server';

const ZONE_CALLER_WAIT_TIMEOUT_MS = 800;
const ZONE_DETACHED_WARMING_TIMEOUT_MS = 5_000;

const inFlightZoneLookups = new Map<string, Promise<unknown>>();

function registerDetachedZoneWarming(promise: Promise<unknown>): void {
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
      new Error('Merchant schema shipping rates lookup aborted')
    );
  }
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const budgetPromises: Promise<T>[] = [
    detachedPromise,
    new Promise<never>((_, reject) => {
      timeoutId = setTimeout(
        () =>
          reject(new Error('Merchant schema shipping rates lookup timeout')),
        ZONE_CALLER_WAIT_TIMEOUT_MS
      );
    }),
  ];
  if (signal) {
    budgetPromises.push(
      new Promise<never>((_, reject) => {
        onAbort = () =>
          reject(new Error('Merchant schema shipping rates lookup aborted'));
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
  loader: () => Promise<T>
): Promise<T> {
  const existing = inFlightZoneLookups.get(zoneKey) as Promise<T> | undefined;
  if (existing) {
    registerDetachedZoneWarming(existing);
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
  registerDetachedZoneWarming(detachedPromise);
  return detachedPromise;
}

/**
 * Deduplicates concurrent in-flight merchant-zone `'use cache'` loads and
 * registers the detached underlying promise (bounded only by a 5s safety ceiling)
 * directly with `after()` before applying the caller's 150ms/800ms render
 * budget, so cold zone loads slower than 800ms still finish populating Next.js
 * `'use cache'` in the background without shadowing tag invalidation.
 */
async function run<T>(
  zoneKey: string,
  signal: AbortSignal | undefined,
  loader: () => Promise<T>
): Promise<T> {
  if (signal?.aborted) {
    throw new Error('Merchant schema shipping rates lookup aborted');
  }
  const detachedPromise = startDetached(zoneKey, loader);
  return await awaitCallerBudget(detachedPromise, signal);
}

function resetForTests(): void {
  inFlightZoneLookups.clear();
}

export const merchantZoneSchemaWarming = {
  awaitCallerBudget,
  registerDetachedZoneWarming,
  resetForTests,
  run,
  startDetached,
};
