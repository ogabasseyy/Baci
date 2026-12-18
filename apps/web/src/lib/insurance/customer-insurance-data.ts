import {
  getAssuranceMinOrderValue,
  inferDeviceMakeFromItem,
  inferDeviceTypeFromItem,
  isLaptopAssuranceItem,
  normalizeReceiptFulfillmentDetails,
  resolveAssuranceMyCoverProductId,
  resolveReceiptItemFulfillmentDetails,
} from '@baci/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  getMyCoverGadgetProductId,
  getMyCoverLaptopProductId,
} from '@/lib/insurance/config';
import type {
  ActivatableAssuranceItemDto,
  CustomerInsurancePolicyDto,
  EligibleOrderForActivation,
  InsurancePolicyDbRow,
  ProductAssuranceMetadata,
} from './customer-insurance-types';

export type {
  ActivatableAssuranceItemDto,
  CustomerInsurancePolicyDto,
  EligibleOrderForActivation,
  InsurancePolicyDbRow,
  ProductAssuranceMetadata,
} from './customer-insurance-types';

const DELIVERED_STATUSES = new Set(['delivered', 'completed']);

export function isOrderDeliveredStatus(
  status: string | null | undefined
): boolean {
  return DELIVERED_STATUSES.has(String(status ?? '').toLowerCase());
}

export function mapPolicyToCustomerDto(
  policy: InsurancePolicyDbRow,
  options: {
    orderDelivered: boolean;
    orderNumber?: string | null;
    sdkClaimToken?: string | null;
  }
): CustomerInsurancePolicyDto {
  return {
    id: policy.id,
    orderId: policy.order_id ?? null,
    orderItemId: policy.order_item_id ?? null,
    orderNumber: options.orderNumber ?? null,
    policyType: policy.policy_type || 'gadget',
    mycoverProductId: policy.mycover_product_id ?? null,
    mycoverPolicyId: policy.mycover_policy_id ?? null,
    claimId: policy.claim_id ?? null,
    customerEmail: policy.customer_email ?? null,
    customerName: policy.customer_name ?? null,
    customerPhone: policy.customer_phone ?? null,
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
    sdkClaimToken: options.sdkClaimToken ?? null,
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

export async function loadProductAssuranceMetadata(
  supabase: SupabaseClient,
  orders: EligibleOrderForActivation[]
): Promise<Map<string, ProductAssuranceMetadata>> {
  const productIds = Array.from(
    new Set(
      orders.flatMap((order) =>
        (order.order_items ?? [])
          .filter((item) => item.has_assurance === true)
          .map((item) => item.product_id)
          .filter(
            (id): id is string => typeof id === 'string' && id.trim().length > 0
          )
      )
    )
  );

  const metaById = new Map<string, ProductAssuranceMetadata>();
  if (productIds.length === 0) {
    return metaById;
  }

  const { data, error } = await supabase
    .from('products')
    .select('id, category, brand')
    .in('id', productIds);

  if (error || !Array.isArray(data)) {
    return metaById;
  }

  for (const row of data as Array<{
    id: string;
    category?: string | null;
    brand?: string | null;
  }>) {
    if (row.id) {
      metaById.set(row.id, {
        category: row.category ?? null,
        brand: row.brand ?? null,
      });
    }
  }

  return metaById;
}

export const STALE_ACTIVATION_CLAIM_MS = 2 * 60 * 1000;

export function isStaleUnstartedActivationPolicy(
  policy: Partial<InsurancePolicyDbRow>,
  nowMs = Date.now()
): boolean {
  if (String(policy.status ?? '').toLowerCase() !== 'processing') return false;
  if (policy.mycover_request_id?.trim() || policy.mycover_policy_number?.trim())
    return false;
  const timestamp = policy.updated_at || policy.created_at;
  const parsedMs = timestamp ? Date.parse(timestamp) : Number.NaN;
  return (
    !Number.isNaN(parsedMs) && parsedMs <= nowMs - STALE_ACTIVATION_CLAIM_MS
  );
}

export function buildActivatableAssuranceItems(
  orders: EligibleOrderForActivation[],
  existingPolicies: Array<{
    order_id?: string | null;
    order_item_id?: string | null;
    status?: string | null;
    mycover_request_id?: string | null;
    mycover_policy_number?: string | null;
    updated_at?: string | null;
    created_at?: string | null;
  }>,
  productMetaById?: Map<string, ProductAssuranceMetadata>,
  nowMs = Date.now()
): ActivatableAssuranceItemDto[] {
  const coveredItemIds = new Set<string>();
  const legacyOrderIdsWithPolicy = new Set<string>();

  for (const policy of existingPolicies) {
    const status = String(policy.status ?? '').toLowerCase();
    if (status === 'failed' || status === 'cancelled') {
      continue;
    }
    if (
      isStaleUnstartedActivationPolicy(
        {
          status: policy.status ?? null,
          mycover_request_id: policy.mycover_request_id ?? null,
          mycover_policy_number: policy.mycover_policy_number ?? null,
          updated_at: policy.updated_at ?? null,
          created_at: policy.created_at ?? null,
        },
        nowMs
      )
    ) {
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

      const productMeta = item.product_id
        ? productMetaById?.get(item.product_id)
        : undefined;
      const category = productMeta?.category ?? null;
      const brand = productMeta?.brand ?? null;

      const insuredValue = Number(item.price);
      const minVal = getAssuranceMinOrderValue({ name: item.name, category });
      if (!Number.isFinite(insuredValue) || insuredValue < minVal) {
        continue;
      }

      const isLaptop = isLaptopAssuranceItem({ name: item.name, category });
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

      const deviceType = inferDeviceTypeFromItem({ name: item.name, category });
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
        deviceMake: inferDeviceMakeFromItem({ name: item.name, brand }),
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
