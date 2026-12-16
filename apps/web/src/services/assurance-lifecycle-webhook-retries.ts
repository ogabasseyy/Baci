import type { SupabaseClient } from '@supabase/supabase-js';
import type { ClaimMilestoneStatus } from '@/lib/email-templates/assurance-claim-update';
import { logger } from '@/lib/logger';
import type { MerchantAssuranceContext } from './assurance-lifecycle-delivery';
import {
  finalizeAssuranceLifecycleEvent,
  STALE_PENDING_LEASE_MS,
} from './assurance-lifecycle-events';
import {
  sendClaimMilestoneNotification,
  sendInspectionStatusNotification,
  sendPolicyIssuedNotification,
} from './assurance-lifecycle-notifications';
import {
  fetchAllPages,
  formatAssuranceDeviceLabel,
} from './assurance-lifecycle-types';

export const MAX_WEBHOOK_RETRY_ATTEMPTS = 5;
export const MAX_RETRIES_PER_SWEEP = 100;
const POLICY_CHUNK_SIZE = 200;

export const RETRYABLE_WEBHOOK_EVENT_TYPES = [
  'policy_issued_notified',
  'inspection_completed_notified',
  'inspection_failed_notified',
  'claim_status_notified',
] as const;

type RetryableWebhookEventType = (typeof RETRYABLE_WEBHOOK_EVENT_TYPES)[number];

interface FailedEventRow {
  id: string;
  policy_id: string | null;
  event_type: RetryableWebhookEventType;
  metadata: Record<string, unknown> | null;
}

interface PolicyRetryRow {
  id: string;
  order_id: string | null;
  merchant_id: string | null;
  customer_id: string | null;
  customer_email: string | null;
  customer_name: string | null;
  mycover_policy_number: string | null;
  policy_expiry_date: string | null;
  certificate_url: string | null;
  inspection_status: string | null;
  inspection_link: string | null;
  claim_id: string | null;
  claim_stage: string | null;
  claim_link: string | null;
  items_insured: unknown;
  status: string | null;
}

const VALID_CLAIM_MILESTONES = new Set<ClaimMilestoneStatus>([
  'submitted',
  'offer_sent',
  'approved',
  'paid',
  'disapproved',
  'rejected',
]);

function readMetaString(
  meta: Record<string, unknown>,
  key: string
): string | undefined {
  const value = meta[key];
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : undefined;
}

function readRetryCount(meta: Record<string, unknown>): number {
  const raw = Number(meta.retryCount);
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 0;
}

function isNonWebhookInspectionRow(row: FailedEventRow): boolean {
  if (
    row.event_type !== 'inspection_failed_notified' &&
    row.event_type !== 'inspection_completed_notified'
  ) {
    return false;
  }
  const meta =
    row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
  return readMetaString(meta, 'cadenceKey') !== 'webhook';
}

async function markRowsExhausted(
  supabase: SupabaseClient,
  eventIds: readonly string[]
): Promise<void> {
  for (const id of eventIds) {
    await finalizeAssuranceLifecycleEvent(supabase, id, 'exhausted');
  }
}

async function loadMerchantPoliciesForRetry(
  supabase: SupabaseClient,
  merchantId: string,
  policyIds: readonly string[]
): Promise<Map<string, PolicyRetryRow> | null> {
  const policyById = new Map<string, PolicyRetryRow>();
  for (let i = 0; i < policyIds.length; i += POLICY_CHUNK_SIZE) {
    const chunk = policyIds.slice(i, i + POLICY_CHUNK_SIZE);
    const { data, error } = await supabase
      .from('order_insurance_policies')
      .select(
        'id, order_id, merchant_id, customer_id, customer_email, customer_name, mycover_policy_number, policy_expiry_date, certificate_url, inspection_status, inspection_link, claim_id, claim_stage, claim_link, items_insured, status'
      )
      .eq('merchant_id', merchantId)
      .in('id', chunk);

    if (error) {
      logger.warn({
        message: 'Failed loading policies for webhook alert retries',
        error,
        merchantId,
      });
      return null;
    }

    for (const policy of (data ?? []) as PolicyRetryRow[]) {
      if (policy.merchant_id === merchantId) {
        policyById.set(policy.id, policy);
      }
    }
  }
  return policyById;
}

/** Retries failed or leased-out webhook lifecycle alerts on the daily sweep. */
export async function retryFailedWebhookLifecycleAlerts(
  supabase: SupabaseClient,
  merchantId: string,
  context: MerchantAssuranceContext,
  now = new Date()
): Promise<number> {
  const staleCutoffIso = new Date(
    now.getTime() - STALE_PENDING_LEASE_MS
  ).toISOString();

  let eventRows: FailedEventRow[];
  try {
    eventRows = await fetchAllPages<FailedEventRow>(
      (from, to) =>
        supabase
          .from('assurance_lifecycle_events')
          .select('id, policy_id, event_type, metadata')
          .eq('merchant_id', merchantId)
          .in('event_type', [...RETRYABLE_WEBHOOK_EVENT_TYPES])
          .not('policy_id', 'is', null)
          .or(
            `status.eq.failed,and(status.eq.pending,updated_at.lt.${staleCutoffIso})`
          )
          .order('created_at', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to),
      200,
      20
    );
  } catch (err) {
    logger.warn({
      message: 'Failed loading retryable webhook lifecycle events',
      error: err,
      merchantId,
    });
    return 0;
  }

  const exhaustedIds: string[] = [];
  const candidates: FailedEventRow[] = [];
  for (const row of eventRows) {
    if (isNonWebhookInspectionRow(row)) continue;
    const meta =
      row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
    if (!row.policy_id || readRetryCount(meta) >= MAX_WEBHOOK_RETRY_ATTEMPTS) {
      exhaustedIds.push(row.id);
      continue;
    }
    if (candidates.length < MAX_RETRIES_PER_SWEEP) {
      candidates.push(row);
    }
  }

  if (exhaustedIds.length > 0) {
    await markRowsExhausted(supabase, exhaustedIds);
  }
  if (candidates.length === 0) return 0;

  const policyIds = Array.from(
    new Set(candidates.map((r) => r.policy_id).filter(Boolean) as string[])
  );
  const policyById = await loadMerchantPoliciesForRetry(
    supabase,
    merchantId,
    policyIds
  );
  if (!policyById) return 0;

  const terminalAfterLookupIds: string[] = [];
  let retriedCount = 0;
  for (const row of candidates) {
    const policy = row.policy_id ? policyById.get(row.policy_id) : undefined;
    if (!policy || (policy.status ?? '').toLowerCase() === 'cancelled') {
      terminalAfterLookupIds.push(row.id);
      continue;
    }

    const meta =
      row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
    const base = {
      supabase,
      context,
      policyId: policy.id,
      orderId: policy.order_id,
      customerId: policy.customer_id,
      customerEmail: policy.customer_email,
      customerName: policy.customer_name,
      policyNumber: policy.mycover_policy_number || 'Active Policy',
      deviceLabel: formatAssuranceDeviceLabel(policy.items_insured),
      retryCount: readRetryCount(meta) + 1,
    };

    try {
      let sent = false;
      if (row.event_type === 'policy_issued_notified') {
        const res = await sendPolicyIssuedNotification({
          ...base,
          expiryDate: policy.policy_expiry_date,
          certificateUrl: policy.certificate_url,
          inspectionPending: policy.inspection_status === 'pending',
          inspectionUrl: policy.inspection_link,
        });
        sent = res.sent;
      } else if (
        row.event_type === 'inspection_completed_notified' ||
        row.event_type === 'inspection_failed_notified'
      ) {
        if (
          row.event_type === 'inspection_failed_notified' &&
          policy.inspection_status?.toLowerCase() === 'completed'
        ) {
          terminalAfterLookupIds.push(row.id);
          continue;
        }
        const res = await sendInspectionStatusNotification({
          ...base,
          mode:
            row.event_type === 'inspection_completed_notified'
              ? 'completed'
              : 'retake',
          cadenceKey: 'webhook',
          eventId: readMetaString(meta, 'eventId'),
          inspectionUrl: policy.inspection_link,
        });
        sent = res.sent;
      } else if (row.event_type === 'claim_status_notified') {
        const rawStatus = readMetaString(meta, 'status') as
          | ClaimMilestoneStatus
          | undefined;
        if (!rawStatus || !VALID_CLAIM_MILESTONES.has(rawStatus)) {
          terminalAfterLookupIds.push(row.id);
          continue;
        }
        const res = await sendClaimMilestoneNotification({
          ...base,
          status: rawStatus,
          stageLabel:
            readMetaString(meta, 'stageLabel') ||
            policy.claim_stage ||
            rawStatus,
          comment: readMetaString(meta, 'comment'),
          claimId: readMetaString(meta, 'claimId') ?? policy.claim_id,
          claimUrl: policy.claim_link,
        });
        sent = res.sent;
      }
      if (sent) retriedCount++;
    } catch (err) {
      logger.warn({
        message: 'Retry failed for webhook lifecycle alert',
        error: err,
        eventId: row.id,
        eventType: row.event_type,
      });
    }
  }

  if (terminalAfterLookupIds.length > 0) {
    await markRowsExhausted(supabase, terminalAfterLookupIds);
  }

  return retriedCount;
}
