import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Authoritative customer self-cancellation gate from
 * `private.order_customer_cancellable` via `customer_order_can_cancel`.
 * Fails closed (`false`) if the RPC fails.
 */
export async function fetchCustomerCanCancelFlag(
  supabase: Pick<SupabaseClient, 'rpc'>,
  orderId: string
): Promise<boolean> {
  const { data, error } = await supabase.rpc('customer_order_can_cancel', {
    p_order_id: orderId,
  });
  return !error && data === true;
}
