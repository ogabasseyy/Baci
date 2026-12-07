import { isLaptopAssuranceItem } from '@baci/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  generateAssuranceLegacyActiveEmail,
  generateAssuranceLegacyActiveText,
} from '@/lib/email-templates/assurance-legacy-active';
import { notifyCustomer } from '@/lib/expo-push';
import { logger } from '@/lib/logger';
import {
  createMyCoverClient,
  MYCOVER_PRODUCTS,
  type MyCoverPolicy,
} from '@/lib/mycover';
import { sendEmail } from '@/lib/zeptomail';
import type { Json } from '@/types/supabase';

export interface LegacySyncSummary {
  fetched: number;
  imported: number;
  updated: number;
  matchedCustomers: number;
  unmatched: number;
}

export interface LegacyNotifySummary {
  candidates: number;
  emailed: number;
  pushed: number;
  failed: number;
}

interface RawPolicyRecord extends MyCoverPolicy {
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
  };
  mca_payload?: {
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

function readCustomerFromPolicy(policy: RawPolicyRecord): {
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

function formatDeviceLabel(itemsInsured: unknown): string {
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
    const model = rec.device_model;
    const make = rec.device_make;
    const combined = [make, model]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .join(' ');
    if (combined) return combined;
  }
  return 'Insured Device';
}

export async function syncLegacyMyCoverPolicies(
  supabase: SupabaseClient,
  merchantId: string
): Promise<LegacySyncSummary> {
  const myCover = createMyCoverClient();
  if (!myCover) {
    throw new Error(
      'MyCover client is not configured (missing MYCOVER_SECRET_KEY)'
    );
  }

  const [
    { data: existingRows, error: existingError },
    { data: customerRows, error: customerError },
  ] = await Promise.all([
    supabase
      .from('order_insurance_policies')
      .select('id, mycover_policy_id, customer_id')
      .eq('merchant_id', merchantId)
      .not('mycover_policy_id', 'is', null),
    supabase
      .from('customers')
      .select('id, email, first_name, last_name, phone')
      .eq('merchant_id', merchantId),
  ]);

  if (existingError) {
    throw new Error(
      `Failed to read existing policies: ${existingError.message}`
    );
  }
  if (customerError) {
    throw new Error(
      `Failed to read merchant customers: ${customerError.message}`
    );
  }

  const existingByMyCoverId = new Map<
    string,
    { id: string; customer_id: string | null }
  >();
  for (const row of existingRows ?? []) {
    if (row.mycover_policy_id) {
      existingByMyCoverId.set(row.mycover_policy_id, {
        id: row.id,
        customer_id: row.customer_id ?? null,
      });
    }
  }

  const customerByEmail = new Map<
    string,
    { id: string; email: string; name: string | null; phone: string | null }
  >();
  for (const c of customerRows ?? []) {
    const norm = c.email?.trim().toLowerCase();
    if (norm) {
      customerByEmail.set(norm, {
        id: c.id,
        email: norm,
        name: [c.first_name, c.last_name].filter(Boolean).join(' ') || null,
        phone: c.phone ?? null,
      });
    }
  }

  const allPolicies: RawPolicyRecord[] = [];
  for (let page = 1; page <= 20; page++) {
    const res = await myCover.listPolicies({
      is_active: true,
      page,
      limit: 50,
    });
    const batch = (res.policies ?? []) as RawPolicyRecord[];
    allPolicies.push(...batch);
    if (batch.length < 50 || allPolicies.length >= (res.total_result || 0)) {
      break;
    }
  }

  const summary: LegacySyncSummary = {
    fetched: allPolicies.length,
    imported: 0,
    updated: 0,
    matchedCustomers: 0,
    unmatched: 0,
  };

  for (const policy of allPolicies) {
    if (!policy.id) continue;

    const policyCustomer = readCustomerFromPolicy(policy);
    const matchedCustomer = policyCustomer.email
      ? customerByEmail.get(policyCustomer.email)
      : undefined;

    const existing = existingByMyCoverId.get(policy.id);
    if (existing) {
      const updatePatch: Record<string, unknown> = {
        status: policy.is_active ? 'active' : 'expired',
        policy_expiry_date: policy.expiration_date ?? null,
        certificate_url: policy.certificate_url ?? null,
        updated_at: new Date().toISOString(),
      };
      if (!existing.customer_id && matchedCustomer) {
        updatePatch.customer_id = matchedCustomer.id;
      }
      const { error: updErr } = await supabase
        .from('order_insurance_policies')
        .update(updatePatch)
        .eq('id', existing.id);
      if (updErr) {
        logger.warn({
          message: 'Failed to update existing MyCover policy during sync',
          error: updErr,
          policyId: policy.id,
        });
      } else {
        summary.updated++;
      }
      continue;
    }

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

    const { error: insErr } = await supabase
      .from('order_insurance_policies')
      .insert({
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
        inspection_status: 'completed',
        source: 'mycover_import',
      });

    if (insErr) {
      logger.warn({
        message: 'Failed to insert imported MyCover policy',
        error: insErr,
        mycoverPolicyId: policy.id,
      });
      continue;
    }

    summary.imported++;
    if (matchedCustomer) {
      summary.matchedCustomers++;
    } else {
      summary.unmatched++;
    }
  }

  return summary;
}

export async function notifyLegacyPolicyholders(options: {
  supabase: SupabaseClient;
  merchantId: string;
  storeUrl: string;
  merchantName: string;
  supportEmail?: string;
}): Promise<LegacyNotifySummary> {
  const { supabase, merchantId, storeUrl, merchantName, supportEmail } =
    options;

  const { data: candidates, error } = await supabase
    .from('order_insurance_policies')
    .select(
      'id, customer_id, customer_name, customer_email, mycover_policy_number, policy_expiry_date, items_insured'
    )
    .eq('merchant_id', merchantId)
    .eq('status', 'active')
    .eq('source', 'mycover_import')
    .is('legacy_linked_notified_at', null)
    .not('customer_email', 'is', null);

  if (error) {
    throw new Error(`Failed to fetch legacy policyholders: ${error.message}`);
  }

  const rows = candidates ?? [];
  const customerIds = Array.from(
    new Set(
      rows
        .map((r) => r.customer_id)
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
    )
  );

  const userIdByCustomerId = new Map<string, string>();
  if (customerIds.length > 0) {
    const { data: custUsers } = await supabase
      .from('customers')
      .select('id, user_id')
      .in('id', customerIds);
    for (const c of custUsers ?? []) {
      if (c.id && c.user_id) {
        userIdByCustomerId.set(c.id, c.user_id);
      }
    }
  }

  const assuranceUrl = `${storeUrl.replace(/\/$/, '')}/account/assurance`;
  const summary: LegacyNotifySummary = {
    candidates: rows.length,
    emailed: 0,
    pushed: 0,
    failed: 0,
  };

  for (const row of rows) {
    const email = row.customer_email?.trim();
    if (!email) continue;

    const emailData = {
      customerName: row.customer_name?.trim() || 'Valued Customer',
      policyNumber: row.mycover_policy_number || 'Active Policy',
      deviceLabel: formatDeviceLabel(row.items_insured),
      expiryDate: row.policy_expiry_date
        ? row.policy_expiry_date.slice(0, 10)
        : null,
      merchantName,
      assuranceUrl,
      supportEmail,
    };

    const emailResult = await sendEmail({
      to: email,
      toName: emailData.customerName,
      subject: `Your ${merchantName} Assurance Policy (${emailData.policyNumber}) is Active`,
      htmlContent: generateAssuranceLegacyActiveEmail(emailData),
      textContent: generateAssuranceLegacyActiveText(emailData),
      emailType: 'noreply',
      fromName: merchantName,
      merchantId,
    });

    if (!emailResult.success) {
      summary.failed++;
      continue;
    }

    summary.emailed++;

    const userId = row.customer_id
      ? userIdByCustomerId.get(row.customer_id)
      : undefined;
    if (userId) {
      try {
        const pushRes = await notifyCustomer(
          userId,
          'Your Ogabassey Assurance is Active',
          `Policy ${emailData.policyNumber} for ${emailData.deviceLabel} is linked in your account. Open the app anytime to view coverage or file a claim.`,
          {
            type: 'assurance_active',
            policyId: row.id,
            screen: 'assurance',
          },
          'orders',
          { merchantId }
        );
        if (pushRes.sent > 0) {
          summary.pushed++;
        }
      } catch (pushErr) {
        logger.warn({
          message: 'Failed sending legacy policy push notification',
          error: pushErr,
          policyId: row.id,
        });
      }
    }

    await supabase
      .from('order_insurance_policies')
      .update({ legacy_linked_notified_at: new Date().toISOString() })
      .eq('id', row.id);
  }

  return summary;
}
