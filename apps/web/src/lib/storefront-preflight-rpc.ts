import type { SupabaseClient } from '@supabase/supabase-js';
import { storefrontPreflightRpcMemo } from '@/lib/storefront-preflight-rpc-memo';
import { getStorefrontPreflightMemoWriteDecision } from '@/lib/storefront-preflight-rpc-memo-policy';
import { createPublicClient } from '@/lib/supabase/public';
import { createAbortSignalTimeout } from './abort-signal-timeout';
import type { StorefrontInternalPreflightSurface } from './storefront-internal-preflight';
import { storefrontInternalPreflight } from './storefront-internal-preflight';
import {
  createStorefrontPreflightCircuitBreaker,
  type StorefrontPreflightCircuitBreakerAttempt,
} from './storefront-preflight-circuit-breaker';
import {
  createStorefrontPreflightRpcAttemptRecorder,
  type StorefrontPreflightRpcAttempt,
} from './storefront-preflight-rpc-attempt';
import { classifyRpcErrorReason } from './storefront-preflight-rpc-error';
import { boundedStorefrontPreflightRpcErrorDetail } from './storefront-preflight-rpc-error-detail';
import {
  snapshotStorefrontPreflightRpcArgs,
  storefrontPreflightRpcFlightKey,
  storefrontPreflightRpcFlights,
} from './storefront-preflight-rpc-flight';
import { classifyStorefrontPreflightRpcOutcome } from './storefront-preflight-rpc-outcome';
import { getStorefrontPreflightRpcThrownErrorDetail } from './storefront-preflight-rpc-thrown-detail';

/** Direct anon PostgREST transport for middleware storefront preflights.
 * A short verdict memo and consecutive-failure breaker bound repeat traffic.
 * SECURITY DEFINER public verdict RPCs remain anon-callable; platform rate
 * limiting and DB statement timeout provide outer safeguards.
 */

export interface StorefrontPreflightRpcContext {
  surface: StorefrontInternalPreflightSurface;
  identifier: string;
  slug: string;
}

export interface StorefrontPreflightRpcSuccess {
  /** Verdict row; callers must still schema-validate before trusting fields. */
  data: unknown;
  /**
   * Attempt that produced this row, so caller-side schema validation can
   * correlate its parse fail-open. Null for memoized hits — no RPC ran.
   */
  attempt: StorefrontPreflightRpcAttempt | null;
}

export type StorefrontPreflightRpcResult = {
  data: unknown;
  error: { code?: string; message?: string } | null;
};

export type StorefrontPreflightRpcImpl = (
  fn: string,
  args: Record<string, string>,
  signal: AbortSignal
) => PromiseLike<StorefrontPreflightRpcResult>;

interface CallStorefrontPreflightRpcOptions {
  failOpenContext: StorefrontPreflightRpcContext;
  /** Tight budget — a slow verdict must not delay navigations. */
  timeoutMs?: number;
  /** Injectable for tests. */
  rpcImpl?: StorefrontPreflightRpcImpl;
  /**
   * Some established identity RPCs legitimately return no row for unknown
   * public identifiers. Treat that result as a designed fail-open instead of
   * reporting a parse incident.
   */
  emptyResult?: 'unknown';
  /** Skip reading the in-memory verdict memo (used before emitting a 308). */
  bypassMemo?: boolean;
}

// A 2s budget recovers transport-tail events; memo and breaker bound its cost.
const DEFAULT_TIMEOUT_MS = 2_000;
// One navigation's helpers call within ~100ms; this short memo absorbs repeats.
const breaker = createStorefrontPreflightCircuitBreaker();

let client: SupabaseClient | null = null;

function getClient(): SupabaseClient {
  client ??= createPublicClient({
    clientInfo: 'storefront-preflight',
    // Outer safety net only; the per-call abort signal below governs.
    timeoutMs: 10_000,
  });
  return client;
}

const defaultRpcImpl: StorefrontPreflightRpcImpl = (fn, args, signal) =>
  getClient().rpc(fn, args).abortSignal(signal);

function isAbortLikeError(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === 'AbortError' || error.name === 'TimeoutError')
  );
}

/**
 * Returns one verdict row with its producing attempt, or null after logging
 * a fail-open; never throws. `success` is transport-level: the caller still
 * schema-validates `data` and correlates a parse fail-open via `attempt`.
 */
export async function callStorefrontPreflightRpc(
  fn: string,
  args: Record<string, string>,
  options: CallStorefrontPreflightRpcOptions
): Promise<StorefrontPreflightRpcSuccess | null> {
  const failOpenContext = { ...options.failOpenContext };
  const emptyResult = options.emptyResult;
  const attemptOptions = { emptyResult, failOpenContext };
  const argsSnapshot = snapshotStorefrontPreflightRpcArgs(args);

  // Preview deployments must not borrow a production memo or hit its data.
  const vercelEnv = process.env.VERCEL_ENV?.trim();
  if (vercelEnv && vercelEnv !== 'production') {
    storefrontInternalPreflight.warnFailOpen({
      ...failOpenContext,
      reason: 'no-base-url',
    });
    return null;
  }

  const key = storefrontPreflightRpcMemo.key(fn, argsSnapshot, emptyResult);
  if (!options.bypassMemo) {
    const memoized = storefrontPreflightRpcMemo.read(key);
    if (
      storefrontPreflightRpcMemo.isTimeout(memoized) ||
      storefrontPreflightRpcMemo.isEmptyResult(memoized)
    ) {
      return null;
    }
    if (memoized !== undefined) {
      return { data: memoized, attempt: null };
    }
  }

  const rpcImpl = options.rpcImpl ?? defaultRpcImpl;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const flightKey = storefrontPreflightRpcFlightKey(
    key,
    timeoutMs,
    vercelEnv,
    rpcImpl
  );

  return await storefrontPreflightRpcFlights.run(flightKey, () =>
    runStorefrontPreflightRpcAttempt(
      fn,
      argsSnapshot,
      key,
      attemptOptions,
      rpcImpl,
      timeoutMs
    )
  );
}

async function runStorefrontPreflightRpcAttempt(
  fn: string,
  args: Record<string, string>,
  key: string,
  options: CallStorefrontPreflightRpcOptions,
  rpcImpl: StorefrontPreflightRpcImpl,
  timeoutMs: number
): Promise<StorefrontPreflightRpcSuccess | null> {
  const { failOpenContext } = options;
  const breakerAttempt = breaker.tryAcquire();
  if (!breakerAttempt) {
    // Console-only: the open transition itself was captured once below.
    storefrontInternalPreflight.warnSkip({
      ...failOpenContext,
      reason: 'circuit-open',
    });
    return null;
  }

  try {
    const recordAttempt = createStorefrontPreflightRpcAttemptRecorder({
      deadlineMs: timeoutMs,
      rpcName: fn,
      surface: failOpenContext.surface,
    });
    const timeout = createAbortSignalTimeout(timeoutMs);

    let result: StorefrontPreflightRpcResult;
    try {
      result = await rpcImpl(fn, args, timeout.signal);
    } catch (error) {
      const reason = isAbortLikeError(error) ? 'timeout' : 'fetch-error';
      return handleRpcFailure(
        key,
        failOpenContext,
        recordAttempt,
        breakerAttempt,
        reason,
        getStorefrontPreflightRpcThrownErrorDetail(error)
      );
    } finally {
      timeout.clear();
    }

    if (result.error) {
      const reason = classifyRpcErrorReason(result.error);
      return handleRpcFailure(
        key,
        failOpenContext,
        recordAttempt,
        breakerAttempt,
        reason,
        boundedStorefrontPreflightRpcErrorDetail(
          result.error.code ?? '',
          result.error.message ?? ''
        ),
        result.error.code
      );
    }

    breakerAttempt.recordSuccess();

    const row = Array.isArray(result.data) ? result.data[0] : result.data;
    if (row === null || row === undefined || typeof row !== 'object') {
      if (
        options.emptyResult === 'unknown' &&
        Array.isArray(result.data) &&
        result.data.length === 0
      ) {
        recordAttempt('empty-result');
        storefrontPreflightRpcMemo.write(
          key,
          storefrontPreflightRpcMemo.emptyResult
        );
        return null;
      }
      const attemptContext = recordAttempt('parse-error');
      storefrontInternalPreflight.warnRpcFailOpen(
        failOpenContext,
        attemptContext,
        'parse'
      );
      return null;
    }

    const memoDecision = getStorefrontPreflightMemoWriteDecision(fn, row);
    if (memoDecision.shouldMemoize) {
      storefrontPreflightRpcMemo.write(key, row, memoDecision.ttlMs);
    }
    const attempt = recordAttempt('success');
    return { data: row, attempt };
  } finally {
    breakerAttempt.release();
  }
}

function handleRpcFailure(
  key: string,
  failOpenContext: StorefrontPreflightRpcContext,
  recordAttempt: ReturnType<typeof createStorefrontPreflightRpcAttemptRecorder>,
  breakerAttempt: StorefrontPreflightCircuitBreakerAttempt,
  reason: 'timeout' | 'fetch-error' | 'has-error',
  detail?: string,
  databaseErrorCode?: string
): null {
  const attemptContext = recordAttempt(
    classifyStorefrontPreflightRpcOutcome(reason, databaseErrorCode)
  );
  if (reason === 'timeout') {
    storefrontPreflightRpcMemo.write(key, storefrontPreflightRpcMemo.timeout);
  }
  breakerAttempt.recordFailure();
  const openedCircuit = breaker.consumeOpenTransition();
  storefrontInternalPreflight.warnRpcFailOpen(
    failOpenContext,
    attemptContext,
    reason,
    detail,
    { captureException: !openedCircuit }
  );
  if (openedCircuit) {
    // Exactly one capture per open transition — carries the tripping attempt
    // so PostHog correlates it without emitting both reason + circuit-open.
    storefrontInternalPreflight.warnRpcFailOpen(
      failOpenContext,
      attemptContext,
      'circuit-open',
      detail
    );
  }
  return null;
}

/** Test hook: clears the verdict memo, breaker state, and client singleton. */
export function resetStorefrontPreflightRpcForTests(): void {
  storefrontPreflightRpcMemo.clear();
  storefrontPreflightRpcFlights.reset();
  breaker.reset();
  client = null;
}
