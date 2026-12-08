import {
  ASSURANCE_EXPIRY_REMINDER_WINDOW_DAYS,
  getAssuranceExpiringDaysRemaining,
} from '@baci/shared/insurance';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  generateAssuranceExpiringSoonEmail,
  generateAssuranceExpiringSoonText,
} from '@/lib/email-templates/assurance-expiring-soon';
import { notifyCustomer } from '@/lib/expo-push';
import { logger } from '@/lib/logger';
import { sendEmail } from '@/lib/zeptomail';

export interface ExpiryReminderSummary {
  candidates: number;
  emailed: number;
  pushed: number;
  failed: number;
}

interface ExpiringPolicyRow {
  id: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_email: string | null;
  mycover_policy_number: string | null;
  policy_expiry_date: string | null;
  items_insured: unknown;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function formatDeviceLabel(itemsInsured: unknown): string {
  if (
    itemsInsured &&
    typeof itemsInsured === 'object' &&
    !Array.isArray(itemsInsured)
  ) {
    const rec = itemsInsured as Record<string, unknown>;
    if (typeof rec.product_name === 'string' && rec.product_name.trim()) {
      return rec.product_name.trim();
    }
    const combined = [rec.device_make, rec.device_model]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .join(' ');
    if (combined) return combined;
  }
  return 'Insured Device';
}

function resolveWindowBounds(windowDays: number): {
  now: Date;
  nowIso: string;
  cutoffIso: string;
} {
  const now = new Date();
  const cutoff = new Date(now.getTime() + windowDays * MS_PER_DAY);
  return {
    now,
    nowIso: now.toISOString(),
    cutoffIso: cutoff.toISOString(),
  };
}

async function releaseExpiryReminderClaim(
  supabase: SupabaseClient,
  policyId: string,
  merchantId: string,
  claimTimestamp: string
) {
  try {
    const { error } = await supabase
      .from('order_insurance_policies')
      .update({ expiry_reminder_sent_at: null })
      .eq('id', policyId)
      .eq('merchant_id', merchantId)
      .eq('expiry_reminder_sent_at', claimTimestamp);
    if (error) {
      logger.warn({
        message: 'Failed releasing expiry reminder claim',
        error,
        policyId,
      });
    }
  } catch (releaseErr) {
    logger.warn({
      message: 'Releasing expiry reminder claim threw',
      error: releaseErr,
      policyId,
    });
  }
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

    const emailData = {
      customerName: row.customer_name?.trim() || 'Valued Customer',
      policyNumber: row.mycover_policy_number || 'Active Policy',
      deviceLabel: formatDeviceLabel(row.items_insured),
      expiryDate: row.policy_expiry_date.slice(0, 10),
      daysRemaining,
      merchantName,
      assuranceUrl,
      supportEmail,
    };

    let emailSucceeded = false;
    try {
      const emailResult = await sendEmail({
        to: email,
        toName: emailData.customerName,
        subject: `Ogabassey Assurance Expiring Soon (${emailData.policyNumber})`,
        htmlContent: generateAssuranceExpiringSoonEmail(emailData),
        textContent: generateAssuranceExpiringSoonText(emailData),
        emailType: 'noreply',
        fromName: merchantName,
        merchantId,
      });
      emailSucceeded = emailResult.success;
    } catch (sendErr) {
      logger.warn({
        message: 'Assurance expiry reminder email threw unexpectedly',
        error: sendErr,
        policyId: row.id,
      });
    }

    if (!emailSucceeded) {
      await releaseExpiryReminderClaim(
        supabase,
        row.id,
        merchantId,
        claimTimestamp
      );
      summary.failed++;
      continue;
    }

    summary.emailed++;

    const userId = row.customer_id
      ? userIdByCustomerId.get(row.customer_id)
      : undefined;
    if (userId) {
      try {
        const pushRes = await notifyCustomer(
          userId,
          'Ogabassey Assurance Expiring Soon',
          `Protection for ${emailData.deviceLabel} (${emailData.policyNumber}) expires on ${emailData.expiryDate}. Open Ogabassey Assurance before it ends.`,
          {
            type: 'assurance_expiring',
            policyId: row.id,
            screen: 'assurance',
          },
          'orders',
          { merchantId }
        );
        if (pushRes.sent > 0) {
          summary.pushed++;
        }
      } catch (pushErr) {
        logger.warn({
          message: 'Failed sending assurance expiry push notification',
          error: pushErr,
          policyId: row.id,
        });
      }
    }
  }

  return summary;
}
