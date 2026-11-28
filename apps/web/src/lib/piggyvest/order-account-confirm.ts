import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { OGABASSEY_MERCHANT_ID } from '@/config/ogabassey';
import { logger } from '@/lib/logger';
import { finalizeOrderGatewayPayment } from '@/lib/payments/finalize-order-gateway-payment';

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
      'id, order_id, merchant_id, account_number, received_reference, received_amount_kobo'
    )
    .eq('status', 'received')
    .eq('merchant_id', OGABASSEY_MERCHANT_ID)
    .order('received_at', { ascending: true })
    .limit(args.limit ?? 20);
  if (error) throw new Error('PIGGYVEST_ORDER_CONFIRM_QUERY_FAILED');

  for (const request of requests ?? []) {
    if (args.deadlineMs !== undefined && Date.now() >= args.deadlineMs) break;
    try {
      const outcome = await confirmOne(supabase, scheduleAfter, request);
      result[outcome] += 1;
    } catch (caught) {
      result.failed += 1;
      logger.error({
        message: 'PiggyVest order payment confirmation failed',
        requestId: request.id,
        error: caught instanceof Error ? caught.message : 'unknown',
      });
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
};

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
    .select('id, merchant_id, customer_email, currency')
    .eq('id', request.order_id)
    .eq('merchant_id', request.merchant_id)
    .maybeSingle();
  if (orderError) throw new Error('PIGGYVEST_ORDER_LOOKUP_FAILED');
  if (!order) {
    await markReview(supabase, request.id);
    return 'reviewed';
  }
  const amount = kobo / 100;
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
    throw new Error('PIGGYVEST_ORDER_TRANSACTION_FAILED');
  }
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
    supabase,
    transaction: transaction as never,
  });
  if (outcome.kind !== 'completed') {
    // Transient failures stay 'received' so the next pass retries; every
    // other outcome is a hold or block that needs a person.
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
