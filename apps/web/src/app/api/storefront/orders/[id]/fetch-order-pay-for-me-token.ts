import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Loads the opaque Pay-for-Me token for an authenticated customer's order via
 * RLS on `pay_for_me_links`. Returns null cleanly when absent or unavailable.
 */
export async function fetchOrderPayForMeToken(
  supabase: Pick<SupabaseClient, 'from'>,
  orderId: string
): Promise<string | null> {
  try {
    const { data, error } = await supabase
      .from('pay_for_me_links')
      .select('token')
      .eq('order_id', orderId)
      .maybeSingle();

    if (error || !data || typeof data.token !== 'string') {
      return null;
    }

    const trimmed = data.token.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}
