import type { SupabaseClient } from '@supabase/supabase-js';
import {
  generateAssuranceLegacyActiveEmail,
  generateAssuranceLegacyActiveText,
} from '@/lib/email-templates/assurance-legacy-active';
import { notifyCustomer } from '@/lib/expo-push';
import { logger } from '@/lib/logger';
import { sendEmail } from '@/lib/zeptomail';
import { formatLegacyDeviceLabel } from './insurance-legacy-mapper';

export const LEGACY_NOTIFY_BATCH_SIZE = 50;

export interface LegacyNotifySummary {
  candidates: number;
  emailed: number;
  pushed: number;
  failed: number;
}

async function releaseLegacyNotifyClaim(
  supabase: SupabaseClient,
  policyId: string,
  merchantId: string,
  claimTimestamp: string
) {
  await supabase
    .from('order_insurance_policies')
    .update({ legacy_linked_notified_at: null })
    .eq('id', policyId)
    .eq('merchant_id', merchantId)
    .eq('legacy_linked_notified_at', claimTimestamp);
}

export async function notifyLegacyPolicyholders(options: {
  supabase: SupabaseClient;
  merchantId: string;
  storeUrl: string;
  merchantName: string;
  supportEmail?: string;
}): Promise<LegacyNotifySummary> {
  const { supabase, merchantId, storeUrl, merchantName, supportEmail } =
    options;

  const { data: candidates, error } = await supabase
    .from('order_insurance_policies')
    .select(
      'id, customer_id, customer_name, customer_email, mycover_policy_number, policy_expiry_date, items_insured'
    )
    .eq('merchant_id', merchantId)
    .eq('status', 'active')
    .eq('source', 'mycover_import')
    .is('legacy_linked_notified_at', null)
    .not('customer_email', 'is', null)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(LEGACY_NOTIFY_BATCH_SIZE);

  if (error) {
    throw new Error(`Failed to fetch legacy policyholders: ${error.message}`);
  }

  const rows = candidates ?? [];
  const customerIds = Array.from(
    new Set(
      rows
        .map((r) => r.customer_id)
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
    )
  );

  const userIdByCustomerId = new Map<string, string>();
  if (customerIds.length > 0) {
    const { data: custUsers } = await supabase
      .from('customers')
      .select('id, user_id')
      .in('id', customerIds);
    for (const c of custUsers ?? []) {
      if (c.id && c.user_id) {
        userIdByCustomerId.set(c.id, c.user_id);
      }
    }
  }

  const assuranceUrl = `${storeUrl.replace(/\/$/, '')}/account/assurance`;
  const summary: LegacyNotifySummary = {
    candidates: rows.length,
    emailed: 0,
    pushed: 0,
    failed: 0,
  };

  for (const row of rows) {
    const email = row.customer_email?.trim();
    if (!email) continue;

    // Atomically claim the row before sending so concurrent clicks cannot double-email.
    const claimTimestamp = new Date().toISOString();
    const { data: claimedRow, error: claimError } = await supabase
      .from('order_insurance_policies')
      .update({ legacy_linked_notified_at: claimTimestamp })
      .eq('id', row.id)
      .eq('merchant_id', merchantId)
      .is('legacy_linked_notified_at', null)
      .select('id')
      .maybeSingle();

    if (claimError || !claimedRow) {
      if (claimError) {
        logger.warn({
          message: 'Failed claiming legacy policy notification row',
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
      deviceLabel: formatLegacyDeviceLabel(row.items_insured),
      expiryDate: row.policy_expiry_date
        ? row.policy_expiry_date.slice(0, 10)
        : null,
      merchantName,
      assuranceUrl,
      supportEmail,
    };

    let emailSucceeded = false;
    try {
      const emailResult = await sendEmail({
        to: email,
        toName: emailData.customerName,
        subject: `Your ${merchantName} Assurance Policy (${emailData.policyNumber}) is Active`,
        htmlContent: generateAssuranceLegacyActiveEmail(emailData),
        textContent: generateAssuranceLegacyActiveText(emailData),
        emailType: 'noreply',
        fromName: merchantName,
        merchantId,
      });
      emailSucceeded = emailResult.success;
    } catch (sendErr) {
      logger.warn({
        message: 'Legacy policy notification email threw unexpectedly',
        error: sendErr,
        policyId: row.id,
      });
    }

    if (!emailSucceeded) {
      await releaseLegacyNotifyClaim(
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
          'Your Ogabassey Assurance is Active',
          `Policy ${emailData.policyNumber} for ${emailData.deviceLabel} is linked in your account. Open the app anytime to view coverage or file a claim.`,
          {
            type: 'assurance_active',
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
          message: 'Failed sending legacy policy push notification',
          error: pushErr,
          policyId: row.id,
        });
      }
    }
  }

  return summary;
}
