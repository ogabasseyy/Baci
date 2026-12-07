import {
  getAssuranceMinOrderValue,
  inferDeviceMakeFromItem,
  inferDeviceTypeFromItem,
  isAssuranceEligibleItem,
  isLaptopAssuranceItem,
  normalizeReceiptFulfillmentDetails,
  resolveAssuranceMyCoverProductId,
  resolveReceiptItemFulfillmentDetails,
} from '@baci/shared';
import { getMyCoverGadgetProductId, getMyCoverLaptopProductId } from '@/env';

export interface InsurancePolicyDbRow {
  id: string;
  order_id?: string | null;
  order_item_id?: string | null;
  mycover_policy_number: string | null;
  mycover_product_id?: string | null;
  status: string | null;
  source?: string | null;
  policy_start_date: string | null;
  policy_expiry_date: string | null;
  premium_amount: number;
  coverage_amount: number;
  items_insured: unknown;
  claim_status: string | null;
  claim_stage?: string | null;
  claim_progress?: string | null;
  claim_comment?: string | null;
  certificate_url: string | null;
  provider_name: string | null;
  policy_type: string | null;
  claim_link?: string | null;
  inspection_link?: string | null;
  inspection_status?: string | null;
  activation_failure_reason?: string | null;
}

export interface CustomerInsurancePolicyDto {
  id: string;
  orderId: string | null;
  orderItemId: string | null;
  orderNumber: string | null;
  policyType: string;
  mycoverProductId: string | null;
  policyNumber: string | null;
  provider: string;
  status: string | null;
  source: string;
  startDate: string | null;
  expiryDate: string | null;
  premium: number;
  coverage: number;
  itemsInsured: unknown;
  claimStatus: string;
  claimStage: string | null;
  claimProgress: string | null;
  claimComment: string | null;
  certificateUrl: string | null;
  claimLink: string | null;
  inspectionLink: string | null;
  inspectionStatus: string | null;
  activationFailureReason: string | null;
  orderDelivered: boolean;
}

export interface ActivatableAssuranceItemDto {
  orderId: string;
  orderNumber: string | null;
  orderItemId: string;
  productId: string | null;
  name: string;
  price: number;
  assuranceFee: number;
  deviceType: 'Phone' | 'Laptop' | 'Others';
  deviceMake: string;
  deviceModel: string;
  deviceColor: string | null;
  imei: string | null;
  serialNumber: string | null;
  imageUrl: string | null;
  deliveredAt: string | null;
  mycoverProductId: string;
}

export interface EligibleOrderForActivation {
  id: string;
  order_number?: string | null;
  payment_status?: string | null;
  shipping_status?: string | null;
  delivered_at?: string | null;
  created_at?: string | null;
  fulfillment_details?: unknown;
  order_items?: Array<{
    id: string;
    product_id?: string | null;
    name: string;
    variant_name?: string | null;
    price: number;
    has_assurance?: boolean | null;
    assurance_fee?: number | null;
    image_url?: string | null;
    fulfillment_data?: Record<string, unknown> | null;
  }>;
}

const DELIVERED_STATUSES = new Set(['delivered', 'completed']);

export function isOrderDeliveredStatus(
  status: string | null | undefined
): boolean {
  return DELIVERED_STATUSES.has(String(status ?? '').toLowerCase());
}

export function mapPolicyToCustomerDto(
  policy: InsurancePolicyDbRow,
  options: { orderDelivered: boolean; orderNumber?: string | null }
): CustomerInsurancePolicyDto {
  return {
    id: policy.id,
    orderId: policy.order_id ?? null,
    orderItemId: policy.order_item_id ?? null,
    orderNumber: options.orderNumber ?? null,
    policyType: policy.policy_type || 'gadget',
    mycoverProductId: policy.mycover_product_id ?? null,
    policyNumber: policy.mycover_policy_number,
    provider: policy.provider_name || 'Sovereign Trust Insurance Plc',
    status: policy.status,
    source: policy.source || 'checkout',
    startDate: policy.policy_start_date,
    expiryDate: policy.policy_expiry_date,
    premium: policy.premium_amount,
    coverage: policy.coverage_amount,
    itemsInsured: policy.items_insured,
    claimStatus: policy.claim_status || 'None',
    claimStage: policy.claim_stage ?? null,
    claimProgress: policy.claim_progress ?? null,
    claimComment: policy.claim_comment ?? null,
    certificateUrl: policy.certificate_url,
    claimLink: policy.claim_link ?? null,
    inspectionLink: policy.inspection_link ?? null,
    inspectionStatus: policy.inspection_status ?? null,
    activationFailureReason: policy.activation_failure_reason ?? null,
    orderDelivered: options.orderDelivered,
  };
}

function readItemString(
  record: Record<string, unknown> | null | undefined,
  keys: string[]
): string | null {
  if (!record) return null;
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return null;
}

export function buildActivatableAssuranceItems(
  orders: EligibleOrderForActivation[],
  existingPolicies: Array<{
    order_id?: string | null;
    order_item_id?: string | null;
    status?: string | null;
  }>
): ActivatableAssuranceItemDto[] {
  const coveredItemIds = new Set<string>();
  const legacyOrderIdsWithPolicy = new Set<string>();

  for (const policy of existingPolicies) {
    const status = String(policy.status ?? '').toLowerCase();
    if (status === 'failed' || status === 'cancelled') {
      continue;
    }
    if (policy.order_item_id) {
      coveredItemIds.add(policy.order_item_id);
    } else if (policy.order_id) {
      legacyOrderIdsWithPolicy.add(policy.order_id);
    }
  }

  const results: ActivatableAssuranceItemDto[] = [];

  for (const order of orders) {
    if (
      String(order.payment_status ?? '').toLowerCase() !== 'paid' ||
      !isOrderDeliveredStatus(order.shipping_status)
    ) {
      continue;
    }

    if (legacyOrderIdsWithPolicy.has(order.id)) {
      continue;
    }

    const orderFulfillment = normalizeReceiptFulfillmentDetails(
      order.fulfillment_details
    );

    for (const item of order.order_items ?? []) {
      if (item.has_assurance !== true || coveredItemIds.has(item.id)) {
        continue;
      }

      const minVal = getAssuranceMinOrderValue({ name: item.name });
      if (
        !isAssuranceEligibleItem({
          name: item.name,
          price: item.price,
          minOrderValue: minVal,
        })
      ) {
        continue;
      }

      const isLaptop = isLaptopAssuranceItem({ name: item.name });
      const itemFulfillment = orderFulfillment
        ? resolveReceiptItemFulfillmentDetails(orderFulfillment, item)
        : null;
      const imei =
        readItemString(item.fulfillment_data, ['imei', 'imei_number']) ||
        itemFulfillment?.imei ||
        orderFulfillment?.imei ||
        null;
      const serialNumber =
        readItemString(item.fulfillment_data, [
          'serialNumber',
          'serial_number',
        ]) ||
        itemFulfillment?.serialNumber ||
        orderFulfillment?.serialNumber ||
        null;

      const deviceType = inferDeviceTypeFromItem({ name: item.name });
      const fee =
        Number(item.assurance_fee) > 0
          ? Number(item.assurance_fee)
          : Math.round(Number(item.price) * 0.05);

      results.push({
        orderId: order.id,
        orderNumber: order.order_number ?? null,
        orderItemId: item.id,
        productId: item.product_id ?? null,
        name: item.name,
        price: Number(item.price),
        assuranceFee: fee,
        deviceType:
          deviceType === 'Laptop'
            ? 'Laptop'
            : deviceType === 'Phone'
              ? 'Phone'
              : 'Others',
        deviceMake: inferDeviceMakeFromItem({ name: item.name }),
        deviceModel: item.name,
        deviceColor: item.variant_name ?? null,
        imei,
        serialNumber,
        imageUrl: item.image_url ?? null,
        deliveredAt: order.delivered_at ?? order.created_at ?? null,
        mycoverProductId: resolveAssuranceMyCoverProductId({
          isLaptop,
          insuredValue: Number(item.price),
          gadgetProductId: getMyCoverGadgetProductId(),
          laptopProductId: getMyCoverLaptopProductId(),
        }),
      });
    }
  }

  return results;
}
