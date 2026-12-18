import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';

export interface OxygenCallBudget {
  deadlineMs?: number;
  signal?: AbortSignal;
}

export class OxygenBudgetTimeoutError extends Error {
  constructor() {
    super('Oxygen call budget exhausted');
  }
}

const DEFAULT_PROVIDER_REQUEST_TIMEOUT_MS = 30_000;
const budgetStorage = new AsyncLocalStorage<OxygenCallBudget>();

/** Runs an async Oxygen operation under a shared deadline/abort budget. */
export function runWithOxygenCallBudget<T>(
  budget: OxygenCallBudget,
  fn: () => Promise<T>
): Promise<T> {
  return budgetStorage.run(budget, fn);
}

/** Returns the active request-scoped Oxygen deadline/abort budget, if any. */
export function getOxygenCallBudget(): OxygenCallBudget | undefined {
  return budgetStorage.getStore();
}

export function isOxygenCallBudgetExhausted(
  budget: OxygenCallBudget | undefined,
  nowMs: number
): boolean {
  if (!budget) return false;
  if (budget.signal?.aborted) return true;
  return budget.deadlineMs !== undefined && budget.deadlineMs <= nowMs;
}

export function remainingOxygenCallBudgetMs(
  budget: OxygenCallBudget | undefined,
  nowMs: number
): number | undefined {
  if (budget?.deadlineMs === undefined) return undefined;
  return Math.max(0, budget.deadlineMs - nowMs);
}

/** Races an async operation against any active Oxygen deadline or abort signal. */
export async function awaitPromiseWithinOxygenBudget<T>(
  promise: Promise<T>,
  budget: OxygenCallBudget | undefined,
  nowMs = Date.now()
): Promise<T> {
  if (!budget || (budget.deadlineMs === undefined && !budget.signal)) {
    return promise;
  }
  // Attach before synchronous exhaustion checks so late rejections never go unhandled.
  void promise.catch(() => undefined);
  if (isOxygenCallBudgetExhausted(budget, nowMs)) {
    throw new OxygenBudgetTimeoutError();
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;

  const budgetPromise = new Promise<never>((_, reject) => {
    const remainingMs = remainingOxygenCallBudgetMs(budget, nowMs);
    if (remainingMs !== undefined) {
      if (remainingMs <= 0) {
        reject(new OxygenBudgetTimeoutError());
        return;
      }
      timer = setTimeout(() => {
        reject(new OxygenBudgetTimeoutError());
      }, remainingMs);
      timer.unref?.();
    }
    if (budget.signal) {
      onAbort = () => reject(new OxygenBudgetTimeoutError());
      budget.signal.addEventListener('abort', onAbort, { once: true });
    }
  });

  try {
    return await Promise.race([promise, budgetPromise]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (budget.signal && onAbort) {
      budget.signal.removeEventListener('abort', onAbort);
    }
  }
}

/** Races token acquisition against any active Oxygen deadline or abort signal. */
export function awaitOxygenTokenWithinBudget(
  tokenPromise: Promise<string>,
  budget: OxygenCallBudget | undefined,
  nowMs = Date.now()
): Promise<string> {
  return awaitPromiseWithinOxygenBudget(tokenPromise, budget, nowMs);
}

/** Builds a bounded fetch AbortSignal honoring both the 30s default and caller budget. */
export function createOxygenBudgetFetchSignal(
  budget: OxygenCallBudget | undefined,
  nowMs = Date.now(),
  operation?: string
): AbortSignal | null {
  const remainingMs = remainingOxygenCallBudgetMs(budget, nowMs);
  if (
    budget?.signal?.aborted ||
    (remainingMs !== undefined && remainingMs <= 0)
  ) {
    return null;
  }
  const limit =
    operation === 'eligibility' ? 40_000 : DEFAULT_PROVIDER_REQUEST_TIMEOUT_MS;
  const requestTimeoutMs =
    remainingMs === undefined
      ? limit
      : Math.max(1, Math.min(limit, remainingMs));
  const timeoutSignal = AbortSignal.timeout(requestTimeoutMs);
  return budget?.signal
    ? AbortSignal.any([timeoutSignal, budget.signal])
    : timeoutSignal;
}
