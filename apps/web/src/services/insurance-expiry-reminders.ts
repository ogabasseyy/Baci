import {
  ASSURANCE_EXPIRY_REMINDER_WINDOW_DAYS,
  getAssuranceExpiringDaysRemaining,
} from '@baci/shared/insurance';
import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import {
  deliverExpiryReminderNotification,
  type ExpiringPolicyRow,
  resolveWindowBounds,
} from './insurance-expiry-reminder-delivery';

export interface ExpiryReminderSummary {
  candidates: number;
  emailed: number;
  pushed: number;
  failed: number;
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
  const { nowIso, cutoffIso } = resolveWindowBounds(windowDays);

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
}

/**
 * Sends one-time email and push reminders for active Ogabassey Assurance
 * policies expiring within `windowDays` that have not yet been reminded.
 */
export async function sendExpiringAssuranceReminders(options: {
  supabase: SupabaseClient;
  merchantId: string;
  storeUrl: string;
  merchantName: string;
  supportEmail?: string;
  windowDays?: number;
}): Promise<ExpiryReminderSummary> {
  const {
    supabase,
    merchantId,
    storeUrl,
    merchantName,
    supportEmail,
    windowDays = ASSURANCE_EXPIRY_REMINDER_WINDOW_DAYS,
  } = options;
  const { now, nowIso, cutoffIso } = resolveWindowBounds(windowDays);

  const { data: candidates, error: fetchError } = await supabase
    .from('order_insurance_policies')
    .select(
      'id, customer_id, customer_name, customer_email, mycover_policy_number, policy_expiry_date, items_insured'
    )
    .eq('merchant_id', merchantId)
    .eq('status', 'active')
    .gte('policy_expiry_date', nowIso)
    .lte('policy_expiry_date', cutoffIso)
    .is('expiry_reminder_sent_at', null)
    .not('customer_email', 'is', null)
    .neq('customer_email', '')
    .order('policy_expiry_date', { ascending: true })
    .order('id', { ascending: true })
    .limit(50);

  if (fetchError) {
    throw new Error(fetchError.message);
  }

  const rows = (candidates ?? []) as ExpiringPolicyRow[];
  const customerIds = Array.from(
    new Set(
      rows
        .map((r) => r.customer_id)
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
    )
  );

  const userIdByCustomerId = new Map<string, string>();
  if (customerIds.length > 0) {
    const { data: customers } = await supabase
      .from('customers')
      .select('id, user_id')
      .eq('merchant_id', merchantId)
      .in('id', customerIds);
    for (const c of (customers ?? []) as Array<{
      id: string;
      user_id: string | null;
    }>) {
      if (c.id && c.user_id) {
        userIdByCustomerId.set(c.id, c.user_id);
      }
    }
  }

  const assuranceUrl = `${storeUrl.replace(/\/$/, '')}/account/assurance`;
  const summary: ExpiryReminderSummary = {
    candidates: rows.length,
    emailed: 0,
    pushed: 0,
    failed: 0,
  };

  for (const row of rows) {
    const email = row.customer_email?.trim();
    const daysRemaining = getAssuranceExpiringDaysRemaining(
      row.policy_expiry_date,
      windowDays,
      now
    );
    if (!email || daysRemaining === null || !row.policy_expiry_date) {
      continue;
    }

    // Atomically claim the row before sending while verifying it is still active and
    // unrenewed within the current window so concurrent workers or renewals cannot collide.
    const claimTimestamp = new Date().toISOString();
    const { data: claimedRow, error: claimError } = await supabase
      .from('order_insurance_policies')
      .update({ expiry_reminder_sent_at: claimTimestamp })
      .eq('id', row.id)
      .eq('merchant_id', merchantId)
      .eq('status', 'active')
      .eq('policy_expiry_date', row.policy_expiry_date)
      .gte('policy_expiry_date', nowIso)
      .lte('policy_expiry_date', cutoffIso)
      .is('expiry_reminder_sent_at', null)
      .select('id')
      .maybeSingle();

    if (claimError || !claimedRow) {
      if (claimError) {
        logger.warn({
          message: 'Failed claiming expiring policy reminder row',
          error: claimError,
          policyId: row.id,
        });
        summary.failed++;
      }
      continue;
    }

    const result = await deliverExpiryReminderNotification({
      supabase,
      merchantId,
      merchantName,
      assuranceUrl,
      supportEmail,
      row,
      email,
      daysRemaining,
      claimTimestamp,
      userId: row.customer_id
        ? userIdByCustomerId.get(row.customer_id)
        : undefined,
    });

    if (!result.emailed) {
      summary.failed++;
      continue;
    }

    summary.emailed++;
    if (result.pushed) {
      summary.pushed++;
    }
  }

  return summary;
}
