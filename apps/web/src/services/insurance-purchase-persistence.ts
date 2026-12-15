import type { SupabaseClient } from '@supabase/supabase-js';
import { createMerchantClaimFailureServerProof } from '@/lib/insurance/activation-server-proof';
import { logger } from '@/lib/logger';
import { MyCoverError, type MyCoverPolicy } from '@/lib/mycover';
import type {
  BaseMerchantPolicyRow,
  MerchantPurchaseItemResult,
} from './insurance-merchant-row';

export {
  type BaseMerchantPolicyRow,
  buildBaseMerchantPolicyRow,
  type DatabaseOrder,
  type DatabaseOrderItem,
  type DeviceInsuranceDetails,
  type MerchantPurchaseItemResult,
} from './insurance-merchant-row';

async function insertOrReconcileMerchantAttempt(params: {
  supabase: SupabaseClient;
  insertRow: Record<string, unknown>;
  referenceId: string;
  orderId: string;
  merchantId: string;
  allowedStatuses: ('processing' | 'active')[];
  reconcileFields: Record<string, unknown>;
  successResult: MerchantPurchaseItemResult;
  errorLogMessage: string;
  errorResultMessage: string;
  errorExtra?: Record<string, unknown>;
}): Promise<MerchantPurchaseItemResult> {
  const { error: dbError } = await params.supabase
    .from('order_insurance_policies')
    .insert(params.insertRow);
  if (!dbError) {
    return params.successResult;
  }

  let updateError: unknown;
  if (dbError.code === '23505') {
    const { data, error } = await params.supabase
      .from('order_insurance_policies')
      .update(params.reconcileFields)
      .eq('mycover_reference_id', params.referenceId)
      .eq('order_id', params.orderId)
      .eq('merchant_id', params.merchantId)
      .eq('source', 'merchant_confirm')
      .in('status', params.allowedStatuses)
      .select('id');
    if (!error && Array.isArray(data) && data.length > 0) {
      return params.successResult;
    }
    updateError = error;
  }

  logger.error({
    message: params.errorLogMessage,
    error: updateError ?? dbError,
    orderId: params.orderId,
    itemId: params.successResult.itemId,
    ...params.errorExtra,
  });
  return {
    success: false,
    error: params.errorResultMessage,
    itemId: params.successResult.itemId,
  };
}

/** Persists a synchronously issued MyCover policy for a merchant-confirmed item. */
export async function persistActiveMerchantPolicy(params: {
  supabase: SupabaseClient;
  basePolicyRow: BaseMerchantPolicyRow;
  policy: MyCoverPolicy;
  orderId: string;
  itemId: string;
}): Promise<MerchantPurchaseItemResult> {
  const { supabase, basePolicyRow, policy, orderId, itemId } = params;
  const activeFields = {
    mycover_policy_id: policy.id,
    mycover_policy_number: policy.policy_number,
    mycover_purchase_id: policy.purchase_id,
    mycover_customer_id: policy.customer_id,
    premium_amount: Number.parseFloat(policy.amount) || 0,
    status: 'active' as const,
    certificate_url: policy.certificate_url,
    policy_start_date: policy.start_date,
    policy_expiry_date: policy.expiration_date,
    activation_failure_reason: null,
  };

  return await insertOrReconcileMerchantAttempt({
    supabase,
    insertRow: { ...basePolicyRow, ...activeFields },
    referenceId: basePolicyRow.mycover_reference_id,
    orderId,
    merchantId: basePolicyRow.merchant_id,
    allowedStatuses: ['processing', 'active'],
    reconcileFields: activeFields,
    successResult: {
      success: true,
      policyNumber: policy.policy_number,
      itemId,
    },
    errorLogMessage: 'Failed to save policy to DB',
    errorResultMessage:
      'Policy was purchased but could not be saved locally. Manual reconciliation is required.',
    errorExtra: { policyNumber: policy.policy_number },
  });
}

/** True when MyCover explicitly rejected a request (4xx excluding 408/429). */
export function isExplicitMyCoverRejection(error: unknown): boolean {
  return (
    error instanceof MyCoverError &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 408 &&
    error.status !== 429
  );
}

interface Pending202Details {
  pending?: boolean;
  requestId?: string;
  referenceId?: string;
}

/** Persists a 202 pending row or handles explicit vs ambiguous purchase errors. */
export async function handleMerchantPurchaseError(params: {
  supabase: SupabaseClient;
  error: unknown;
  basePolicyRow: BaseMerchantPolicyRow;
  referenceId: string;
  insuredValue: number;
  orderId: string;
  itemId: string;
  initiationAttempted?: boolean;
}): Promise<MerchantPurchaseItemResult> {
  const { error, basePolicyRow, referenceId, orderId, itemId } = params;
  const pendingDetails =
    error instanceof MyCoverError && error.status === 202
      ? (error.details as Pending202Details | undefined)
      : undefined;

  if (pendingDetails?.pending) {
    const providerRef = pendingDetails.referenceId?.trim() || null;
    return await insertOrReconcileMerchantAttempt({
      supabase: params.supabase,
      insertRow: {
        ...basePolicyRow,
        mycover_policy_id: null,
        mycover_reference_id: referenceId,
        mycover_provider_reference_id: providerRef,
        mycover_request_id: pendingDetails.requestId ?? null,
        premium_amount: Math.round(params.insuredValue * 0.05 * 100) / 100,
        status: 'processing',
        inspection_status: 'pending',
      },
      referenceId,
      orderId,
      merchantId: basePolicyRow.merchant_id,
      allowedStatuses: ['processing'],
      reconcileFields: {
        status: 'processing',
        ...(pendingDetails.requestId && {
          mycover_request_id: pendingDetails.requestId,
        }),
        ...(providerRef && { mycover_provider_reference_id: providerRef }),
      },
      successResult: {
        success: true,
        status: 'processing',
        requestId: pendingDetails.requestId ?? null,
        itemId,
      },
      errorLogMessage: 'Failed to save pending MyCover purchase to DB',
      errorResultMessage:
        'Policy purchase is processing at MyCover but could not be saved locally. Manual reconciliation is required.',
      errorExtra: {
        requestId: pendingDetails.requestId,
        referenceId,
        providerReferenceId: providerRef,
      },
    });
  }

  const errorMessage = error instanceof Error ? error.message : 'Unknown error';
  const isExplicit =
    params.initiationAttempted === false || isExplicitMyCoverRejection(error);

  if (!isExplicit) {
    logger.warn({
      message: 'MyCover merchant purchase ambiguous; keeping reservation',
      error,
      orderId,
      itemId,
      referenceId,
    });
    return {
      success: false,
      status: 'processing',
      error: errorMessage,
      itemId,
    };
  }

  await markMerchantClaimFailed({
    supabase: params.supabase,
    referenceId,
    orderId,
    merchantId: basePolicyRow.merchant_id,
    errorMessage,
  });
  logger.error({ message: 'MyCover Purchase Failed', error, itemId });
  return { success: false, error: errorMessage, itemId };
}

/** Releases a reserved merchant processing claim row after a hard provider error. */
export async function markMerchantClaimFailed(params: {
  supabase: SupabaseClient;
  referenceId: string;
  orderId: string;
  merchantId: string;
  errorMessage: string;
}): Promise<void> {
  let serverProof: Record<string, string>;
  try {
    serverProof = createMerchantClaimFailureServerProof({
      orderId: params.orderId,
      referenceId: params.referenceId,
      failureReason: params.errorMessage,
    });
  } catch (error) {
    logger.error({
      message: 'Failed to sign merchant insurance claim failure proof',
      error,
      orderId: params.orderId,
      referenceId: params.referenceId,
    });
    return;
  }

  const { error } = await params.supabase.rpc('fail_merchant_insurance_claim', {
    p_merchant_id: params.merchantId,
    p_order_id: params.orderId,
    p_reference_id: params.referenceId,
    p_failure_reason: params.errorMessage,
    p_server_proof: serverProof,
  });

  if (error) {
    logger.warn({
      message: 'Failed to mark aborted merchant insurance claim as failed',
      error,
      orderId: params.orderId,
      referenceId: params.referenceId,
    });
  }
}
