import type { SupabaseClient } from '@supabase/supabase-js';
import { getMyCoverAuthorizedMerchantId } from '@/lib/insurance/config';
import { logger } from '@/lib/logger';
import { createMyCoverClient } from '@/lib/mycover';
import {
  buildLegacyPolicyInsertRow,
  buildPendingPolicyReconciliationPatch,
  type RawPolicyRecord,
  readCustomerFromPolicy,
  resolveImportedInspectionFields,
} from './insurance-legacy-mapper';
import {
  type LegacyNotifySummary,
  notifyLegacyPolicyholders,
} from './insurance-legacy-notify';
import {
  fetchAllMerchantPoliciesWithMyCoverId,
  fetchPendingMerchantPoliciesForSync,
  indexExistingPoliciesForSync,
  indexPendingPoliciesForSync,
  MAX_LEGACY_SYNC_DB_PAGES,
  takeMatchingPendingPolicy,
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
    { rows: existingRows, truncated: syncedDbTruncated },
    { rows: pendingRows, truncated: pendingDbTruncated },
  ] = await Promise.all([
    fetchAllMerchantPoliciesWithMyCoverId(supabase, merchantId),
    fetchPendingMerchantPoliciesForSync(supabase, merchantId),
  ]);
  const policiesDbTruncated = syncedDbTruncated || pendingDbTruncated;
  const pendingIndexes = indexPendingPoliciesForSync(pendingRows);

  if (policiesDbTruncated) {
    logger.warn({
      message: 'MyCover legacy sync reached database pagination safety cap',
      merchantId,
      maxDbPages: MAX_LEGACY_SYNC_DB_PAGES,
      policiesCount: existingRows.length,
    });
  }

  const existingByMyCoverId = indexExistingPoliciesForSync(existingRows);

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
  const truncated = providerTruncated || policiesDbTruncated;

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

    const existing = existingByMyCoverId.get(policy.id);
    if (existing) {
      const existingStatus = existing.status?.trim().toLowerCase();
      if (existingStatus === 'cancelled') continue;
      const isTerminal = existingStatus === 'expired';
      const trimmedExpiry = policy.expiration_date?.trim() || null;
      const parsedExpiryMs = trimmedExpiry
        ? Date.parse(trimmedExpiry)
        : Number.NaN;
      const hasValidExpiry = !Number.isNaN(parsedExpiryMs);
      const trimmedCert = policy.certificate_url?.trim() || null;
      const updatePatch: Record<string, unknown> = {};

      if (!isTerminal) {
        const hasPastExpiry = hasValidExpiry && parsedExpiryMs <= Date.now();
        updatePatch.status =
          policy.is_active && !hasPastExpiry ? 'active' : 'expired';
      }
      if (trimmedExpiry) {
        updatePatch.policy_expiry_date = trimmedExpiry;
        const existingExpiryMs = existing.policy_expiry_date
          ? Date.parse(existing.policy_expiry_date)
          : Number.NaN;
        const isSameExpiry =
          trimmedExpiry === existing.policy_expiry_date ||
          (hasValidExpiry &&
            !Number.isNaN(existingExpiryMs) &&
            parsedExpiryMs === existingExpiryMs);
        if (
          !isTerminal &&
          hasValidExpiry &&
          parsedExpiryMs > Date.now() &&
          !isSameExpiry
        ) {
          updatePatch.expiry_reminder_sent_at = null;
        }
      }
      if (trimmedCert) updatePatch.certificate_url = trimmedCert;

      const inspection = resolveImportedInspectionFields(policy);
      if (inspection.inspection_link)
        updatePatch.inspection_link = inspection.inspection_link;
      if (inspection.claim_link) updatePatch.claim_link = inspection.claim_link;
      const existingInsp = existing.inspection_status?.trim().toLowerCase();
      if (
        inspection.inspection_status &&
        (existingInsp !== 'completed' ||
          inspection.inspection_status === 'completed')
      ) {
        updatePatch.inspection_status = inspection.inspection_status;
      }

      if (Object.keys(updatePatch).length === 0) continue;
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

    const pendingMatch = takeMatchingPendingPolicy(pendingIndexes, {
      purchaseId: policy.purchase_id,
      referenceId: policy.reference_id ?? policy.mca_payload?.reference_id,
      requestId: policy.request_id ?? policy.mca_payload?.request_id,
    });
    if (pendingMatch) {
      const reconcilePatch = buildPendingPolicyReconciliationPatch(policy);
      const { error: recErr } = await supabase
        .from('order_insurance_policies')
        .update(reconcilePatch)
        .eq('id', pendingMatch.id)
        .is('mycover_policy_id', null)
        .in('status', ['processing', 'active']);
      if (recErr) {
        logger.warn({
          message: 'Failed to reconcile pending purchase during legacy sync',
          error: recErr,
          policyId: policy.id,
          rowId: pendingMatch.id,
        });
      } else {
        existingByMyCoverId.set(policy.id, {
          id: pendingMatch.id,
          status: String(reconcilePatch.status ?? 'active'),
          policy_expiry_date:
            (reconcilePatch.policy_expiry_date as string | null | undefined) ??
            null,
          inspection_status:
            (reconcilePatch.inspection_status as string | null | undefined) ??
            null,
        });
        summary.updated++;
      }
      continue;
    }

    // Leave customer_id null on import; policyholders claim matching policies
    // through link_customer_legacy_insurance_policies after verified auth email
    // confirmation so an attacker cannot pre-create an unverified customer row
    // with the victim's email and hijack policy access.
    const insertRow = buildLegacyPolicyInsertRow(
      policy,
      merchantId,
      policyCustomer,
      undefined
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
    summary.unmatched++;
  }

  return summary;
}
