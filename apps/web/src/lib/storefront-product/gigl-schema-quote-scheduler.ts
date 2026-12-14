export const MAX_CONCURRENT_SCHEMA_GIGL_QUOTES = 16;

export class GiglBenchmarkTimeoutAbortError extends Error {
  constructor() {
    super('GIGL schema shipping quote timeout');
    this.name = 'GiglBenchmarkTimeoutAbortError';
  }
}

export function isGiglTimeoutOrAbortError(error: unknown): boolean {
  return (
    error instanceof GiglBenchmarkTimeoutAbortError ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

export function buildGiglBenchmarkKey(input: {
  originAddress: string;
  originCity: string;
  originState: string;
  weightKg: number;
  itemValueNgn: number;
}): string {
  return [
    input.originAddress.trim().toLowerCase(),
    input.originCity.trim().toLowerCase(),
    input.originState.trim().toLowerCase(),
    input.weightKg,
    input.itemValueNgn,
  ].join('|');
}

const waitersByBenchmarkKey = new Map<string, Set<AbortSignal>>();
const controllersByBenchmarkKey = new Map<string, Set<AbortController>>();

function abortControllersIfAllWaitersAborted(key: string): void {
  const waiters = waitersByBenchmarkKey.get(key);
  if (!waiters || waiters.size === 0) return;
  for (const signal of waiters) {
    if (!signal.aborted) return;
  }
  const controllers = controllersByBenchmarkKey.get(key);
  if (!controllers) return;
  const err = new GiglBenchmarkTimeoutAbortError();
  for (const controller of controllers) {
    controller.abort(err);
  }
}

export function registerGiglBenchmarkWaiter(
  key: string,
  signal?: AbortSignal
): () => void {
  if (!signal) return () => undefined;
  const waiters = waitersByBenchmarkKey.get(key) ?? new Set<AbortSignal>();
  waiters.add(signal);
  waitersByBenchmarkKey.set(key, waiters);
  const onAbort = () => abortControllersIfAllWaitersAborted(key);
  if (signal.aborted) {
    onAbort();
  } else {
    signal.addEventListener('abort', onAbort, { once: true });
  }
  return () => {
    signal.removeEventListener('abort', onAbort);
    const current = waitersByBenchmarkKey.get(key);
    if (!current) return;
    current.delete(signal);
    if (current.size === 0) waitersByBenchmarkKey.delete(key);
  };
}

export function attachGiglBenchmarkController(
  key: string,
  controller: AbortController
): () => void {
  const set = controllersByBenchmarkKey.get(key) ?? new Set<AbortController>();
  set.add(controller);
  controllersByBenchmarkKey.set(key, set);
  abortControllersIfAllWaitersAborted(key);
  return () => {
    const current = controllersByBenchmarkKey.get(key);
    if (!current) return;
    current.delete(controller);
    if (current.size === 0) controllersByBenchmarkKey.delete(key);
  };
}

let activeGlobalQuoteCalls = 0;
const pendingQuoteSlotWaiters: Array<{
  grant: () => boolean;
}> = [];

async function acquireGlobalSchemaQuoteSlot(
  signal?: AbortSignal
): Promise<void> {
  if (signal?.aborted) {
    throw new GiglBenchmarkTimeoutAbortError();
  }
  if (activeGlobalQuoteCalls < MAX_CONCURRENT_SCHEMA_GIGL_QUOTES) {
    activeGlobalQuoteCalls += 1;
    return;
  }
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      const idx = pendingQuoteSlotWaiters.indexOf(entry);
      if (idx !== -1) pendingQuoteSlotWaiters.splice(idx, 1);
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
    pendingQuoteSlotWaiters.push(entry);
  });
}

function releaseGlobalSchemaQuoteSlot(): void {
  while (pendingQuoteSlotWaiters.length > 0) {
    const next = pendingQuoteSlotWaiters.shift();
    if (next?.grant()) {
      return;
    }
  }
  activeGlobalQuoteCalls -= 1;
}

export async function withGlobalSchemaQuoteSlot<T>(
  task: () => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  await acquireGlobalSchemaQuoteSlot(signal);
  try {
    if (signal?.aborted) {
      throw new GiglBenchmarkTimeoutAbortError();
    }
    return await task();
  } finally {
    releaseGlobalSchemaQuoteSlot();
  }
}

export function withGiglWaveTimeout<T>(
  factory: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  parentSignal: AbortSignal
): Promise<T> {
  if (timeoutMs <= 0 || parentSignal.aborted) {
    return Promise.reject(new GiglBenchmarkTimeoutAbortError());
  }
  const controller = new AbortController();
  const signal = AbortSignal.any([parentSignal, controller.signal]);
  const promise = factory(signal);
  void promise.catch(() => undefined);
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  let onParentAbort: (() => void) | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    const abortAndReject = () => {
      const err = new GiglBenchmarkTimeoutAbortError();
      controller.abort(err);
      reject(err);
    };
    timeoutId = setTimeout(abortAndReject, timeoutMs);
    onParentAbort = abortAndReject;
    parentSignal.addEventListener('abort', onParentAbort, { once: true });
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
    if (onParentAbort) parentSignal.removeEventListener('abort', onParentAbort);
  });
}
