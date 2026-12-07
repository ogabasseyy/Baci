import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';

/**
 * Loads the active opaque Pay-for-Me token for an authenticated customer's
 * order via RLS on `pay_for_me_links`. Excludes expired links and returns null
 * cleanly when absent or unavailable.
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
      .gt('expires_at', new Date().toISOString())
      .maybeSingle();

    if (error) {
      logger.warn({
        message: 'Failed to load Pay for Me token for order',
        orderId,
        error: error.message,
      });
      return null;
    }
    if (!data || typeof data.token !== 'string') {
      return null;
    }

    const trimmed = data.token.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch (error) {
    logger.warn({
      message: 'Unexpected error loading Pay for Me token for order',
      orderId,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}
