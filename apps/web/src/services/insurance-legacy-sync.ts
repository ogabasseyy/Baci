import type { SupabaseClient } from '@supabase/supabase-js';
import { getMyCoverAuthorizedMerchantId } from '@/env';
import { logger } from '@/lib/logger';
import { createMyCoverClient } from '@/lib/mycover';
import {
  buildLegacyPolicyInsertRow,
  type RawPolicyRecord,
  readCustomerFromPolicy,
} from './insurance-legacy-mapper';
import {
  type LegacyNotifySummary,
  notifyLegacyPolicyholders,
} from './insurance-legacy-notify';
import {
  fetchAllMerchantCustomers,
  fetchAllMerchantPoliciesWithMyCoverId,
  indexCustomersByUniqueEmail,
  MAX_LEGACY_SYNC_DB_PAGES,
} from './insurance-legacy-sync-queries';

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
    { rows: existingRows, truncated: policiesDbTruncated },
    { rows: customerRows, truncated: customersDbTruncated },
  ] = await Promise.all([
    fetchAllMerchantPoliciesWithMyCoverId(supabase, merchantId),
    fetchAllMerchantCustomers(supabase, merchantId),
  ]);

  if (policiesDbTruncated || customersDbTruncated) {
    logger.warn({
      message: 'MyCover legacy sync reached database pagination safety cap',
      merchantId,
      maxDbPages: MAX_LEGACY_SYNC_DB_PAGES,
      policiesCount: existingRows.length,
      customersCount: customerRows.length,
    });
  }

  const existingByMyCoverId = new Map<
    string,
    {
      id: string;
      customer_id: string | null;
      status: string | null;
      policy_expiry_date: string | null;
    }
  >();
  for (const row of existingRows) {
    if (row.mycover_policy_id) {
      existingByMyCoverId.set(row.mycover_policy_id, {
        id: row.id,
        customer_id: row.customer_id ?? null,
        status: row.status ?? null,
        policy_expiry_date: row.policy_expiry_date ?? null,
      });
    }
  }

  const { customerByEmail, ambiguousEmails } =
    indexCustomersByUniqueEmail(customerRows);
  if (ambiguousEmails.size > 0) {
    logger.warn({
      message:
        'Skipped automatic customer linking for duplicate merchant customer emails during MyCover legacy sync',
      merchantId,
      ambiguousEmailCount: ambiguousEmails.size,
    });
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

  const providerTruncated =
    hitPageCap && (totalAvailable === 0 || allPolicies.length < totalAvailable);
  if (providerTruncated) {
    logger.warn({
      message: 'MyCover legacy policy sync reached pagination safety cap',
      fetched: allPolicies.length,
      totalAvailable,
      maxPages: MAX_LEGACY_SYNC_PAGES,
      merchantId,
    });
  }
  const truncated =
    providerTruncated || policiesDbTruncated || customersDbTruncated;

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
      const existingStatus = existing.status?.trim().toLowerCase();
      const isCancelled = existingStatus === 'cancelled';
      const isTerminal = isCancelled || existingStatus === 'expired';
      const trimmedExpiry = policy.expiration_date?.trim() || null;
      const trimmedCert = policy.certificate_url?.trim() || null;

      const updatePatch: Record<string, unknown> = {};
      if (!isCancelled) {
        if (!isTerminal) {
          const parsedExpiryMs = trimmedExpiry
            ? Date.parse(trimmedExpiry)
            : Number.NaN;
          const hasPastExpiry =
            !Number.isNaN(parsedExpiryMs) && parsedExpiryMs <= Date.now();
          updatePatch.status =
            policy.is_active && !hasPastExpiry ? 'active' : 'expired';
        }
        if (trimmedExpiry) {
          updatePatch.policy_expiry_date = trimmedExpiry;
          const parsedExpiryMs = Date.parse(trimmedExpiry);
          const existingExpiryMs = existing.policy_expiry_date
            ? Date.parse(existing.policy_expiry_date)
            : Number.NaN;
          const isFutureExpiry =
            !Number.isNaN(parsedExpiryMs) && parsedExpiryMs > Date.now();
          const isSameExpiry =
            trimmedExpiry === existing.policy_expiry_date ||
            (!Number.isNaN(parsedExpiryMs) &&
              !Number.isNaN(existingExpiryMs) &&
              parsedExpiryMs === existingExpiryMs);
          if (!isTerminal && isFutureExpiry && !isSameExpiry) {
            updatePatch.expiry_reminder_sent_at = null;
          }
        }
        if (trimmedCert) {
          updatePatch.certificate_url = trimmedCert;
        }
      }
      if (!existing.customer_id && matchedCustomer) {
        updatePatch.customer_id = matchedCustomer.id;
      }
      if (Object.keys(updatePatch).length === 0) {
        continue;
      }
      updatePatch.updated_at = new Date().toISOString();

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
