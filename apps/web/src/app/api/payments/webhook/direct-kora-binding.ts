import type { SupabaseClient } from '@supabase/supabase-js';
import {
  AGENTIC_PAYSTACK_DVA_TRANSACTION_SELECT,
  normalizeAgenticPaystackDvaTransaction,
} from '@/lib/agentic/paystack-dva-transaction';

export async function loadDirectKoraBinding(
  supabase: SupabaseClient,
  safeReference: string
) {
  const { data: row, error } = await supabase
    .from('transactions')
    .select(
      `${AGENTIC_PAYSTACK_DVA_TRANSACTION_SELECT},transaction_type,gateway`
    )
    .eq('gateway_reference', safeReference)
    .single();
  if (error || !row)
    return {
      ok: false,
      status: 503,
      error: 'Transaction unavailable',
    } as const;
  if (
    row.gateway !== 'korapay' ||
    row.transaction_type !== 'payment' ||
    row.currency !== 'NGN' ||
    !row.order_id ||
    row.gateway_reference !== safeReference
  )
    return { ok: false, status: 400, error: 'Invalid order payment' } as const;
  const binding = {
    merchantId: row.merchant_id,
    orderId: row.order_id,
    amount: Number(row.amount),
  };
  return {
    ok: true,
    binding,
    transaction: normalizeAgenticPaystackDvaTransaction(row),
  } as const;
}
