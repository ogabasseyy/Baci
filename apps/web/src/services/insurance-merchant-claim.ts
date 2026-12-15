import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import {
  buildMerchantReservationInsert,
  buildMerchantRetryReference,
  buildReclaimedMerchantRowPatch,
  buildStaleMerchantReclaimPatch,
} from './insurance-merchant-row';
import {
  type BaseMerchantPolicyRow,
  type MerchantPurchaseItemResult,
  markMerchantClaimFailed,
} from './insurance-purchase-persistence';

export { resumeExistingMerchantPurchase } from './insurance-merchant-resume';
export { markMerchantClaimFailed };

const STALE_MERCHANT_RESERVATION_MS = 2 * 60 * 1000;

export type MerchantClaimSlotResult =
  | { claimed: true; referenceId: string }
  | {
      claimed: false;
      resumeRequestId: string;
      existingReferenceId: string;
    }
  | { claimed: false; result: MerchantPurchaseItemResult };

function rejectClaim(
  itemId: string,
  error: string,
  extra?: Partial<MerchantPurchaseItemResult>
): MerchantClaimSlotResult {
  return {
    claimed: false,
    result: { success: false, error, itemId, ...extra },
  };
}

function logAndReject(
  message: string,
  error: unknown,
  orderId: string,
  itemId: string,
  userMessage: string
): MerchantClaimSlotResult {
  logger.error({ message, error, orderId, itemId });
  return rejectClaim(itemId, userMessage);
}

/**
 * Reserves the per-item (and legacy order-level) active/processing insurance
 * slot before calling MyCover so an already customer-activated or concurrently
 * claimed item never triggers a duplicate provider purchase.
 */
export async function claimMerchantInsuranceSlot({
  supabase,
  basePolicyRow,
  orderId,
  itemId,
  insuredValue,
}: {
  supabase: SupabaseClient;
  basePolicyRow: BaseMerchantPolicyRow;
  orderId: string;
  itemId: string;
  insuredValue: number;
}): Promise<MerchantClaimSlotResult> {
  const { data: legacyPolicies, error: legacyError } = await supabase
    .from('order_insurance_policies')
    .select('id, status, mycover_policy_number')
    .eq('order_id', orderId)
    .eq('merchant_id', basePolicyRow.merchant_id)
    .is('order_item_id', null)
    .in('status', ['active', 'processing'])
    .limit(1);

  if (legacyError) {
    return logAndReject(
      'Failed to check legacy order-level insurance policies',
      legacyError,
      orderId,
      itemId,
      'Could not verify existing insurance coverage for this order.'
    );
  }

  const legacyRow = Array.isArray(legacyPolicies) ? legacyPolicies[0] : null;
  if (legacyRow) {
    return rejectClaim(
      itemId,
      'Insurance is already active or processing for this order.',
      { policyNumber: legacyRow.mycover_policy_number ?? undefined }
    );
  }

  const premiumAmount = Math.round(insuredValue * 0.05 * 100) / 100;
  const { data: failedRows, error: failedError } = await supabase
    .from('order_insurance_policies')
    .select('id, status')
    .eq('order_id', orderId)
    .eq('order_item_id', itemId)
    .eq('merchant_id', basePolicyRow.merchant_id)
    .eq('source', 'merchant_confirm')
    .eq('status', 'failed')
    .limit(1);

  if (failedError) {
    return logAndReject(
      'Failed to check prior failed insurance attempts for item',
      failedError,
      orderId,
      itemId,
      'Could not verify previous insurance attempts for this item.'
    );
  }

  const failedRow = (Array.isArray(failedRows) ? failedRows : []).find(
    (row) => row.status === 'failed'
  );
  let insertReferenceId = basePolicyRow.mycover_reference_id;
  let claimError: { code?: string; message?: string } | null = null;

  if (failedRow) {
    const retryRef = buildMerchantRetryReference(
      basePolicyRow.mycover_reference_id
    );
    insertReferenceId = retryRef;
    const { data: reclaimed, error: reclaimError } = await supabase
      .from('order_insurance_policies')
      .update(
        buildReclaimedMerchantRowPatch(basePolicyRow, retryRef, premiumAmount)
      )
      .eq('id', failedRow.id)
      .eq('merchant_id', basePolicyRow.merchant_id)
      .eq('source', 'merchant_confirm')
      .eq('status', 'failed')
      .select('id');
    if (!reclaimError && Array.isArray(reclaimed) && reclaimed.length > 0) {
      return { claimed: true, referenceId: retryRef };
    }
    if (reclaimError) {
      claimError = reclaimError;
    }
  }

  if (!claimError) {
    const { error: insertError } = await supabase
      .from('order_insurance_policies')
      .insert(
        buildMerchantReservationInsert(
          basePolicyRow,
          insertReferenceId,
          premiumAmount
        )
      );
    if (!insertError) {
      return { claimed: true, referenceId: insertReferenceId };
    }
    claimError = insertError;
  }

  if (claimError.code === '23505') {
    const { data: existingRows } = await supabase
      .from('order_insurance_policies')
      .select(
        'id, source, status, mycover_policy_id, mycover_policy_number, mycover_request_id, mycover_reference_id, mycover_provider_reference_id, updated_at, created_at'
      )
      .eq('order_id', orderId)
      .eq('order_item_id', itemId)
      .eq('merchant_id', basePolicyRow.merchant_id)
      .in('status', ['active', 'processing'])
      .limit(1);

    const existing = Array.isArray(existingRows) ? existingRows[0] : null;
    const resumableRequestId = existing?.mycover_request_id?.trim();
    if (
      existing?.source === 'merchant_confirm' &&
      resumableRequestId &&
      (existing.status === 'processing' ||
        (existing.status === 'active' && !existing.mycover_policy_id))
    ) {
      return {
        claimed: false,
        resumeRequestId: resumableRequestId,
        existingReferenceId:
          existing.mycover_reference_id?.trim() ||
          basePolicyRow.mycover_reference_id,
      };
    }

    const lastTouchedMs = Date.parse(
      existing?.updated_at ?? existing?.created_at ?? ''
    );
    const isStaleMerchantReservation =
      existing?.source === 'merchant_confirm' &&
      existing.status === 'processing' &&
      !resumableRequestId &&
      !existing.mycover_policy_id?.trim() &&
      !existing.mycover_provider_reference_id?.trim() &&
      !Number.isNaN(lastTouchedMs) &&
      Date.now() - lastTouchedMs >= STALE_MERCHANT_RESERVATION_MS;

    if (isStaleMerchantReservation) {
      const reclaimRef =
        existing.mycover_reference_id?.trim() ||
        basePolicyRow.mycover_reference_id;
      const { data: reclaimed, error: reclaimError } = await supabase
        .from('order_insurance_policies')
        .update(
          buildStaleMerchantReclaimPatch(
            basePolicyRow,
            reclaimRef,
            premiumAmount
          )
        )
        .eq('id', existing.id)
        .eq('merchant_id', basePolicyRow.merchant_id)
        .eq('source', 'merchant_confirm')
        .eq('status', 'processing')
        .is('mycover_request_id', null)
        .is('mycover_provider_reference_id', null)
        .is('mycover_policy_id', null)
        .select('id');
      if (!reclaimError && Array.isArray(reclaimed) && reclaimed.length > 0) {
        return { claimed: true, referenceId: reclaimRef };
      }
    }

    if (existing?.status === 'active') {
      return rejectClaim(itemId, 'Insurance is already active for this item.', {
        policyNumber: existing.mycover_policy_number ?? undefined,
      });
    }

    return rejectClaim(
      itemId,
      'Insurance activation or purchase is already in progress for this item.',
      { status: 'processing', requestId: resumableRequestId ?? null }
    );
  }

  return logAndReject(
    'Failed to reserve insurance slot before merchant purchase',
    claimError,
    orderId,
    itemId,
    'Could not reserve insurance slot before purchase.'
  );
}
