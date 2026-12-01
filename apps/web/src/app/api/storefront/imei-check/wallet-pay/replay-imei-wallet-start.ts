import 'server-only';
import type { ImeiDeviceCategory, ImeiServiceTierKey } from '@baci/shared/imei';
import { NextResponse } from 'next/server';
import type { ImeiAccessClient } from '@/lib/imei-access';
import type {
  findWalletPaymentForPurchase,
  walletPaymentAttemptedForPurchase,
} from '@/lib/piggyvest/wallet-pay-service';
import {
  errorBody,
  findLookupByIdempotencyKey,
  mapExistingLookup,
} from '../route-helpers';

const NO_STORE = { 'Cache-Control': 'no-store' };

function refuse(code: string, error: string, status: number) {
  return NextResponse.json(errorBody({ code, error }), {
    status,
    headers: NO_STORE,
  });
}

type Purchase = Parameters<typeof findWalletPaymentForPurchase>[0];

/**
 * A wallet-pay start whose idempotency key already has a lookup. Answers
 * either a response, or the lookup (and its recorded price) to issue for.
 */
export async function replayImeiWalletStart(
  input: {
    binding: { provider: string };
    customerId: string;
    deviceCategory?: ImeiDeviceCategory;
    idempotencyKey: string;
    imeiHash: string;
    replayContext: Parameters<typeof mapExistingLookup>[1];
    requestedTier: ImeiServiceTierKey;
    supabaseAdmin: ImeiAccessClient;
  },
  purchaseFor: (lookupId: string) => Purchase,
  deps: {
    findForPurchase: typeof findWalletPaymentForPurchase;
    wasAttempted: typeof walletPaymentAttemptedForPurchase;
  }
): Promise<Response | { amount: number; lookupId: string }> {
  const existing = await findLookupByIdempotencyKey(
    input.supabaseAdmin,
    input.idempotencyKey
  );
  // A replay of this same request re-asks for the same payment; anything
  // else answers exactly as the store-credit path does.
  if (!existing)
    return refuse('IDEMPOTENCY_CONFLICT', 'Please try again.', 409);
  if (
    existing.status !== 'pending' ||
    existing.customer_id !== input.customerId ||
    existing.imei_hash !== input.imeiHash ||
    existing.tier !== input.requestedTier ||
    (existing.device_category ?? null) !== (input.deviceCategory ?? null)
  )
    return mapExistingLookup(existing, input.replayContext);
  // Only a lookup this wallet flow owns (a PiggyVest payment was issued for
  // it) is re-asked: a concurrent store-credit request that won the insert
  // must never also be paid from the wallet.
  const purchase = purchaseFor(String(existing.id));
  const owned = await deps.findForPurchase(purchase);
  // The provider the lookup was priced on (older lookups ran Sickw). When
  // routing has moved since, delivery would run the recorded provider and
  // refuse it, so an unpaid payment is never (re)issued for it: the customer
  // starts again with a new key, and nothing was charged (Codex P2). One that
  // already reserved or sent money is still handed back below.
  const moved = (existing.provider ?? 'sickw') !== input.binding.provider;
  const startAgain = () =>
    refuse(
      'PAYMENT_NOT_COMPLETED',
      'This payment did not go through. Please start again.',
      409
    );
  // No live wallet payment. Re-issue only when one was issued before (it
  // expired unpaid): the lookup is positively this wallet flow's. Otherwise
  // it may be a concurrent store-credit request's, or ours mid-issue, so the
  // replay answers in flight exactly as the store-credit path does.
  if (!owned) {
    if (!(await deps.wasAttempted(purchase)))
      return mapExistingLookup(existing, input.replayContext);
    if (moved) return startAgain();
  } else if (!['issued', 'reserved', 'dispatched'].includes(owned.state))
    // Confirmed (or under review): never a second payment, but the
    // operation is handed back so the client can re-check it and the
    // check is delivered (Codex P2).
    return NextResponse.json(
      {
        status:
          owned.state === 'needs_review' ? 'payment_review' : 'payment_pending',
        lookupId: String(existing.id),
        operationId: owned.operationId,
        amountKobo: Math.round(Number(existing.amount_ngn) * 100),
      },
      { status: 202, headers: NO_STORE }
    );
  else if (moved && owned.state === 'issued') return startAgain();
  // The price recorded on the lookup, never today's tier price.
  return { amount: Number(existing.amount_ngn), lookupId: String(existing.id) };
}
