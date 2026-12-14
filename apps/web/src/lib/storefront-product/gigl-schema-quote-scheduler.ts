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

let activeGlobalQuoteCalls = 0;
const pendingQuoteSlotResolvers: Array<() => void> = [];

export async function withGlobalSchemaQuoteSlot<T>(
  task: () => Promise<T>
): Promise<T> {
  if (activeGlobalQuoteCalls >= MAX_CONCURRENT_SCHEMA_GIGL_QUOTES) {
    await new Promise<void>((resolve) => {
      pendingQuoteSlotResolvers.push(resolve);
    });
  }
  activeGlobalQuoteCalls += 1;
  try {
    return await task();
  } finally {
    activeGlobalQuoteCalls -= 1;
    pendingQuoteSlotResolvers.shift()?.();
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
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      const err = new GiglBenchmarkTimeoutAbortError();
      controller.abort(err);
      reject(err);
    }, timeoutMs);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  });
}
