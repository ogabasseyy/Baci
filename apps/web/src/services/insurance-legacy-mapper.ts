import { isLaptopAssuranceItem, normalizeInsuranceFlowUrl } from '@baci/shared';
import { MYCOVER_PRODUCTS, type MyCoverPolicy } from '@/lib/mycover';
import type { Json } from '@/types/supabase';

export interface RawPolicyRecord extends MyCoverPolicy {
  reference_id?: string | null;
  request_id?: string | null;
  is_approved?: boolean | null;
  inspection_status?: string | null;
  inspection_link?: string | null;
  claim_link?: string | null;
  sdk?: {
    inspection_link?: string | null;
    claim_link?: string | null;
  } | null;
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
  phone_number?: string | null;
  customer?: {
    email?: string | null;
    first_name?: string | null;
    last_name?: string | null;
    phone_number?: string | null;
  } | null;
  provider?: {
    organization_name?: string | null;
  } | null;
  product?: {
    name?: string | null;
  } | null;
  meta?: {
    policy_number?: string;
    sum_insured?: number | string | null;
    certificate_url?: string | null;
    is_approved?: boolean | null;
    inspection_status?: string | null;
    inspection_link?: string | null;
    claim_link?: string | null;
  };
  mca_payload?: {
    reference_id?: string | null;
    request_id?: string | null;
    first_name?: string | null;
    last_name?: string | null;
    email?: string | null;
    phone_number?: string | null;
    provider_name?: string | null;
    device_make?: string | null;
    device_model?: string | null;
    device_type?: string | null;
    serial_number?: string | null;
    imei?: string | null;
    value?: number | string | null;
    price?: number | string | null;
  } | null;
  customer_email?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  device_make?: string | null;
  device_model?: string | null;
  device_type?: string | null;
  serial_number?: string | null;
  imei?: string | null;
  device_value?: number | string | null;
  value?: number | string | null;
}

export interface MatchedCustomerInfo {
  id: string;
  email: string;
  name: string | null;
  phone: string | null;
}

export function readCustomerFromPolicy(policy: RawPolicyRecord): {
  email: string | null;
  name: string | null;
  phone: string | null;
} {
  const email =
    (
      policy.customer?.email ||
      policy.customer_email ||
      policy.email ||
      policy.mca_payload?.email ||
      ''
    )
      .trim()
      .toLowerCase() || null;
  const fullNameFromParts = [
    (
      policy.customer?.first_name ||
      policy.first_name ||
      policy.mca_payload?.first_name
    )?.trim(),
    (
      policy.customer?.last_name ||
      policy.last_name ||
      policy.mca_payload?.last_name
    )?.trim(),
  ]
    .filter(Boolean)
    .join(' ');
  const name = fullNameFromParts || policy.customer_name?.trim() || null;
  const phone =
    policy.customer?.phone_number?.trim() ||
    policy.customer_phone?.trim() ||
    policy.phone_number?.trim() ||
    policy.mca_payload?.phone_number?.trim() ||
    null;
  return { email, name, phone };
}

export function formatLegacyDeviceLabel(itemsInsured: unknown): string {
  if (
    itemsInsured &&
    typeof itemsInsured === 'object' &&
    !Array.isArray(itemsInsured)
  ) {
    const rec = itemsInsured as Record<string, unknown>;
    const productName = rec.product_name;
    if (typeof productName === 'string' && productName.trim()) {
      return productName.trim();
    }
    const combined = [rec.device_make, rec.device_model]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .join(' ');
    if (combined) return combined;
  }
  return 'Insured Device';
}

export function resolveImportedInspectionFields(policy: RawPolicyRecord): {
  inspection_status: 'completed' | 'pending' | null;
  inspection_link: string | null;
  claim_link: string | null;
} {
  const inspectionLink = normalizeInsuranceFlowUrl(
    policy.sdk?.inspection_link ??
      policy.inspection_link ??
      policy.meta?.inspection_link
  );
  const claimLink = normalizeInsuranceFlowUrl(
    policy.sdk?.claim_link ?? policy.claim_link ?? policy.meta?.claim_link
  );
  const rawStatus = (policy.inspection_status ?? policy.meta?.inspection_status)
    ?.trim()
    .toLowerCase();
  const isApproved = policy.is_approved ?? policy.meta?.is_approved;

  let inspectionStatus: 'completed' | 'pending' | null = null;
  if (
    rawStatus === 'completed' ||
    rawStatus === 'approved' ||
    isApproved === true
  ) {
    inspectionStatus = 'completed';
  } else if (
    rawStatus === 'pending' ||
    rawStatus === 'required' ||
    isApproved === false ||
    inspectionLink
  ) {
    inspectionStatus = 'pending';
  } else if (claimLink) {
    inspectionStatus = 'completed';
  }

  return {
    inspection_status: inspectionStatus,
    inspection_link: inspectionLink,
    claim_link: claimLink,
  };
}

export function buildLegacyPolicyInsertRow(
  policy: RawPolicyRecord,
  merchantId: string,
  policyCustomer: {
    email: string | null;
    name: string | null;
    phone: string | null;
  },
  matchedCustomer: MatchedCustomerInfo | undefined
) {
  const productConfig = MYCOVER_PRODUCTS[policy.product_id];
  const deviceMake =
    policy.device_make ?? policy.mca_payload?.device_make ?? null;
  const deviceModel =
    policy.device_model ?? policy.mca_payload?.device_model ?? null;
  const deviceType =
    policy.device_type ?? policy.mca_payload?.device_type ?? null;
  const serialNumber =
    policy.serial_number ?? policy.mca_payload?.serial_number ?? null;
  const imei = policy.imei ?? policy.mca_payload?.imei ?? null;
  const premiumAmount = Number.parseFloat(policy.amount) || 0;
  const rawCoverage = Number(
    policy.device_value ??
      policy.value ??
      policy.mca_payload?.value ??
      policy.meta?.sum_insured
  );
  const coverageAmount =
    Number.isFinite(rawCoverage) && rawCoverage > 0
      ? rawCoverage
      : premiumAmount > 0
        ? Math.round(premiumAmount / 0.05)
        : 0;
  const isLaptop =
    productConfig?.category === 'laptop' ||
    isLaptopAssuranceItem({
      name: deviceModel || deviceType || policy.product?.name || '',
    });

  const itemsInsured: Json = {
    product_name:
      [deviceMake, deviceModel].filter(Boolean).join(' ') ||
      productConfig?.name ||
      policy.product?.name ||
      'Insured Device',
    device_make: deviceMake,
    device_model: deviceModel,
    device_type: deviceType ?? (isLaptop ? 'Laptop' : 'Phone'),
    serial_number: serialNumber,
    imei,
  };

  const inspection = resolveImportedInspectionFields(policy);

  return {
    order_id: null,
    order_item_id: null,
    customer_id: matchedCustomer?.id ?? null,
    merchant_id: merchantId,
    mycover_policy_id: policy.id,
    mycover_policy_number:
      policy.policy_number || policy.meta?.policy_number || null,
    mycover_purchase_id: policy.purchase_id ?? null,
    mycover_product_id: policy.product_id ?? null,
    mycover_customer_id: policy.customer_id ?? null,
    coverage_amount: coverageAmount,
    premium_amount: premiumAmount,
    status: policy.is_active ? 'active' : 'expired',
    policy_type: isLaptop ? 'laptop' : 'gadget',
    provider_name:
      policy.provider?.organization_name ||
      policy.mca_payload?.provider_name ||
      productConfig?.providerName ||
      'Sovereign Trust Insurance Plc',
    certificate_url:
      policy.certificate_url ?? policy.meta?.certificate_url ?? null,
    customer_name: matchedCustomer?.name || policyCustomer.name,
    customer_email: matchedCustomer?.email || policyCustomer.email,
    customer_phone: matchedCustomer?.phone || policyCustomer.phone,
    items_insured: itemsInsured,
    policy_start_date: policy.start_date ?? null,
    policy_expiry_date: policy.expiration_date ?? null,
    inspection_status: inspection.inspection_status,
    inspection_link: inspection.inspection_link,
    claim_link: inspection.claim_link,
    source: 'mycover_import',
  };
}

/**
 * Builds the update patch that reconciles a local `processing` policy row with
 * an issued MyCover policy discovered during sync.
 */
export function buildPendingPolicyReconciliationPatch(
  policy: RawPolicyRecord
): Record<string, unknown> {
  const trimmedExpiry = policy.expiration_date?.trim() || null;
  const parsedExpiryMs = trimmedExpiry ? Date.parse(trimmedExpiry) : Number.NaN;
  const hasPastExpiry =
    !Number.isNaN(parsedExpiryMs) && parsedExpiryMs <= Date.now();
  const trimmedCert = policy.certificate_url?.trim() || null;
  const inspection = resolveImportedInspectionFields(policy);

  return {
    mycover_policy_id: policy.id,
    mycover_policy_number:
      policy.policy_number || policy.meta?.policy_number || null,
    ...(policy.purchase_id ? { mycover_purchase_id: policy.purchase_id } : {}),
    ...(policy.customer_id ? { mycover_customer_id: policy.customer_id } : {}),
    ...(trimmedCert ? { certificate_url: trimmedCert } : {}),
    ...(policy.start_date ? { policy_start_date: policy.start_date } : {}),
    ...(trimmedExpiry ? { policy_expiry_date: trimmedExpiry } : {}),
    ...(inspection.inspection_status
      ? { inspection_status: inspection.inspection_status }
      : {}),
    ...(inspection.inspection_link
      ? { inspection_link: inspection.inspection_link }
      : {}),
    ...(inspection.claim_link ? { claim_link: inspection.claim_link } : {}),
    status: policy.is_active && !hasPastExpiry ? 'active' : 'expired',
    activation_failure_reason: null,
    updated_at: new Date().toISOString(),
  };
}
