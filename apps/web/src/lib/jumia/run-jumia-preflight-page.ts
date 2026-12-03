import 'server-only';

import { advanceSellerSkuLookup } from './advance-seller-sku-lookup';
import type { JumiaEnvironment } from './helpers';
import {
  type JumiaPreflightAdmissionBudget,
  narrowJumiaPreflightAdmissionBudget,
} from './jumia-preflight-admission-budget';
import type { createJumiaPreflightLookupTransport } from './jumia-preflight-lookup-transport';
import type { reserveJumiaRequestSlot } from './jumia-quota-client';

type LookupDefer = Extract<
  Parameters<typeof advanceSellerSkuLookup>[0],
  { kind: 'defer' }
>;
type Connection = Readonly<{
  merchantId: string;
  integrationId: string;
  authorizationId: string;
  environment: JumiaEnvironment;
  businessClientCode: string;
}>;
type TrustedClaim = Connection &
  Readonly<Pick<LookupDefer, 'scope' | 'checkpoint'>>;
type PageBudget = Readonly<{ deadline: number; signal: AbortSignal }>;
type PageRequest = Connection &
  Readonly<{
    shopId: string;
    sellerSku: string;
    cursor: string | null;
  }>;
type PreparedPage = Readonly<{
  kind: 'prepared';
  request: PageRequest;
  getAdmissionBudget?: JumiaPreflightAdmissionBudget;
  /** Admit synchronously and dispatch the prepared GET immediately on approval. */
  send: (
    admit: () => boolean
  ) => ReturnType<ReturnType<typeof createJumiaPreflightLookupTransport>>;
}>;
type Dependencies = Readonly<{
  reserve: (budget: PageBudget) => ReturnType<typeof reserveJumiaRequestSlot>;
  /** Resolve and verify the exact connection, then build one GET without sending. */
  preparePage: (
    request: PageRequest,
    budget: PageBudget
  ) => Promise<PreparedPage | { kind: 'not-prepared' }>;
  /** Coordinator's synchronous lease fence, in addition to the page deadline. */
  isCurrent?: () => boolean;
}>;
type PageTransition =
  | { kind: 'continue'; nextCursor: string }
  | { kind: 'retry'; delaySeconds: number }
  | { kind: 'defer' | 'collision' | 'absent' | 'blocked' };

// Node clamps delays beyond this limit to 1ms; reject them rather than
// treating an unrepresentable deadline as valid.
const MAX_TIMER_MS = 2_147_483_647;

function matchesRequest(expected: PageRequest, actual: PageRequest): boolean {
  return (
    actual?.merchantId === expected.merchantId &&
    actual.integrationId === expected.integrationId &&
    actual.authorizationId === expected.authorizationId &&
    actual.environment === expected.environment &&
    actual.businessClientCode === expected.businessClientCode &&
    actual.shopId === expected.shopId &&
    actual.sellerSku === expected.sellerSku &&
    actual.cursor === expected.cursor
  );
}

/**
 * Runs exactly one preflight page for worker-owned, already-claimed work.
 * The preparer must attest to the connection it actually resolved, including
 * checking the protected epoch. The coordinator applies every result through
 * the original claim's DB finish fence.
 */
export async function runJumiaPreflightPage(
  claim: TrustedClaim,
  callerBudget: PageBudget,
  { reserve, preparePage, isCurrent }: Dependencies
): Promise<PageTransition> {
  const { deadline, signal: callerSignal } = callerBudget ?? {};
  let lastNow = performance.now();
  if (
    !Number.isFinite(deadline) ||
    !Number.isFinite(lastNow) ||
    lastNow < 0 ||
    deadline - lastNow > MAX_TIMER_MS ||
    !(callerSignal instanceof AbortSignal) ||
    callerSignal.aborted ||
    deadline <= lastNow
  ) {
    return { kind: 'defer' };
  }

  if (
    !claim ||
    advanceSellerSkuLookup({
      kind: 'defer',
      scope: claim.scope,
      checkpoint: claim.checkpoint,
    }).status !== 'pending'
  ) {
    return { kind: 'blocked' };
  }

  const { bindingId, shopId, sellerSku } = claim.scope;
  const scope = { bindingId, shopId, sellerSku };
  const {
    pageCap,
    successfulPages,
    expectedCursor: cursor,
    tokenHistory,
  } = claim.checkpoint;
  const checkpoint = {
    scope,
    pageCap,
    successfulPages,
    expectedCursor: cursor,
    tokenHistory: [...tokenHistory],
  };
  const request = Object.freeze({
    merchantId: claim.merchantId,
    integrationId: claim.integrationId,
    authorizationId: claim.authorizationId,
    environment: claim.environment,
    businessClientCode: claim.businessClientCode,
    shopId,
    sellerSku,
    cursor,
  });

  const timeout = new AbortController();
  const signal = AbortSignal.any([callerSignal, timeout.signal]);
  const budget = Object.freeze({ deadline, signal });
  const remaining = () => {
    if (isCurrent?.() === false) return 0;
    const now = performance.now();
    if (
      signal.aborted ||
      !Number.isFinite(now) ||
      now < lastNow ||
      now >= deadline
    ) {
      return 0;
    }
    lastNow = now;
    return deadline - now;
  };
  const delay = remaining();
  if (!delay) return { kind: 'defer' };

  let onAbort: () => void = () => undefined;
  const aborted = new Promise<null>((resolve) => {
    onAbort = () => resolve(null);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  const timer = setTimeout(() => timeout.abort(), Math.ceil(delay));
  let admissionClosed = false;
  try {
    const prepared = await Promise.race([
      preparePage(request, budget),
      aborted,
    ]);
    if (prepared?.kind !== 'prepared') return { kind: 'defer' };
    const dispatch = prepared.send;
    if (
      typeof dispatch !== 'function' ||
      !matchesRequest(request, prepared.request) ||
      !remaining()
    ) {
      return { kind: 'defer' };
    }
    const open = prepared.getAdmissionBudget;
    const admission = narrowJumiaPreflightAdmissionBudget(
      { ...budget, isCurrent: () => !!remaining() },
      open
    );
    if (!admission) return { kind: 'defer' };
    const permit = await Promise.race([
      reserve(open ? admission : budget),
      aborted,
    ]);
    if (
      typeof permit?.consume !== 'function' ||
      prepared.send !== dispatch ||
      prepared.getAdmissionBudget !== open ||
      !matchesRequest(request, prepared.request) ||
      !admission.isCurrent()
    ) {
      return { kind: 'defer' };
    }
    let admitted = false;
    const admit = () => {
      if (admissionClosed) return false;
      admissionClosed = true;
      admitted =
        matchesRequest(request, prepared.request) &&
        admission.isCurrent() &&
        permit.consume() === true &&
        admission.isCurrent();
      return admitted;
    };
    const pending = dispatch(admit);
    // Once dispatch yields, it is too late to request admission.
    admissionClosed = true;
    const reply = await Promise.race([pending, aborted]);
    if (!admission.isCurrent() || !admitted || !reply) {
      return { kind: 'defer' };
    }
    if (reply.kind !== 'success') {
      if (
        reply.kind === 'temporary-failure' &&
        reply.phase === 'attempted' &&
        (reply.reason === 'transport' || reply.reason === 'retryable-upstream')
      ) {
        return { kind: 'retry', delaySeconds: reply.retryDelaySeconds };
      }
      return { kind: 'defer' };
    }

    const result = advanceSellerSkuLookup({
      kind: 'page',
      scope,
      checkpoint,
      request: { scope, cursor },
      body: reply.body,
    });
    if (!remaining()) return { kind: 'defer' };
    switch (result.status) {
      case 'pending':
        // A pending page transition is only possible with a validated token.
        return result.checkpoint.expectedCursor === null
          ? { kind: 'blocked' }
          : { kind: 'continue', nextCursor: result.checkpoint.expectedCursor };
      case 'absent':
      case 'collision':
        return { kind: result.status };
      case 'inconclusive':
        return { kind: 'blocked' };
    }
  } catch {
    return { kind: 'defer' };
  } finally {
    admissionClosed = true;
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
    timeout.abort();
  }
}
