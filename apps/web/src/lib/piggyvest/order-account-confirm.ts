import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { logger } from '@/lib/logger';
import { finalizeOrderGatewayPayment } from '@/lib/payments/finalize-order-gateway-payment';
import {
  isTerminalCaptureHoldError,
  isTerminalTransactionError,
  needsRetainedGiglShipping,
  recordConfirmFailure,
  TerminalConfirmError,
} from '@/lib/piggyvest/order-account-confirm-retry';

const TRANSACTION_SELECT =
  'id, amount, currency, merchant_id, metadata, order_id, platform_fee, gateway_reference';

export type ConfirmedOrderAccountResult = {
  confirmed: number;
  failed: number;
  reviewed: number;
};

/**
 * Finishes order payments whose exact PiggyVest transfer the webhook already
 * received (request status 'received'). The webhook receiver holds only the
 * restricted login, so the privileged half runs here with a caller-supplied
 * client. Idempotent: the payment transaction is keyed on the PiggyVest
 * reference, the order completion is replay-safe, and a request is marked
 * paid only after finalization completes. The money is already in the
 * merchant's own PiggyVest wallet, so settlement is booked direct-to-merchant.
 */
export async function confirmReceivedPiggyvestOrderPayments(args: {
  supabase: SupabaseClient;
  scheduleAfter: (task: () => Promise<void>) => void;
  limit?: number;
  /** Epoch ms; no new request is started once it has passed. */
  deadlineMs?: number;
}): Promise<ConfirmedOrderAccountResult> {
  const { supabase, scheduleAfter } = args;
  const result: ConfirmedOrderAccountResult = {
    confirmed: 0,
    failed: 0,
    reviewed: 0,
  };
  const { data: requests, error } = await supabase
    .from('piggyvest_order_account_requests')
    .select(
      'id, order_id, merchant_id, account_number, received_reference, received_amount_kobo, attempts'
    )
    .eq('status', 'received')
    .eq('merchant_id', OGABASSEY_MERCHANT_ID)
    // Only requests whose backoff has elapsed: a failing request moves out of
    // this window, so it can never starve a newer payment.
    .lte('next_attempt_at', new Date().toISOString())
    .order('next_attempt_at', { ascending: true })
    .limit(args.limit ?? 20);
  if (error) throw new Error('PIGGYVEST_ORDER_CONFIRM_QUERY_FAILED');

  for (const request of requests ?? []) {
    if (args.deadlineMs !== undefined && Date.now() >= args.deadlineMs) break;
    try {
      const outcome = await confirmOne(supabase, scheduleAfter, request);
      result[outcome] += 1;
    } catch (caught) {
      const reason = caught instanceof Error ? caught.message : 'unknown';
      logger.error({
        message: 'PiggyVest order payment confirmation failed',
        requestId: request.id,
        error: reason,
      });
      try {
        const terminal = caught instanceof TerminalConfirmError;
        if (terminal) await markReview(supabase, request.id);
        const next = terminal
          ? 'review'
          : await recordConfirmFailure(supabase, request, reason);
        result[next === 'review' ? 'reviewed' : 'failed'] += 1;
      } catch {
        result.failed += 1;
      }
    }
  }
  return result;
}

type ReceivedRequest = {
  id: string;
  order_id: string;
  merchant_id: string;
  account_number: string | null;
  received_reference: string | null;
  received_amount_kobo: number | null;
  attempts: number;
};

function isBalanceChanged(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'error_code' in error &&
    error.error_code === 'BALANCE_CHANGED'
  );
}

async function markReview(
  supabase: SupabaseClient,
  requestId: string
): Promise<void> {
  const { error } = await supabase
    .from('piggyvest_order_account_requests')
    .update({ status: 'review', updated_at: new Date().toISOString() })
    .eq('id', requestId)
    .eq('status', 'received');
  if (error) throw new Error('PIGGYVEST_ORDER_CONFIRM_REVIEW_FAILED');
}

async function confirmOne(
  supabase: SupabaseClient,
  scheduleAfter: (task: () => Promise<void>) => void,
  request: ReceivedRequest
): Promise<'confirmed' | 'failed' | 'reviewed'> {
  const reference = request.received_reference;
  const kobo = request.received_amount_kobo;
  if (
    request.merchant_id !== OGABASSEY_MERCHANT_ID ||
    !reference ||
    !kobo ||
    kobo <= 0
  ) {
    await markReview(supabase, request.id);
    return 'reviewed';
  }
  const { data: order, error: orderError } = await supabase
    .from('orders')
    .select(
      'id, merchant_id, customer_email, currency, payment_method, shipping_provider, shipping_funding_source, shipping_platform_retained_amount'
    )
    .eq('id', request.order_id)
    .eq('merchant_id', request.merchant_id)
    .maybeSingle();
  if (orderError) throw new Error('PIGGYVEST_ORDER_LOOKUP_FAILED');
  // REDVAULT orders are captured and held through Paystack evidence, which a
  // PiggyVest transfer can never satisfy: a person decides, nothing retries.
  if (
    !order ||
    order.payment_method === 'uba_redvault' ||
    needsRetainedGiglShipping(order)
  ) {
    await markReview(supabase, request.id);
    return 'reviewed';
  }
  const amount = kobo / 100;
  const transactionId =
    (await findExistingTransaction(supabase, request, reference, amount)) ??
    (await reserveTransaction(supabase, request, order, reference, amount));
  const { data: transaction, error: transactionError } = await supabase
    .from('transactions')
    .select(TRANSACTION_SELECT)
    .eq('id', transactionId)
    .eq('merchant_id', request.merchant_id)
    .maybeSingle();
  if (transactionError || !transaction) {
    throw new Error('PIGGYVEST_ORDER_TRANSACTION_LOOKUP_FAILED');
  }
  const outcome = await finalizeOrderGatewayPayment({
    actor: 'piggyvest_webhook',
    gateway: 'piggyvest',
    gatewayResponse: {
      provider: 'piggyvest',
      reference,
      amount_kobo: kobo,
      account_number: request.account_number,
      status: 'success',
    },
    orderId: request.order_id,
    reference,
    scheduleAfter,
    // The balance the claim saw. The completion recomputes it under the
    // order lock, so a total raised after the reservation (the exact amount
    // no longer settles the order) is refused instead of marking it paid.
    expectedOutstandingMinor: kobo,
    supabase,
    transaction: transaction as never,
  });
  if (outcome.kind === 'completion_failed' && isBalanceChanged(outcome.error)) {
    await markReview(supabase, request.id);
    return 'reviewed';
  }
  if (outcome.kind !== 'completed') {
    // Transient failures stay 'received' and retry with backoff; every
    // other outcome is a hold or block that needs a person.
    if (
      outcome.kind === 'capture_hold_failed' &&
      isTerminalCaptureHoldError(outcome.error)
    ) {
      throw new TerminalConfirmError('PIGGYVEST_ORDER_CAPTURE_REFUSED');
    }
    if (
      outcome.kind === 'completion_failed' ||
      outcome.kind === 'order_fetch_failed' ||
      outcome.kind === 'inventory_failed' ||
      outcome.kind === 'inventory_cleanup_failed' ||
      outcome.kind === 'capture_hold_failed'
    ) {
      throw new Error('PIGGYVEST_ORDER_FINALIZE_FAILED', {
        cause: outcome.kind,
      });
    }
    await markReview(supabase, request.id);
    return 'reviewed';
  }
  if (outcome.sideEffectsIncomplete) {
    // The order is paid but a side effect (settlement, paid email) is still
    // owed. The generic paid-order drain does not heal piggyvest rows, so
    // the request stays 'received' and the next pass re-runs finalization,
    // which replays failed steps idempotently on an already-paid order.
    logger.warn({
      message: 'PiggyVest order paid with side effects still owed; retrying',
      requestId: request.id,
      orderId: request.order_id,
    });
    throw new Error('PIGGYVEST_ORDER_SIDE_EFFECTS_PENDING');
  }
  const { error: paidError } = await supabase
    .from('piggyvest_order_account_requests')
    .update({
      status: 'paid',
      transaction_id: transactionId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', request.id)
    .eq('status', 'received');
  if (paidError) throw new Error('PIGGYVEST_ORDER_MARK_PAID_FAILED');
  return 'confirmed';
}

// A retry on an already-paid order reuses the first pass's transaction:
// create_payment_transaction refuses a paid order before reference reuse.
async function findExistingTransaction(
  supabase: SupabaseClient,
  request: ReceivedRequest,
  reference: string,
  amount: number
): Promise<string | null> {
  const { data, error } = await supabase
    .from('transactions')
    .select('id, order_id, amount, gateway')
    .eq('gateway_reference', reference)
    .eq('merchant_id', request.merchant_id)
    .maybeSingle();
  if (error) throw new Error('PIGGYVEST_ORDER_TRANSACTION_LOOKUP_FAILED');
  if (!data) return null;
  if (
    data.gateway !== 'piggyvest' ||
    data.order_id !== request.order_id ||
    Number(data.amount) !== amount
  ) {
    throw new TerminalConfirmError('PIGGYVEST_ORDER_TRANSACTION_MISMATCH');
  }
  return data.id as string;
}

async function reserveTransaction(
  supabase: SupabaseClient,
  request: ReceivedRequest,
  order: { currency?: unknown; customer_email?: unknown },
  reference: string,
  amount: number
): Promise<string> {
  const email = (order.customer_email as string | null) ?? '';
  const { data: transactionId, error: reserveError } = await supabase.rpc(
    'create_payment_transaction',
    {
      p_amount: amount,
      p_currency: (order.currency as string | null) ?? 'NGN',
      p_customer_email: email,
      p_customer_name: email,
      p_gateway: 'piggyvest',
      p_merchant_amount: amount,
      p_merchant_id: request.merchant_id,
      p_metadata: {
        piggyvest_account_number: request.account_number,
        piggyvest_order_account_request_id: request.id,
      },
      p_order_id: request.order_id,
      p_platform_fee: 0,
      p_reference: reference,
      p_session_id: null,
    }
  );
  if (reserveError || !transactionId) {
    if (isTerminalTransactionError(reserveError?.message)) {
      throw new TerminalConfirmError('PIGGYVEST_ORDER_TRANSACTION_REFUSED');
    }
    throw new Error('PIGGYVEST_ORDER_TRANSACTION_FAILED');
  }
  return transactionId as string;
}
