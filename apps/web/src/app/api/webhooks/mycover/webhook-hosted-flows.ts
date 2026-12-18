import { normalizeInsuranceFlowUrl } from '@baci/shared/insurance';
import type { SupabaseClient } from '@supabase/supabase-js';
import { maybeNotifyActivateProtection } from '@/lib/insurance/notify-activate-protection';
import type { MyCoverWebhookPayload } from '@/schemas/mycover-webhook';
import {
  getCertificateUrl,
  getExplicitPolicyId,
  getPolicyExpiryDate,
  getPolicyNumber,
  getPolicyStartDate,
} from './webhook-policy-lookups';
import type {
  MyCoverPolicyInspectionState,
  MyCoverPolicyLookup,
  MyCoverWebhookData,
} from './webhook-types';

// Single source of truth for the MyCover hosted-flow allowlist (web + mobile +
// webhooks), so a future subdomain change can't silently diverge here.
export const normalizeMyCoverHostedLink = normalizeInsuranceFlowUrl;

export function getHostedFlowLinks(data: MyCoverWebhookData): {
  claim_link?: string;
  inspection_link?: string;
} {
  const links: { claim_link?: string; inspection_link?: string } = {};
  const claimLink = normalizeMyCoverHostedLink(data.sdk?.claim_link);
  const inspectionLink = normalizeMyCoverHostedLink(data.sdk?.inspection_link);
  if (claimLink) links.claim_link = claimLink;
  if (inspectionLink) links.inspection_link = inspectionLink;
  return links;
}

export async function getCurrentPolicyInspectionState(
  supabase: SupabaseClient,
  lookup: MyCoverPolicyLookup
): Promise<MyCoverPolicyInspectionState | null> {
  const { data, error } = await supabase
    .from('order_insurance_policies')
    .select(
      'status, inspection_status, inspection_link, policy_expiry_date, last_renewal_status, last_renewal_request_id'
    )
    .eq(lookup.column, lookup.value)
    .maybeSingle<MyCoverPolicyInspectionState>();

  if (error) {
    console.error('[MyCover Webhook] Failed to load inspection state:', error);
    throw error;
  }

  return data ?? null;
}

export function isPastPolicyExpiryDate(
  expiryDate: string | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!expiryDate) return false;
  const parsedMs = Date.parse(expiryDate);
  return !Number.isNaN(parsedMs) && parsedMs <= nowMs;
}

export function isSamePolicyExpiryDate(
  currentExpiry: string | null | undefined,
  nextExpiry: string | null | undefined
): boolean {
  const current = currentExpiry?.trim();
  const next = nextExpiry?.trim();
  if (!current || !next) return false;
  if (current === next) return true;
  const currentMs = Date.parse(current);
  const nextMs = Date.parse(next);
  return (
    !Number.isNaN(currentMs) && !Number.isNaN(nextMs) && currentMs === nextMs
  );
}

export function isTerminalPolicyStatus(
  status: string | null | undefined
): boolean {
  const normalized = status?.trim().toLowerCase();
  return normalized === 'expired' || normalized === 'cancelled';
}

export function isAdvancingRenewalExpiry(
  currentExpiry: string | null | undefined,
  nextExpiry: string | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!nextExpiry || isPastPolicyExpiryDate(nextExpiry, nowMs)) {
    return false;
  }
  const nextMs = Date.parse(nextExpiry);
  if (Number.isNaN(nextMs)) {
    return false;
  }
  if (!currentExpiry) {
    return true;
  }
  const currentMs = Date.parse(currentExpiry);
  if (Number.isNaN(currentMs)) {
    return true;
  }
  return nextMs > currentMs;
}

export async function notifyActivateProtectionIfDelivered(orderId: string) {
  try {
    await maybeNotifyActivateProtection(orderId);
  } catch (error) {
    console.error(
      '[MyCover Webhook] Failed to check activation reminder after hosted link update:',
      error
    );
  }
}

export function buildPolicyUpdatedPayload(
  data: MyCoverWebhookData,
  hostedFlowLinks: { claim_link?: string; inspection_link?: string },
  currentState: MyCoverPolicyInspectionState | null
): Record<string, unknown> {
  const update: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
    ...hostedFlowUpdateColumns(hostedFlowLinks, currentState),
  };
  const certificateUrl = getCertificateUrl(data);
  const policyNumber = getPolicyNumber(data);
  const expiryDate = getPolicyExpiryDate(data);
  if (certificateUrl) update.certificate_url = certificateUrl;
  if (policyNumber) update.mycover_policy_number = policyNumber;
  if (expiryDate) {
    update.policy_expiry_date = expiryDate;
    if (
      !isPastPolicyExpiryDate(expiryDate) &&
      !isTerminalPolicyStatus(currentState?.status) &&
      !isSamePolicyExpiryDate(currentState?.policy_expiry_date, expiryDate)
    ) {
      update.expiry_reminder_sent_at = null;
    }
  }
  return update;
}

export function buildPolicyRenewalUpdatePayload(
  hostedFlowLinks: { claim_link?: string; inspection_link?: string },
  currentState: MyCoverPolicyInspectionState | null,
  renewalExpiry: string | null | undefined,
  nextStatus: 'active' | 'expired',
  options: { completePendingRenewal?: boolean } = {}
): Record<string, unknown> {
  const regressesActiveExpiry =
    nextStatus === 'active' &&
    currentState?.status?.trim().toLowerCase() === 'active' &&
    Boolean(currentState?.policy_expiry_date) &&
    Boolean(renewalExpiry) &&
    !isSamePolicyExpiryDate(currentState?.policy_expiry_date, renewalExpiry) &&
    !isAdvancingRenewalExpiry(currentState?.policy_expiry_date, renewalExpiry);
  const shouldClearExpiryReminder =
    nextStatus === 'active' &&
    !regressesActiveExpiry &&
    !(
      currentState?.status?.trim().toLowerCase() === 'active' &&
      isSamePolicyExpiryDate(currentState?.policy_expiry_date, renewalExpiry)
    );
  return {
    ...(!regressesActiveExpiry ? { policy_expiry_date: renewalExpiry } : {}),
    status: nextStatus,
    ...(options.completePendingRenewal && nextStatus === 'active'
      ? { last_renewal_status: 'completed', last_renewal_request_id: null }
      : {}),
    ...(shouldClearExpiryReminder ? { expiry_reminder_sent_at: null } : {}),
    updated_at: new Date().toISOString(),
    ...hostedFlowUpdateColumns(hostedFlowLinks, currentState),
  };
}

export function buildPolicyPurchaseUpdatePayload(
  data: MyCoverWebhookData,
  hostedFlowLinks: { claim_link?: string; inspection_link?: string },
  currentState: MyCoverPolicyInspectionState | null,
  expiryDate: string | null | undefined,
  nextStatus: 'active' | 'expired',
  event: MyCoverWebhookPayload['event']
): Record<string, unknown> {
  const resolvedPolicyId =
    getExplicitPolicyId(data) ??
    (event !== 'purchase.successful' ? data.id : undefined);
  const resolvedPurchaseId =
    data.purchase_id ?? (event === 'purchase.successful' ? data.id : undefined);
  const customerId = data.essential?.customer_id || data.customer_id;
  const shouldClearExpiryReminder =
    nextStatus === 'active' &&
    !(
      currentState?.status?.trim().toLowerCase() === 'active' &&
      isSamePolicyExpiryDate(currentState?.policy_expiry_date, expiryDate)
    );

  const updatePayload: Record<string, unknown> = {
    mycover_policy_number: getPolicyNumber(data),
    policy_start_date: getPolicyStartDate(data),
    policy_expiry_date: expiryDate,
    certificate_url: getCertificateUrl(data),
    status: nextStatus,
    activation_failure_reason: null,
    updated_at: new Date().toISOString(),
    ...(shouldClearExpiryReminder ? { expiry_reminder_sent_at: null } : {}),
    ...hostedFlowUpdateColumns(hostedFlowLinks, currentState),
  };
  if (resolvedPolicyId) updatePayload.mycover_policy_id = resolvedPolicyId;
  if (resolvedPurchaseId) {
    updatePayload.mycover_purchase_id = resolvedPurchaseId;
  }
  if (customerId) updatePayload.mycover_customer_id = customerId;
  return updatePayload;
}

export function shouldResetInspectionToPending(
  hostedFlowLinks: { inspection_link?: string },
  currentState: MyCoverPolicyInspectionState | null
) {
  if (!hostedFlowLinks.inspection_link) return false;

  // Never reopen an already-completed inspection: a later policy.updated /
  // certificate-regeneration webhook that rotates the hosted URL must not flip a
  // completed policy back to pending (which would re-queue activation reminders).
  if (currentState?.inspection_status?.trim().toLowerCase() === 'completed') {
    return false;
  }

  const currentInspectionLink = currentState?.inspection_link?.trim() ?? null;

  // MyCover can replay purchase/policy detail updates with the same hosted
  // inspection URL. Only re-arm the activation reminder when a new URL appears
  // or the policy previously had no URL; otherwise one-time reminders can be
  // sent repeatedly while the inspection remains pending.
  return currentInspectionLink !== hostedFlowLinks.inspection_link;
}

export function hostedFlowUpdateColumns(
  hostedFlowLinks: { claim_link?: string; inspection_link?: string },
  currentState: MyCoverPolicyInspectionState | null
) {
  return {
    ...hostedFlowLinks,
    ...(shouldResetInspectionToPending(hostedFlowLinks, currentState)
      ? {
          activation_reminder_sent_at: null,
          inspection_status: 'pending',
        }
      : {}),
  };
}
