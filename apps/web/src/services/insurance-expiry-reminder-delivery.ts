import type { SupabaseClient } from '@supabase/supabase-js';
import {
  generateAssuranceExpiringSoonEmail,
  generateAssuranceExpiringSoonText,
} from '@/lib/email-templates/assurance-expiring-soon';
import { notifyCustomer } from '@/lib/expo-push';
import { logger } from '@/lib/logger';
import { sendEmail } from '@/lib/zeptomail';

export interface ExpiringPolicyRow {
  id: string;
  customer_id: string | null;
  customer_name: string | null;
  customer_email: string | null;
  mycover_policy_number: string | null;
  policy_expiry_date: string | null;
  items_insured: unknown;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function formatDeviceLabel(itemsInsured: unknown): string {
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

export function resolveWindowBounds(windowDays: number): {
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

export async function releaseExpiryReminderClaim(
  supabase: SupabaseClient,
  policyId: string,
  merchantId: string,
  claimTimestamp: string
): Promise<void> {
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

export async function deliverExpiryReminderNotification(options: {
  supabase: SupabaseClient;
  merchantId: string;
  merchantName: string;
  assuranceUrl: string;
  supportEmail?: string;
  row: ExpiringPolicyRow;
  email: string;
  daysRemaining: number;
  claimTimestamp: string;
  userId?: string;
}): Promise<{ emailed: boolean; pushed: boolean }> {
  const {
    supabase,
    merchantId,
    merchantName,
    assuranceUrl,
    supportEmail,
    row,
    email,
    daysRemaining,
    claimTimestamp,
    userId,
  } = options;

  const emailData = {
    customerName: row.customer_name?.trim() || 'Valued Customer',
    policyNumber: row.mycover_policy_number || 'Active Policy',
    deviceLabel: formatDeviceLabel(row.items_insured),
    expiryDate: (row.policy_expiry_date ?? '').slice(0, 10),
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
    return { emailed: false, pushed: false };
  }

  let pushed = false;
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
      pushed = pushRes.sent > 0;
    } catch (pushErr) {
      logger.warn({
        message: 'Failed sending assurance expiry push notification',
        error: pushErr,
        policyId: row.id,
      });
    }
  }

  return { emailed: true, pushed };
}
