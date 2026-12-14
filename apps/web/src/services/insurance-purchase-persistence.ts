import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { MyCoverError, type MyCoverPolicy } from '@/lib/mycover';
import { markMerchantClaimFailed } from './insurance-merchant-claim';

export interface DeviceInsuranceDetails {
  imei: string;
  serialNumber: string;
  deviceColor: string;
  deviceModel: string;
  deviceMake: string;
  deviceType: 'Phone' | 'Laptop' | 'Others';
  deviceValue: number;
  purchaseDate: string; // YYYY-MM-DD
  devicePhotos: {
    about: string; // URL
  };
  customerPhoto?: string;
  itemId?: string;
  gender: 'Male' | 'Female';
  dateOfBirth: string; // YYYY-MM-DD
}

export interface DatabaseOrderItem {
  id: string;
  product_id?: string | null;
  has_assurance: boolean;
  assurance_fee?: number;
  price?: number;
  quantity?: number;
  name: string;
  [key: string]: unknown;
}

export interface DatabaseOrder {
  id: string;
  merchant_id: string;
  customer_id?: string | null;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  shipping_address?: {
    address?: string;
    [key: string]: unknown;
  };
  order_items: DatabaseOrderItem[];
  [key: string]: unknown;
}

export interface BaseMerchantPolicyRow {
  order_id: string;
  order_item_id: string;
  customer_id: string | null;
  merchant_id: string;
  mycover_product_id: string;
  mycover_reference_id: string;
  coverage_amount: number;
  policy_type: 'laptop' | 'gadget';
  provider_name: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  items_insured: Record<string, unknown>;
  source: 'merchant_confirm';
}

export function buildBaseMerchantPolicyRow(params: {
  orderId: string;
  customerId?: string | null;
  merchantId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  itemId: string;
  itemProductId?: string | null;
  itemName: string;
  productId: string;
  referenceId: string;
  insuredValue: number;
  isLaptop: boolean;
  providerName?: string;
  serialNumber: string;
  imei?: string;
  resolvedDeviceType: 'Phone' | 'Laptop' | 'Others';
  deviceMake: string;
  deviceModel: string;
  normalizedColor: string;
}): BaseMerchantPolicyRow {
  return {
    order_id: params.orderId,
    order_item_id: params.itemId,
    customer_id: params.customerId ?? null,
    merchant_id: params.merchantId,
    mycover_product_id: params.productId,
    mycover_reference_id: params.referenceId,
    coverage_amount: params.insuredValue,
    policy_type: params.isLaptop ? 'laptop' : 'gadget',
    provider_name: params.providerName || 'Sovereign Trust Insurance Plc',
    customer_name: params.customerName,
    customer_email: params.customerEmail,
    customer_phone: params.customerPhone,
    items_insured: {
      item_id: params.itemId,
      product_id: params.itemProductId ?? null,
      product_name: params.itemName,
      serial_number: params.serialNumber,
      imei: params.imei || null,
      device_type: params.resolvedDeviceType,
      device_make: params.deviceMake,
      device_model: params.deviceModel,
      device_color: params.normalizedColor,
    },
    source: 'merchant_confirm',
  };
}

export interface MerchantPurchaseItemResult {
  success: boolean;
  policyNumber?: string;
  status?: 'processing';
  requestId?: string | null;
  error?: string;
  itemId: string;
}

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

/** Persists a 202 pending row or returns a formatted merchant purchase failure. */
export async function handleMerchantPurchaseError(params: {
  supabase: SupabaseClient;
  error: unknown;
  basePolicyRow: BaseMerchantPolicyRow;
  referenceId: string;
  insuredValue: number;
  orderId: string;
  itemId: string;
}): Promise<MerchantPurchaseItemResult> {
  const {
    supabase,
    error,
    basePolicyRow,
    referenceId,
    insuredValue,
    orderId,
    itemId,
  } = params;
  const pendingDetails =
    error instanceof MyCoverError && error.status === 202
      ? (error.details as
          | { pending?: boolean; requestId?: string; referenceId?: string }
          | undefined)
      : undefined;

  if (pendingDetails?.pending) {
    const providerRef = pendingDetails.referenceId?.trim() || null;
    return await insertOrReconcileMerchantAttempt({
      supabase,
      insertRow: {
        ...basePolicyRow,
        mycover_policy_id: null,
        mycover_reference_id: referenceId,
        mycover_provider_reference_id: providerRef,
        mycover_request_id: pendingDetails.requestId ?? null,
        premium_amount: Math.round(insuredValue * 0.05 * 100) / 100,
        status: 'processing',
        inspection_status: 'pending',
      },
      referenceId,
      orderId,
      merchantId: basePolicyRow.merchant_id,
      allowedStatuses: ['processing'],
      reconcileFields: {
        status: 'processing',
        ...(pendingDetails.requestId
          ? { mycover_request_id: pendingDetails.requestId }
          : {}),
        ...(providerRef ? { mycover_provider_reference_id: providerRef } : {}),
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
  await markMerchantClaimFailed({
    supabase,
    referenceId,
    orderId,
    merchantId: basePolicyRow.merchant_id,
    errorMessage,
  });
  logger.error({ message: 'MyCover Purchase Failed', error, itemId });
  return { success: false, error: errorMessage, itemId };
}
