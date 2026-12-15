import { isTerminalClaimStatusToken } from '@baci/shared/insurance';
import { notifyCustomerWithStore } from '@/lib/expo-push-core';
import { activateProtectionMessage } from '@/lib/expo-push-messages';
import type { GiglNotificationRpcClient } from '@/lib/gigl-notification-worker-client';
import { createGiglNotificationPushStore } from './gigl-notification-push-store';

const DELIVERED_SHIPPING_STATUSES = new Set(['delivered', 'completed']);

interface ActivationCandidates {
  order_number: string;
  customer_id: string | null;
  shipping_status: string | null;
  payment_status?: string | null;
  order_activation_reminder_sent_at?: string | null;
  has_assured_items?: boolean;
  has_active_or_processing_policy?: boolean;
  customer_user_id: string | null;
  policies: { id: string; status: string; claim_status: string | null }[];
}

async function claimDeliveredReminderTargets(
  client: GiglNotificationRpcClient,
  base: { p_id: string; p_worker_id: string },
  candidates: ActivationCandidates
): Promise<{ claimed: boolean; releasePolicyIds: string[] } | null> {
  const eligible = candidates.policies.filter(
    (policy) =>
      policy.status === 'active' &&
      !isTerminalClaimStatusToken(policy.claim_status)
  );
  if (eligible.length > 0) {
    const claimedIds: string[] = [];
    for (const policy of eligible) {
      const { data: claimed, error: claimError } = await client.rpc(
        'gigl_worker_claim_activation_reminder',
        { ...base, p_policy_id: policy.id }
      );
      if (claimError) {
        console.error('[ActivateProtection] claim update failed:', claimError);
        continue;
      }
      if (claimed === true) claimedIds.push(policy.id);
    }
    return claimedIds.length > 0
      ? { claimed: true, releasePolicyIds: claimedIds }
      : null;
  }

  const deferredEligible =
    String(candidates.payment_status ?? '').toLowerCase() === 'paid' &&
    candidates.has_assured_items === true &&
    candidates.has_active_or_processing_policy !== true &&
    !candidates.order_activation_reminder_sent_at;
  if (!deferredEligible) {
    return null;
  }

  const { data: orderClaimed, error: orderClaimError } = await client.rpc(
    'gigl_worker_claim_activation_reminder',
    { ...base, p_policy_id: null }
  );
  if (orderClaimError) {
    console.error('[ActivateProtection] order claim failed:', orderClaimError);
    return null;
  }
  return orderClaimed === true ? { claimed: true, releasePolicyIds: [] } : null;
}

/**
 * Lease-bound twin of `maybeNotifyActivateProtection` for the GIGL delivered
 * customer notification: same eligibility, same atomic reminder claim, same
 * release-on-undelivered rule, including Option B deferred-activation orders,
 * with every read and write going through the leased notification wrappers.
 */
export async function notifyGiglDeliveredProtection(
  client: GiglNotificationRpcClient,
  lease: { notificationId: string; workerId: string },
  merchantId: string,
  orderId: string
): Promise<void> {
  const base = { p_id: lease.notificationId, p_worker_id: lease.workerId };
  const { data, error } = await client.rpc(
    'gigl_worker_notification_activation_candidates',
    base
  );
  if (error) {
    console.error('[ActivateProtection] candidate lookup failed:', error);
    return;
  }
  const candidates = data as ActivationCandidates | null;
  if (
    !candidates?.customer_id ||
    !candidates.customer_user_id ||
    !DELIVERED_SHIPPING_STATUSES.has(String(candidates.shipping_status))
  ) {
    return;
  }

  const target = await claimDeliveredReminderTargets(client, base, candidates);
  if (!target?.claimed) return;

  const release = async (message: string) => {
    const { error: releaseError } = await client.rpc(
      'gigl_worker_release_activation_reminders',
      { ...base, p_policy_ids: target.releasePolicyIds }
    );
    if (releaseError) console.error(message, releaseError);
  };

  const message = activateProtectionMessage(orderId, candidates.order_number);
  try {
    const result = await notifyCustomerWithStore(
      createGiglNotificationPushStore(client, lease),
      candidates.customer_user_id,
      message.title,
      message.body,
      message.data,
      'orders',
      { merchantId }
    );
    if (result.sent === 0) {
      await release(
        '[ActivateProtection] failed to release undelivered reminder claim:'
      );
    }
  } catch (sendError) {
    console.error('[ActivateProtection] push send failed:', sendError);
    await release(
      '[ActivateProtection] failed to release failed reminder claim:'
    );
  }
}
