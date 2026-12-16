import {
  ASSURANCE_EXPIRY_REMINDER_WINDOW_DAYS,
  getAssuranceExpiringDaysRemaining,
  isTerminalClaimStatusToken,
} from '@baci/shared/insurance';

export type AssuranceLifecycleStage =
  | 'needs_activation'
  | 'in_transit'
  | 'pending_inspection'
  | 'active_claims'
  | 'expiring_soon'
  | 'active_protected'
  | 'needs_attention'
  | 'expired';

export type AssuranceEdgeFlag =
  | 'refunded_with_active_policy'
  | 'stale_unactivated_14d'
  | 'failed_activation'
  | 'inspection_retake_needed'
  | 'processing_stuck';

export interface AssuranceReminderChip {
  id: string;
  eventType: string;
  channel: string;
  status: string;
  createdAt: string;
}

export interface AssuranceLifecycleRow {
  rowKey: string;
  policyId: string | null;
  orderId: string | null;
  orderItemId: string | null;
  orderNumber: string | null;
  customerId: string | null;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  deviceLabel: string;
  policyNumber: string | null;
  policyStatus: string | null;
  inspectionStatus: string | null;
  inspectionLink: string | null;
  claimStatus: string | null;
  claimStage: string | null;
  claimLink: string | null;
  certificateUrl: string | null;
  policyExpiryDate: string | null;
  daysRemaining: number | null;
  orderDelivered: boolean;
  deliveredAt: string | null;
  daysSinceDelivery: number | null;
  daysSincePolicyCreated: number | null;
  failureReason: string | null;
  source: string;
  stage: AssuranceLifecycleStage;
  edgeFlags: AssuranceEdgeFlag[];
  reminders: AssuranceReminderChip[];
}

export interface AssuranceLifecycleKpis {
  needsActivation: number;
  pendingInspection: number;
  activeClaims: number;
  expiringSoon: number;
  activePolicies: number;
  inTransit: number;
  needsAttention: number;
}

export interface AssuranceLifecycleSnapshot {
  kpis: AssuranceLifecycleKpis;
  rows: AssuranceLifecycleRow[];
}

export interface PolicyQueryRow {
  id: string;
  order_id: string | null;
  order_item_id: string | null;
  customer_id: string | null;
  customer_name: string | null;
  customer_email: string | null;
  customer_phone: string | null;
  mycover_policy_number: string | null;
  status: string | null;
  inspection_status: string | null;
  inspection_link: string | null;
  claim_status: string | null;
  claim_stage: string | null;
  claim_link: string | null;
  certificate_url: string | null;
  policy_expiry_date: string | null;
  activation_failure_reason: string | null;
  source: string;
  items_insured: unknown;
  created_at: string | null;
}

export interface OrderJoinRow {
  id: string;
  order_number: string | null;
  customer_id: string | null;
  customer_name: string | null;
  customer_email: string | null;
  customer_phone: string | null;
  payment_status: string | null;
  shipping_status: string | null;
  delivered_at: string | null;
  created_at: string | null;
}

export function formatAssuranceDeviceLabel(itemsInsured: unknown): string {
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

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function daysBetween(
  later: Date,
  earlierIso: string | null
): number | null {
  if (!earlierIso) return null;
  const ms = Date.parse(earlierIso);
  if (Number.isNaN(ms)) return null;
  return Math.max(0, Math.floor((later.getTime() - ms) / MS_PER_DAY));
}

export function classifyPolicyRow(
  policy: PolicyQueryRow,
  order: OrderJoinRow | undefined,
  now: Date
): {
  stage: AssuranceLifecycleStage;
  edgeFlags: AssuranceEdgeFlag[];
  daysRemaining: number | null;
} {
  const edgeFlags: AssuranceEdgeFlag[] = [];
  const pStatus = (policy.status ?? '').toLowerCase();
  const inspStatus = (policy.inspection_status ?? '').toLowerCase();
  const payStatus = (order?.payment_status ?? '').toLowerCase();
  const shipStatus = (order?.shipping_status ?? '').toLowerCase();

  if (
    (payStatus === 'refunded' || shipStatus === 'cancelled') &&
    (pStatus === 'active' || pStatus === 'processing')
  ) {
    edgeFlags.push('refunded_with_active_policy');
  }
  if (pStatus === 'failed') edgeFlags.push('failed_activation');
  if (
    inspStatus === 'failed' &&
    pStatus !== 'expired' &&
    pStatus !== 'cancelled'
  ) {
    edgeFlags.push('inspection_retake_needed');
  }
  if (
    pStatus === 'processing' &&
    (daysBetween(now, policy.created_at) ?? 0) >= 1
  ) {
    edgeFlags.push('processing_stuck');
  }

  const daysRemaining = getAssuranceExpiringDaysRemaining(
    policy.policy_expiry_date,
    ASSURANCE_EXPIRY_REMINDER_WINDOW_DAYS,
    now
  );
  const hasOpenClaim =
    Boolean(policy.claim_status) &&
    !isTerminalClaimStatusToken(policy.claim_status);

  let stage: AssuranceLifecycleStage = 'active_protected';
  if (pStatus === 'expired' || pStatus === 'cancelled') {
    stage = hasOpenClaim ? 'active_claims' : 'expired';
  } else if (
    pStatus === 'failed' ||
    pStatus === 'processing' ||
    edgeFlags.length > 0
  ) {
    stage = hasOpenClaim
      ? 'active_claims'
      : inspStatus === 'failed'
        ? 'pending_inspection'
        : 'needs_attention';
  } else if (hasOpenClaim) {
    stage = 'active_claims';
  } else if (inspStatus === 'pending') {
    stage = 'pending_inspection';
  } else if (daysRemaining !== null) {
    stage = 'expiring_soon';
  }

  return { stage, edgeFlags, daysRemaining };
}

/** Fetches all rows in bounded pages to avoid silent truncation past default limits. */
export async function fetchAllPages<T>(
  fetchPage: (
    from: number,
    to: number
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  pageSize = 500,
  maxPages = 40
): Promise<T[]> {
  const results: T[] = [];
  for (let page = 0; page < maxPages; page++) {
    const from = page * pageSize;
    const to = from + pageSize - 1;
    const { data, error } = await fetchPage(from, to);
    if (error) throw new Error(error.message);
    const batch = data ?? [];
    results.push(...batch);
    if (batch.length < pageSize) break;
  }
  return results;
}
