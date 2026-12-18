import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import {
  resolveMerchantAssuranceContext,
  sendActivationReminder,
  sendInspectionStatusNotification,
  sendTargetedExpiryReminder,
} from './assurance-lifecycle-notifications';
import { getMerchantAssuranceLifecycleSnapshot } from './assurance-lifecycle-query';
import { fetchAllPages } from './assurance-lifecycle-types';
import { retryFailedWebhookLifecycleAlerts } from './assurance-lifecycle-webhook-retries';
import { syncClaimsWithClient } from './insurance-claim-sync-runner';

export interface AssuranceLifecycleCronSummary {
  claimsUpdated: number;
  policiesExpired: number;
  merchantsScanned: number;
  activationRemindersSent: number;
  inspectionRemindersSent: number;
  expiryRemindersSent: number;
  webhookAlertsRetried: number;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

async function collectTargetMerchantIds(
  supabase: SupabaseClient
): Promise<string[]> {
  const [polMerchants, orderMerchants] = await Promise.all([
    fetchAllPages<{ merchant_id: string | null }>(
      (from, to) =>
        supabase
          .from('order_insurance_policies')
          .select('id, merchant_id')
          .order('id', { ascending: true })
          .range(from, to),
      1000
    ),
    fetchAllPages<{
      orders: { merchant_id?: string } | Array<{ merchant_id?: string }> | null;
    }>(
      (from, to) =>
        supabase
          .from('order_items')
          .select('id, orders!inner(merchant_id)')
          .eq('has_assurance', true)
          .eq('orders.payment_status', 'paid')
          .order('id', { ascending: true })
          .range(from, to),
      1000
    ),
  ]);

  const ids = new Set<string>();
  for (const row of polMerchants) {
    if (row.merchant_id) ids.add(row.merchant_id);
  }
  for (const row of orderMerchants) {
    const order = Array.isArray(row.orders) ? row.orders[0] : row.orders;
    if (order?.merchant_id) ids.add(order.merchant_id);
  }
  return Array.from(ids);
}

/**
 * Daily automated Assurance lifecycle sweep:
 * 1) Reconciles pending MyCover claims,
 * 2) Marks overdue `active` policies as `expired`,
 * 3) Dispatches deduplicated activation (D0/D2/D7), video verification
 *    (D2/D5), and expiry (D30/D7) reminders across merchants.
 */
export async function runAssuranceLifecycleSweep(
  supabase: SupabaseClient,
  now = new Date()
): Promise<AssuranceLifecycleCronSummary> {
  const nowIso = now.toISOString();
  const summary: AssuranceLifecycleCronSummary = {
    claimsUpdated: 0,
    policiesExpired: 0,
    merchantsScanned: 0,
    activationRemindersSent: 0,
    inspectionRemindersSent: 0,
    expiryRemindersSent: 0,
    webhookAlertsRetried: 0,
  };

  try {
    const claimRes = await syncClaimsWithClient(supabase);
    if (claimRes.success && typeof claimRes.updated === 'number') {
      summary.claimsUpdated = claimRes.updated;
    }
  } catch (err) {
    logger.warn({ message: 'Assurance cron claim sync failed', error: err });
  }

  const { data: expiredRows, error: expireErr } = await supabase
    .from('order_insurance_policies')
    .update({ status: 'expired', updated_at: nowIso })
    .eq('status', 'active')
    .lt('policy_expiry_date', nowIso)
    .select('id');
  if (expireErr) {
    logger.warn({
      message: 'Assurance cron failed expiring overdue policies',
      error: expireErr,
    });
  } else {
    summary.policiesExpired = expiredRows?.length ?? 0;
  }

  const merchantIds = await collectTargetMerchantIds(supabase);
  summary.merchantsScanned = merchantIds.length;

  for (const merchantId of merchantIds) {
    const context = await resolveMerchantAssuranceContext(supabase, merchantId);
    if (!context) continue;

    summary.webhookAlertsRetried += await retryFailedWebhookLifecycleAlerts(
      supabase,
      merchantId,
      context,
      now
    );

    const snapshot = await getMerchantAssuranceLifecycleSnapshot(
      supabase,
      merchantId,
      now
    );

    for (const row of snapshot.rows) {
      if (
        row.stage === 'needs_activation' &&
        row.orderId &&
        row.orderItemId &&
        row.daysSinceDelivery !== null
      ) {
        const cadence =
          row.daysSinceDelivery >= 7
            ? 'day_7'
            : row.daysSinceDelivery >= 2
              ? 'day_2'
              : 'delivered';
        const res = await sendActivationReminder({
          supabase,
          context,
          cadence,
          orderId: row.orderId,
          orderItemId: row.orderItemId,
          orderNumber: row.orderNumber || row.orderId.slice(0, 8),
          customerId: row.customerId,
          customerEmail: row.customerEmail,
          customerName: row.customerName,
          deviceLabel: row.deviceLabel,
        });
        if (res.sent) summary.activationRemindersSent++;
        continue;
      }

      if (
        row.stage === 'pending_inspection' &&
        row.policyId &&
        row.policyStatus?.toLowerCase() === 'active' &&
        row.inspectionLink
      ) {
        const canRemindForInspection = !row.orderId || row.orderDelivered;
        const elapsedDays = row.orderId
          ? row.daysSinceDelivery !== null &&
            row.daysSincePolicyCreated !== null
            ? Math.min(row.daysSinceDelivery, row.daysSincePolicyCreated)
            : row.daysSinceDelivery
          : row.daysSincePolicyCreated;
        if (
          canRemindForInspection &&
          elapsedDays !== null &&
          elapsedDays >= 2
        ) {
          const cadenceKey = elapsedDays >= 5 ? 'd5' : 'd2';
          const res = await sendInspectionStatusNotification({
            supabase,
            context,
            policyId: row.policyId,
            orderId: row.orderId,
            mode: row.inspectionStatus === 'failed' ? 'retake' : 'pending',
            cadenceKey,
            customerId: row.customerId,
            customerEmail: row.customerEmail,
            customerName: row.customerName,
            policyNumber: row.policyNumber || 'Active Policy',
            deviceLabel: row.deviceLabel,
            inspectionUrl: row.inspectionLink,
          });
          if (res.sent) summary.inspectionRemindersSent++;
        }
      }

      if (
        row.policyId &&
        row.policyStatus?.toLowerCase() === 'active' &&
        row.policyExpiryDate &&
        row.daysRemaining !== null
      ) {
        const expDays = Math.ceil(
          (Date.parse(row.policyExpiryDate) - now.getTime()) / MS_PER_DAY
        );
        const cadence = expDays <= 7 ? 'd7' : 'd30';
        const res = await sendTargetedExpiryReminder({
          supabase,
          context,
          policyId: row.policyId,
          orderId: row.orderId,
          cadence,
          customerId: row.customerId,
          customerEmail: row.customerEmail,
          customerName: row.customerName,
          policyNumber: row.policyNumber || 'Active Policy',
          deviceLabel: row.deviceLabel,
          expiryDate: row.policyExpiryDate,
          daysRemaining: Math.max(0, expDays),
        });
        if (res.sent) summary.expiryRemindersSent++;
      }
    }
  }

  return summary;
}
