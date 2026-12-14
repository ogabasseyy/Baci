import { after } from 'next/server';

const ZONE_BACKGROUND_LOAD_TIMEOUT_MS = 800;

const inFlightZoneLookups = new Map<string, Promise<unknown>>();

function registerDetachedZoneWarming(promise: Promise<unknown>): void {
  try {
    after(() => promise.catch(() => undefined));
  } catch {
    // Outside a Next.js request scope (e.g. unit tests); promise continues in-process.
  }
}

function awaitWithCallerSignal<T>(
  sharedPromise: Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  if (!signal) return sharedPromise;
  if (signal.aborted) {
    return Promise.reject(
      new Error('Merchant schema shipping rates lookup aborted')
    );
  }
  let onAbort: (() => void) | undefined;
  const abortPromise = new Promise<never>((_, reject) => {
    onAbort = () =>
      reject(new Error('Merchant schema shipping rates lookup aborted'));
    signal.addEventListener('abort', onAbort, { once: true });
  });
  return Promise.race([sharedPromise, abortPromise]).finally(() => {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  });
}

function runBoundedZoneLoader<T>(loader: () => Promise<T>): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(
      () => reject(new Error('Merchant schema shipping rates lookup timeout')),
      ZONE_BACKGROUND_LOAD_TIMEOUT_MS
    );
  });
  return Promise.race([loader(), timeoutPromise]).finally(() => {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  });
}

/**
 * Deduplicates concurrent in-flight merchant-zone `'use cache'` loads and
 * registers the detached underlying promise directly with `after()` before
 * applying the caller's 150ms render deadline, so a timed-out cold PDP render
 * still finishes populating Next.js `'use cache'` in the background without
 * shadowing `revalidateMerchantShippingRates` tag invalidation.
 */
async function run<T>(
  zoneKey: string,
  signal: AbortSignal | undefined,
  loader: () => Promise<T>
): Promise<T> {
  if (signal?.aborted) {
    throw new Error('Merchant schema shipping rates lookup aborted');
  }

  const existing = inFlightZoneLookups.get(zoneKey) as Promise<T> | undefined;
  if (existing) {
    registerDetachedZoneWarming(existing);
    return await awaitWithCallerSignal(existing, signal);
  }

  const sharedPromise = (async () => {
    try {
      return await runBoundedZoneLoader(loader);
    } finally {
      inFlightZoneLookups.delete(zoneKey);
    }
  })();
  void sharedPromise.catch(() => undefined);
  inFlightZoneLookups.set(zoneKey, sharedPromise);
  registerDetachedZoneWarming(sharedPromise);

  return await awaitWithCallerSignal(sharedPromise, signal);
}

function resetForTests(): void {
  inFlightZoneLookups.clear();
}

export const merchantZoneSchemaWarming = {
  resetForTests,
  run,
};
