import { ASSURANCE_EXPIRY_REMINDER_WINDOW_DAYS } from '@baci/shared/insurance';
import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function resolveExpiryWindowBounds(windowDays: number): {
  nowIso: string;
  cutoffIso: string;
} {
  const now = new Date();
  const cutoff = new Date(now.getTime() + windowDays * MS_PER_DAY);
  return {
    nowIso: now.toISOString(),
    cutoffIso: cutoff.toISOString(),
  };
}

/**
 * Counts active Ogabassey Assurance policies expiring within `windowDays`
 * under the caller's RLS-scoped Supabase client.
 */
export async function countExpiringAssurancePolicies(
  supabase: SupabaseClient,
  merchantId: string,
  windowDays: number = ASSURANCE_EXPIRY_REMINDER_WINDOW_DAYS
): Promise<number> {
  const { nowIso, cutoffIso } = resolveExpiryWindowBounds(windowDays);

  try {
    const { count, error } = await supabase
      .from('order_insurance_policies')
      .select('id', { count: 'exact', head: true })
      .eq('merchant_id', merchantId)
      .eq('status', 'active')
      .gte('policy_expiry_date', nowIso)
      .lte('policy_expiry_date', cutoffIso);

    if (error) {
      logger.warn({
        message: 'Failed counting expiring Ogabassey Assurance policies',
        error,
        merchantId,
      });
      return 0;
    }

    return count ?? 0;
  } catch (error) {
    logger.warn({
      message: 'Failed counting expiring Ogabassey Assurance policies',
      error,
      merchantId,
    });
    return 0;
  }
}
