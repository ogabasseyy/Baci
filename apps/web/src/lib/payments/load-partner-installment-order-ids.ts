import type { SupabaseClient } from '@supabase/supabase-js';

export async function loadPartnerInstallmentOrderIds(
  supabase: SupabaseClient,
  rows: { order_id: unknown; orders: unknown }[]
) {
  const orderIds = new Set<string>();
  for (const row of rows) {
    if (
      typeof row.order_id === 'string' &&
      row.orders &&
      typeof row.orders === 'object' &&
      'source' in row.orders &&
      row.orders.source === 'partner' &&
      'payment_method' in row.orders &&
      row.orders.payment_method === 'invoice'
    ) {
      orderIds.add(row.order_id);
    }
  }
  if (orderIds.size === 0) return { ids: new Set<string>(), error: null };

  const { data, error } = await supabase.rpc('partner_installment_order_ids', {
    p_order_ids: [...orderIds],
  });
  return { ids: new Set<string>(data ?? []), error };
}
