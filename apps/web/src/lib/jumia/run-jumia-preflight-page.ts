import 'server-only';

import { advanceSellerSkuLookup } from './advance-seller-sku-lookup';
import type { reserveJumiaRequestSlot } from './jumia-quota-client';

type LookupDefer = Extract<
  Parameters<typeof advanceSellerSkuLookup>[0],
  { kind: 'defer' }
>;
type TrustedClaim = Readonly<Pick<LookupDefer, 'scope' | 'checkpoint'>>;
type PageBudget = Readonly<{ deadline: number; signal: AbortSignal }>;
type PageQuery = Readonly<{
  shopId: string;
  sellerSku: string;
  cursor: string | null;
}>;
type Dependencies = Readonly<{
  reserve: (budget: PageBudget) => ReturnType<typeof reserveJumiaRequestSlot>;
  /** One exact GET. Admit only after preparation, immediately before send. */
  getPage: (
    query: PageQuery,
    budget: PageBudget,
    admit: () => boolean
  ) => Promise<
    { kind: 'success'; body: unknown } | { kind: 'temporary-failure' }
  >;
}>;
type PageTransition =
  | { kind: 'continue'; nextCursor: string }
  | { kind: 'defer' | 'collision' | 'absent' | 'blocked' };

// Node clamps delays beyond this limit to 1ms; reject them rather than
// treating an unrepresentable deadline as valid.
const MAX_TIMER_MS = 2_147_483_647;

/**
 * Runs exactly one preflight page for worker-owned, already-claimed work.
 * The coordinator must bind the injected transport to the authorized claim
 * and apply every result through the original claim's DB finish fence.
 */
export async function runJumiaPreflightPage(
  claim: TrustedClaim,
  callerBudget: PageBudget,
  { reserve, getPage }: Dependencies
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
  const query = Object.freeze({ shopId, sellerSku, cursor });

  const timeout = new AbortController();
  const signal = AbortSignal.any([callerSignal, timeout.signal]);
  const budget = Object.freeze({ deadline, signal });
  const remaining = () => {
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
    const permit = await Promise.race([reserve(budget), aborted]);
    if (!remaining() || typeof permit?.consume !== 'function') {
      return { kind: 'defer' };
    }
    let admitted = false;
    const admit = () => {
      if (admissionClosed) return false;
      admissionClosed = true;
      admitted =
        Boolean(remaining()) &&
        permit.consume() === true &&
        Boolean(remaining());
      return admitted;
    };
    const reply = await Promise.race([getPage(query, budget, admit), aborted]);
    if (!remaining() || !admitted || reply?.kind !== 'success') {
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
  }
}
