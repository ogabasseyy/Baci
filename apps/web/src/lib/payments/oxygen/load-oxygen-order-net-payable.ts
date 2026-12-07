import 'server-only';
import {
  sumActiveSavingsLedgerCredit,
  summarizeWalletLedgerCredit,
} from '@baci/shared/lib';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getOxygenOrderNetPayable } from '@/schemas/oxygen-checkout-order';
import { readPayForMeOxygenContext } from './pay-for-me-oxygen-context';

/**
 * Computes net Oxygen financing payable for an owned order under customer RLS,
 * subtracting wallet and savings credits/redemptions per #4479 parity.
 */
export async function loadOxygenOrderNetPayable({
  supabase,
  userId,
  merchantSlug,
  orderId,
  order,
}: {
  supabase: SupabaseClient;
  userId: string;
  merchantSlug: string;
  orderId: string;
  order: {
    total: number;
    amount_paid?: number;
    payment_status?: string;
  };
}): Promise<number | null> {
  const { data: merchant, error: merchantError } = await supabase
    .from('merchants')
    .select('id')
    .eq('slug', merchantSlug)
    .maybeSingle();
  if (merchantError || !merchant?.id) return null;

  const { data: customer, error: customerError } = await supabase
    .from('customers')
    .select('id')
    .eq('merchant_id', merchant.id)
    .eq('user_id', userId)
    .maybeSingle();
  if (customerError || !customer?.id) return null;

  const [
    { data: orderRow, error: orderError },
    { data: walletLedgerRows, error: walletError },
    { data: savingsLedgerRows, error: savingsError },
  ] = await Promise.all([
    supabase
      .from('orders')
      .select('wallet_amount_used')
      .eq('id', orderId)
      .eq('merchant_id', merchant.id)
      .eq('customer_id', customer.id)
      .maybeSingle(),
    supabase
      .from('customer_wallet_transactions')
      .select('amount, status, source_type, type')
      .eq('source_id', orderId)
      .eq('customer_id', customer.id)
      .eq('merchant_id', merchant.id),
    supabase
      .from('customer_savings_redemptions')
      .select('amount, metadata')
      .eq('order_id', orderId)
      .eq('customer_id', customer.id)
      .eq('merchant_id', merchant.id),
  ]);

  if (orderError || walletError || savingsError) return null;

  let walletAmountUsed = orderRow?.wallet_amount_used;
  if (!orderRow) {
    const pfm = await readPayForMeOxygenContext(supabase, orderId);
    if (
      !pfm.ok ||
      !pfm.data?.is_pay_for_me ||
      pfm.data.merchant_id !== merchant.id ||
      pfm.data.customer_id !== customer.id
    ) {
      return null;
    }
    walletAmountUsed = pfm.data.wallet_amount_used ?? 0;
  }

  const walletSummary = summarizeWalletLedgerCredit(walletLedgerRows ?? []);
  return getOxygenOrderNetPayable({
    total: order.total,
    amount_paid: order.amount_paid ?? 0,
    wallet_amount_used: walletAmountUsed ?? 0,
    wallet_ledger_used: walletSummary.netCredit,
    wallet_reversal_completed: walletSummary.hasCompletedReversal,
    wallet_reversed_credit: walletSummary.reversedCredit,
    savings_ledger_used: sumActiveSavingsLedgerCredit(savingsLedgerRows ?? []),
    payment_status: order.payment_status ?? 'unpaid',
  });
}
