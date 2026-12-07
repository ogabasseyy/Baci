import type { SupabaseClient } from '@supabase/supabase-js';
import { getMyCoverAuthorizedMerchantId } from '@/env';
import { logger } from '@/lib/logger';
import { createMyCoverClient } from '@/lib/mycover';
import {
  buildLegacyPolicyInsertRow,
  type MatchedCustomerInfo,
  type RawPolicyRecord,
  readCustomerFromPolicy,
} from './insurance-legacy-mapper';
import {
  type LegacyNotifySummary,
  notifyLegacyPolicyholders,
} from './insurance-legacy-notify';

export { type LegacyNotifySummary, notifyLegacyPolicyholders };

export class LegacySyncUnauthorizedError extends Error {
  constructor(
    message = 'Forbidden: merchant is not authorized for MyCover legacy policy imports'
  ) {
    super(message);
    this.name = 'LegacySyncUnauthorizedError';
  }
}

export interface LegacySyncSummary {
  fetched: number;
  imported: number;
  updated: number;
  matchedCustomers: number;
  unmatched: number;
  totalAvailable: number;
  truncated: boolean;
}

const MAX_LEGACY_SYNC_PAGES = 100;
const LEGACY_SYNC_PAGE_SIZE = 50;

async function assertAuthorizedLegacySyncMerchant(
  supabase: SupabaseClient,
  merchantId: string
): Promise<void> {
  const { data: merchant, error } = await supabase
    .from('merchants')
    .select('id, slug')
    .eq('id', merchantId)
    .maybeSingle();

  if (error || !merchant) {
    throw new LegacySyncUnauthorizedError();
  }

  const configuredMerchantId = getMyCoverAuthorizedMerchantId();
  const isAuthorized = configuredMerchantId
    ? merchant.id === configuredMerchantId
    : merchant.slug?.trim().toLowerCase() === 'ogabassey';

  if (!isAuthorized) {
    throw new LegacySyncUnauthorizedError();
  }
}

export async function syncLegacyMyCoverPolicies(
  supabase: SupabaseClient,
  merchantId: string
): Promise<LegacySyncSummary> {
  await assertAuthorizedLegacySyncMerchant(supabase, merchantId);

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

  const customerByEmail = new Map<string, MatchedCustomerInfo>();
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
  let totalAvailable = 0;
  let hitPageCap = false;
  for (let page = 1; page <= MAX_LEGACY_SYNC_PAGES; page++) {
    const res = await myCover.listPolicies({
      is_active: true,
      page,
      limit: LEGACY_SYNC_PAGE_SIZE,
    });
    const batch = (res.policies ?? []) as RawPolicyRecord[];
    totalAvailable = Math.max(totalAvailable, Number(res.total_result) || 0);
    allPolicies.push(...batch);
    if (
      batch.length < LEGACY_SYNC_PAGE_SIZE ||
      (totalAvailable > 0 && allPolicies.length >= totalAvailable)
    ) {
      break;
    }
    if (page === MAX_LEGACY_SYNC_PAGES) {
      hitPageCap = true;
    }
  }

  const truncated =
    hitPageCap && (totalAvailable === 0 || allPolicies.length < totalAvailable);
  if (truncated) {
    logger.warn({
      message: 'MyCover legacy policy sync reached pagination safety cap',
      fetched: allPolicies.length,
      totalAvailable,
      maxPages: MAX_LEGACY_SYNC_PAGES,
      merchantId,
    });
  }

  const summary: LegacySyncSummary = {
    fetched: allPolicies.length,
    imported: 0,
    updated: 0,
    matchedCustomers: 0,
    unmatched: 0,
    totalAvailable: Math.max(totalAvailable, allPolicies.length),
    truncated,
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

    const insertRow = buildLegacyPolicyInsertRow(
      policy,
      merchantId,
      policyCustomer,
      matchedCustomer
    );
    const { error: insErr } = await supabase
      .from('order_insurance_policies')
      .insert(insertRow);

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
