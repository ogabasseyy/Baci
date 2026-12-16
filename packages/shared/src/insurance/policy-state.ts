import { isTerminalClaimStatusToken } from './claim-status';
import { normalizeInsuranceFlowUrl } from './link-safety';

export type InsurancePolicyUiState =
  | 'awaiting_delivery'
  | 'ready_to_activate'
  | 'activating'
  | 'activation_failed'
  | 'inspection_required'
  | 'activation_pending'
  | 'active_claimable'
  | 'claim_in_progress'
  | 'claim_closed'
  | 'expired';

export interface InsurancePolicyStateInput {
  hasPolicy?: boolean;
  policyStatus?: string | null;
  policyExpiryDate?: string | null;
  orderDelivered?: boolean;
  claimStatus?: string | null;
  claimStage?: string | null;
  claimProgress?: string | null;
  claimComment?: string | null;
  claimLink?: string | null;
  inspectionLink?: string | null;
  inspectionStatus?: string | null;
  now?: Date;
}

export interface ResolvedInsurancePolicyState {
  state: InsurancePolicyUiState;
  claimUrl: string | null;
  inspectionUrl: string | null;
}

const INSURANCE_POLICY_STATE_LABELS: Record<InsurancePolicyUiState, string> = {
  awaiting_delivery: 'Awaiting Delivery',
  ready_to_activate: 'Ready to Activate',
  activating: 'Activating',
  activation_failed: 'Activation Failed',
  inspection_required: 'Inspection Required',
  activation_pending: 'Activation Pending',
  active_claimable: 'Protected',
  claim_in_progress: 'Claim In Progress',
  claim_closed: 'Claim Closed',
  expired: 'Expired',
};

export function getInsurancePolicyStateLabel(
  state: InsurancePolicyUiState
): string {
  return INSURANCE_POLICY_STATE_LABELS[state];
}

function hasInProgressClaim(input: InsurancePolicyStateInput): boolean {
  const token = input.claimStatus?.trim().toLowerCase();
  const hasDetail =
    Boolean(input.claimStage?.trim()) ||
    Boolean(input.claimProgress?.trim()) ||
    Boolean(input.claimComment?.trim());

  if (hasDetail) {
    return true;
  }

  return Boolean(token && token !== 'none' && token !== 'pending');
}

export function resolveInsurancePolicyState(
  input: InsurancePolicyStateInput
): ResolvedInsurancePolicyState {
  const claimUrl = normalizeInsuranceFlowUrl(input.claimLink);
  const inspectionUrl = normalizeInsuranceFlowUrl(input.inspectionLink);
  const policyStatus = input.policyStatus?.trim().toLowerCase();
  const nowMs = (input.now ?? new Date()).getTime();
  const parsedExpiryMs = input.policyExpiryDate
    ? Date.parse(input.policyExpiryDate)
    : Number.NaN;
  const isExpiredByDate =
    !Number.isNaN(parsedExpiryMs) && parsedExpiryMs <= nowMs;

  if (isTerminalClaimStatusToken(input.claimStatus)) {
    return { state: 'claim_closed', claimUrl, inspectionUrl };
  }

  if (hasInProgressClaim(input)) {
    return { state: 'claim_in_progress', claimUrl, inspectionUrl };
  }

  if (input.hasPolicy === false) {
    return {
      state: input.orderDelivered ? 'ready_to_activate' : 'awaiting_delivery',
      claimUrl,
      inspectionUrl,
    };
  }

  if (
    policyStatus === 'expired' ||
    policyStatus === 'cancelled' ||
    isExpiredByDate
  ) {
    return { state: 'expired', claimUrl, inspectionUrl };
  }

  if (policyStatus === 'failed') {
    return {
      state: input.orderDelivered ? 'activation_failed' : 'awaiting_delivery',
      claimUrl,
      inspectionUrl,
    };
  }

  if (policyStatus === 'processing') {
    return { state: 'activating', claimUrl, inspectionUrl };
  }

  const inspectionStatus = input.inspectionStatus?.trim().toLowerCase();
  const hasRawInspectionLink =
    typeof input.inspectionLink === 'string' &&
    input.inspectionLink.trim().length > 0;
  const inspectionPending =
    inspectionStatus !== 'completed' &&
    (hasRawInspectionLink ||
      inspectionStatus === 'failed' ||
      (inspectionStatus === 'pending' && claimUrl === null));

  if (inspectionPending) {
    if (!input.orderDelivered) {
      return { state: 'awaiting_delivery', claimUrl, inspectionUrl };
    }
    if (!inspectionUrl) {
      return { state: 'activation_pending', claimUrl, inspectionUrl };
    }
    return { state: 'inspection_required', claimUrl, inspectionUrl };
  }

  return { state: 'active_claimable', claimUrl, inspectionUrl };
}

/**
 * Returns true when a policy can open the claim flow:
 * - Any `active` / `claimed` / `expired` policy with an ongoing nonterminal
 *   claim in progress (so open claims can continue even after coverage ends), OR
 * - An unexpired `active` policy ready to initiate a new claim.
 */
export function isInsurancePolicyClaimable(
  input: InsurancePolicyStateInput
): boolean {
  if (input.hasPolicy === false) {
    return false;
  }

  const normalizedStatus = input.policyStatus?.trim().toLowerCase();
  const resolved = resolveInsurancePolicyState(input);
  if (resolved.state === 'claim_in_progress') {
    return (
      normalizedStatus === 'active' ||
      normalizedStatus === 'claimed' ||
      normalizedStatus === 'expired'
    );
  }

  if (normalizedStatus !== 'active') {
    return false;
  }

  const nowMs = (input.now ?? new Date()).getTime();
  if (input.policyExpiryDate) {
    const expiryMs = Date.parse(input.policyExpiryDate);
    if (!Number.isNaN(expiryMs) && expiryMs <= nowMs) {
      return false;
    }
  }

  return resolved.state === 'active_claimable';
}

export const ASSURANCE_EXPIRY_REMINDER_WINDOW_DAYS = 30;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Returns remaining days (0..windowDays) when an expiry timestamp is within
 * `[now, now + windowDays]`, or `null` when invalid, already expired, or
 * outside the warning window.
 */
export function getAssuranceExpiringDaysRemaining(
  policyExpiryDate: string | null | undefined,
  windowDays: number = ASSURANCE_EXPIRY_REMINDER_WINDOW_DAYS,
  now: Date = new Date()
): number | null {
  if (!policyExpiryDate) return null;
  const expiryMs = Date.parse(policyExpiryDate);
  if (Number.isNaN(expiryMs)) return null;

  const diffMs = expiryMs - now.getTime();
  if (diffMs < 0) return null;

  const daysRemaining = Math.ceil(diffMs / MS_PER_DAY);
  return daysRemaining <= windowDays ? daysRemaining : null;
}
