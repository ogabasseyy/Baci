import 'server-only';
import { NextResponse } from 'next/server';
import { pendingPetrockResponse } from '../petrock-submission-flow';
import type {
  DeliverPaidImeiLookupDeps,
  DeliverPaidImeiLookupInput,
  PreparedProvider,
} from './deliver-paid-imei-lookup.types';

/** A saved IMEI result names the device: never kept by a cache (Muse). */
function noStore<R extends Response>(response: R): R {
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

/**
 * An immediate Petrock failure of a wallet-paid check, answered as refunded
 * to the PiggyVest wallet: the app reads the marker to end its re-checks
 * (Codex P2). The saved outcome carries the same marker.
 */
async function asWalletRefund(response: Response) {
  const body: unknown = await response.json().catch(() => null);
  return new Response(
    JSON.stringify({
      ...(body && typeof body === 'object' && !Array.isArray(body) ? body : {}),
      refund: 'piggyvest_wallet',
      status: 'error',
    }),
    {
      headers: { 'Content-Type': 'application/json' },
      status: response.status,
    }
  );
}

/**
 * A Petrock check: the order is placed once (the submission is recorded under
 * this delivery's claim, so a reclaim that finds the lookup no longer pending
 * never places it again), and the claim stays while the order is in flight:
 * the drain never refunds it, and the poller saves the result or, on a
 * definite failure, opens the refund first. An immediate result is recorded
 * shown only once its delivery is recorded under this claim.
 * A failure answer whose refund could not be read back is answered as still
 * in flight, so the app re-checks and reads the saved outcome, refund marker
 * included, instead of a bare failure it cannot tell apart from an outage
 * (Muse).
 */
export async function deliverPaidPetrockLookup(
  input: DeliverPaidImeiLookupInput,
  deps: DeliverPaidImeiLookupDeps,
  claimToken: string,
  prepared: PreparedProvider
) {
  const response = await deps.submitPetrock({
    claimToken,
    lookup: input.lookup,
    normalizedImei: input.normalizedImei,
    prepared,
  });
  const now = await deps.readStatus(input.lookup.id).catch(() => null);
  if (now === 'completed') {
    // As the Sickw path: a lost claim is honoured before the result is
    // shown; the next re-check answers from the saved result (Muse).
    const recorded = await deps
      .finish(input.operationId, 'fulfilled', claimToken)
      .catch(() => 'conflict');
    if (recorded !== 'fulfilled' && recorded !== 'duplicate')
      return noStore(
        NextResponse.json({ status: 'delivering' }, { status: 202 })
      );
    return noStore(response);
  }
  if (now === 'refunded_error' || now === 'refunded_not_found')
    return noStore(await asWalletRefund(response));
  // A final answer (a result or a failure) that is not read back as saved is
  // never shown as final: the app re-checks and reads the saved outcome.
  if (!response.ok || response.status === 200)
    return noStore(pendingPetrockResponse(input.lookup.id));
  return noStore(response);
}
