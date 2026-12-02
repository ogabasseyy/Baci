import type { ImeiPaymentCurrency } from '@baci/shared/imei';
import type { SupabaseClient } from '@supabase/supabase-js';

function coerceNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

export async function readCustomerWalletBalance({
  currency = 'NGN',
  customerId,
  merchantId,
  supabase,
}: {
  currency?: ImeiPaymentCurrency;
  customerId: string;
  merchantId: string;
  supabase: SupabaseClient;
}): Promise<number> {
  if (currency === 'USDT') {
    const { data, error } = await supabase
      .from('customer_wallet_accounts')
      .select('available_balance')
      .eq('customer_id', customerId)
      .eq('merchant_id', merchantId)
      .eq('currency', 'USDT')
      .maybeSingle();

    if (error) {
      throw new Error(
        `Failed to read customer USDT wallet balance: ${error.message}`
      );
    }

    return coerceNumber(data?.available_balance);
  }

  const { data, error } = await supabase
    .from('customer_wallets')
    .select('available_balance')
    .eq('customer_id', customerId)
    .eq('merchant_id', merchantId)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to read customer wallet balance: ${error.message}`);
  }

  return coerceNumber(data?.available_balance);
}
