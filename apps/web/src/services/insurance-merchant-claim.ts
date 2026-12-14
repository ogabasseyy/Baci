import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import type { createMyCoverClient } from '@/lib/mycover';
import { pollRequestOnceOrTwice } from './insurance-activation-provider';
import {
  type BaseMerchantPolicyRow,
  type MerchantPurchaseItemResult,
  persistActiveMerchantPolicy,
} from './insurance-purchase-persistence';

const STALE_MERCHANT_RESERVATION_MS = 2 * 60 * 1000;

export type MerchantClaimSlotResult =
  | { claimed: true; referenceId: string }
  | {
      claimed: false;
      resumeRequestId: string;
      existingReferenceId: string;
    }
  | { claimed: false; result: MerchantPurchaseItemResult };

/**
 * Reserves the per-item (and legacy order-level) active/processing insurance
 * slot before calling MyCover so an already customer-activated or concurrently
 * claimed item never triggers a duplicate provider purchase.
 */
export async function claimMerchantInsuranceSlot(params: {
  supabase: SupabaseClient;
  basePolicyRow: BaseMerchantPolicyRow;
  orderId: string;
  itemId: string;
  insuredValue: number;
}): Promise<MerchantClaimSlotResult> {
  const { supabase, basePolicyRow, orderId, itemId, insuredValue } = params;

  const { data: legacyPolicies, error: legacyError } = await supabase
    .from('order_insurance_policies')
    .select('id, status, mycover_policy_number')
    .eq('order_id', orderId)
    .eq('merchant_id', basePolicyRow.merchant_id)
    .is('order_item_id', null)
    .in('status', ['active', 'processing'])
    .limit(1);

  if (legacyError) {
    logger.error({
      message: 'Failed to check legacy order-level insurance policies',
      error: legacyError,
      orderId,
      itemId,
    });
    return {
      claimed: false,
      result: {
        success: false,
        error: 'Could not verify existing insurance coverage for this order.',
        itemId,
      },
    };
  }

  const legacyRow = Array.isArray(legacyPolicies) ? legacyPolicies[0] : null;
  if (legacyRow) {
    return {
      claimed: false,
      result: {
        success: false,
        error: 'Insurance is already active or processing for this order.',
        policyNumber: legacyRow.mycover_policy_number ?? undefined,
        itemId,
      },
    };
  }

  const premiumAmount = Math.round(insuredValue * 0.05 * 100) / 100;
  const { error: claimError } = await supabase
    .from('order_insurance_policies')
    .insert({
      ...basePolicyRow,
      mycover_policy_id: null,
      premium_amount: premiumAmount,
      status: 'processing',
      inspection_status: 'pending',
      activation_failure_reason: null,
    });

  if (!claimError) {
    return { claimed: true, referenceId: basePolicyRow.mycover_reference_id };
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
        .update({
          updated_at: new Date().toISOString(),
          items_insured: basePolicyRow.items_insured,
          mycover_product_id: basePolicyRow.mycover_product_id,
          policy_type: basePolicyRow.policy_type,
          coverage_amount: basePolicyRow.coverage_amount,
          premium_amount: premiumAmount,
          mycover_reference_id: reclaimRef,
        })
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
      return {
        claimed: false,
        result: {
          success: false,
          error: 'Insurance is already active for this item.',
          policyNumber: existing.mycover_policy_number ?? undefined,
          itemId,
        },
      };
    }

    return {
      claimed: false,
      result: {
        success: false,
        status: 'processing',
        requestId: resumableRequestId ?? null,
        error:
          'Insurance activation or purchase is already in progress for this item.',
        itemId,
      },
    };
  }

  logger.error({
    message: 'Failed to reserve insurance slot before merchant purchase',
    error: claimError,
    orderId,
    itemId,
  });
  return {
    claimed: false,
    result: {
      success: false,
      error: 'Could not reserve insurance slot before purchase.',
      itemId,
    },
  };
}

/**
 * Resumes an existing merchant-owned processing (or metadata-incomplete active)
 * attempt by polling its stored request ID instead of issuing another purchase.
 */
export async function resumeExistingMerchantPurchase(params: {
  supabase: SupabaseClient;
  myCover: NonNullable<ReturnType<typeof createMyCoverClient>>;
  basePolicyRow: BaseMerchantPolicyRow;
  existingReferenceId: string;
  requestId: string;
  orderId: string;
  itemId: string;
}): Promise<MerchantPurchaseItemResult> {
  const {
    supabase,
    myCover,
    basePolicyRow,
    existingReferenceId,
    requestId,
    orderId,
    itemId,
  } = params;

  try {
    const polled = await pollRequestOnceOrTwice(myCover, requestId);
    if (polled.state === 'completed') {
      return await persistActiveMerchantPolicy({
        supabase,
        basePolicyRow: {
          ...basePolicyRow,
          mycover_reference_id: existingReferenceId,
        },
        policy: polled.policy,
        orderId,
        itemId,
      });
    }
    if (polled.state === 'failed') {
      await markMerchantClaimFailed({
        supabase,
        referenceId: existingReferenceId,
        orderId,
        merchantId: basePolicyRow.merchant_id,
        errorMessage: polled.reason,
      });
      return { success: false, error: polled.reason, itemId };
    }
    return { success: true, status: 'processing', requestId, itemId };
  } catch (error) {
    logger.warn({
      message: 'Failed polling existing MyCover merchant purchase request',
      error,
      orderId,
      itemId,
      requestId,
    });
    return {
      success: false,
      status: 'processing',
      requestId,
      error:
        'Insurance purchase is still processing at MyCover. Please check again shortly.',
      itemId,
    };
  }
}

/** Releases a reserved merchant processing claim row after a hard provider error. */
export async function markMerchantClaimFailed(params: {
  supabase: SupabaseClient;
  referenceId: string;
  orderId: string;
  merchantId: string;
  errorMessage: string;
}): Promise<void> {
  const { error } = await params.supabase
    .from('order_insurance_policies')
    .update({
      status: 'failed',
      activation_failure_reason: params.errorMessage,
    })
    .eq('mycover_reference_id', params.referenceId)
    .eq('order_id', params.orderId)
    .eq('merchant_id', params.merchantId)
    .eq('source', 'merchant_confirm')
    .eq('status', 'processing');

  if (error) {
    logger.warn({
      message: 'Failed to mark aborted merchant insurance claim as failed',
      error,
      orderId: params.orderId,
      referenceId: params.referenceId,
    });
  }
}
