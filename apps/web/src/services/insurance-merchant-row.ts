import { randomUUID } from 'node:crypto';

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
  assurance_plan_id?: string | null;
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

export interface MerchantPurchaseItemResult {
  success: boolean;
  policyNumber?: string;
  status?: 'processing';
  requestId?: string | null;
  error?: string;
  itemId: string;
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
  coverageAmount?: number;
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
    coverage_amount: params.coverageAmount ?? params.insuredValue,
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

/** Generates a distinct retry reference for a confirmed-failed merchant attempt. */
export function buildMerchantRetryReference(baseReferenceId: string): string {
  return `${baseReferenceId}-r${Date.now()}-${randomUUID().slice(0, 8)}`;
}

/** Resets stale provider fields when reclaiming a failed merchant row in place. */
export function buildReclaimedMerchantRowPatch(
  basePolicyRow: BaseMerchantPolicyRow,
  retryRef: string,
  premiumAmount: number
): Record<string, unknown> {
  return {
    ...basePolicyRow,
    mycover_reference_id: retryRef,
    mycover_provider_reference_id: null,
    mycover_request_id: null,
    mycover_policy_id: null,
    mycover_policy_number: null,
    mycover_purchase_id: null,
    mycover_customer_id: null,
    certificate_url: null,
    policy_start_date: null,
    policy_expiry_date: null,
    inspection_link: null,
    claim_link: null,
    inspection_status: 'pending',
    activation_failure_reason: null,
    premium_amount: premiumAmount,
    status: 'processing',
    updated_at: new Date().toISOString(),
  };
}

/** Builds the initial processing reservation row for a merchant insurance claim. */
export function buildMerchantReservationInsert(
  basePolicyRow: BaseMerchantPolicyRow,
  referenceId: string,
  premiumAmount: number
): Record<string, unknown> {
  return {
    ...basePolicyRow,
    mycover_reference_id: referenceId,
    mycover_policy_id: null,
    premium_amount: premiumAmount,
    status: 'processing',
    inspection_status: 'pending',
    activation_failure_reason: null,
  };
}

/** Updates only non-terminal metadata when reclaiming a stale uninitiated reservation. */
export function buildStaleMerchantReclaimPatch(
  basePolicyRow: BaseMerchantPolicyRow,
  reclaimRef: string,
  premiumAmount: number
): Record<string, unknown> {
  return {
    updated_at: new Date().toISOString(),
    items_insured: basePolicyRow.items_insured,
    mycover_product_id: basePolicyRow.mycover_product_id,
    policy_type: basePolicyRow.policy_type,
    coverage_amount: basePolicyRow.coverage_amount,
    premium_amount: premiumAmount,
    mycover_reference_id: reclaimRef,
  };
}
