import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Records an attested `storefront_worker_*` row via the `authenticated`-scoped
 * `record_storefront_worker_audit_log` RPC (whose actor is resolved server-side
 * from `auth.uid()` on the merchant owner's Supabase session, passing `brokerToken`
 * strictly as a scalar RPC parameter rather than inside `audit_logs.changes`).
 */
export async function assertDeployerActorOwnsMerchant(options: {
  supabase: SupabaseClient;
  actorUserId: string;
  merchantId: string;
  merchantSlug: string;
}): Promise<void> {
  const normActor = options.actorUserId.trim().toLowerCase();
  const normMerchant = options.merchantId.trim().toLowerCase();
  const normSlug = options.merchantSlug.trim().toLowerCase();
  if (typeof options.supabase.auth?.getUser !== 'function') {
    throw new Error('WFP_ACTOR_SESSION_MISMATCH');
  }
  const authRes = await options.supabase.auth.getUser();
  const sessionUserId = authRes.data?.user?.id?.trim().toLowerCase() ?? '';
  if (authRes.error || !sessionUserId || sessionUserId !== normActor) {
    throw new Error('WFP_ACTOR_SESSION_MISMATCH');
  }
  const merchantRes = await options.supabase
    .from('merchants')
    .select('id, slug, user_id')
    .eq('id', options.merchantId)
    .maybeSingle();
  if (merchantRes.error || !merchantRes.data) {
    throw new Error('WFP_MERCHANT_SLUG_OWNERSHIP_MISMATCH');
  }
  const row = merchantRes.data as {
    id?: unknown;
    slug?: unknown;
    user_id?: unknown;
  };
  const ownedId = typeof row.id === 'string' ? row.id.trim().toLowerCase() : '';
  const ownedSlug =
    typeof row.slug === 'string' ? row.slug.trim().toLowerCase() : '';
  const ownedUser =
    typeof row.user_id === 'string' ? row.user_id.trim().toLowerCase() : '';
  if (
    ownedId !== normMerchant ||
    ownedSlug !== normSlug ||
    ownedUser !== normActor
  ) {
    throw new Error('WFP_MERCHANT_SLUG_OWNERSHIP_MISMATCH');
  }
}

export async function recordStorefrontWorkerAuditLog(options: {
  supabase: SupabaseClient;
  merchantId: string;
  action:
    | 'storefront_worker_preview_deploy'
    | 'storefront_worker_prod_deploy'
    | 'storefront_worker_rollback'
    | 'storefront_worker_unpublish';
  resourceId: string;
  status: 'success' | 'failure';
  brokerAuditToken?: string;
  changes: Record<string, unknown>;
  errorMessage?: string;
}): Promise<{ error: unknown }> {
  const brokerToken =
    options.brokerAuditToken?.trim() ||
    process.env.WFP_BROKER_AUDIT_TOKEN?.trim() ||
    '';
  const cleanChanges = { ...options.changes };
  delete cleanChanges.brokerToken;
  const res = await options.supabase.rpc('record_storefront_worker_audit_log', {
    p_merchant_id: options.merchantId,
    p_action: options.action,
    p_resource_id: options.resourceId,
    p_status: options.status,
    p_broker_token: brokerToken,
    p_changes: cleanChanges,
    p_error_message: options.errorMessage ?? null,
  });
  return { error: res.error };
}

export function createBrokerUnpublishAuditWriter(options: {
  supabase: SupabaseClient;
  merchantId: string;
  merchantSlug: string;
  brokerAuditToken?: string;
}) {
  return (row: Record<string, unknown>) =>
    recordStorefrontWorkerAuditLog({
      supabase: options.supabase,
      merchantId: options.merchantId,
      action: 'storefront_worker_unpublish',
      resourceId: options.merchantSlug,
      status: row.status === 'failure' ? 'failure' : 'success',
      brokerAuditToken: options.brokerAuditToken,
      changes: (row.changes as Record<string, unknown>) ?? {},
      errorMessage:
        typeof row.error_message === 'string' ? row.error_message : undefined,
    });
}

interface AuditLogsProbeTableLike {
  select?: (cols: string) => {
    eq: (
      col: string,
      val: string
    ) => {
      eq: (
        col: string,
        val: string
      ) => {
        contains: (
          col: string,
          val: Record<string, unknown>
        ) => {
          limit: (
            n: number
          ) => PromiseLike<{ data?: unknown; error?: unknown }>;
        };
      };
    };
  };
}

const NON_RETRYABLE_AUDIT_CODES = new Set(['42501', '22023', '55000']);

function extractAuditErrorCode(err: unknown): string {
  return typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code?: unknown }).code ?? '')
    : '';
}

export async function probeCommittedWorkerAuditAttempt(
  auditTable: unknown,
  merchantId: string,
  auditAttemptId: string
): Promise<boolean> {
  const tbl = auditTable as AuditLogsProbeTableLike | null | undefined;
  if (typeof tbl?.select !== 'function') return false;
  const res = await tbl
    .select('id')
    .eq('merchant_id', merchantId)
    .eq('resource_type', 'storefront_worker')
    .contains('changes', { auditAttemptId })
    .limit(1);
  return !res.error && Array.isArray(res.data) && res.data.length > 0;
}

/**
 * Performs a bounded single-retry insert of the authoritative `storefront_worker`
 * success audit row. Treats PostgreSQL `23505` (`unique_violation` on
 * `idx_audit_logs_storefront_worker_attempt_unique` keyed by `(merchant_id, changes->>'auditAttemptId')`)
 * as already committed (`{ error: null }`), so even if the post-commit probe
 * cannot observe the first insert (read lag / transient probe failure), the
 * retry cannot insert a duplicate row or falsely fail the deployment.
 */
export async function insertWorkerAuditIdempotently(options: {
  insertFn: () => PromiseLike<{ error: unknown }>;
  hasCommittedAttempt?: () => Promise<boolean>;
}): Promise<{ error: unknown }> {
  const first = await options.insertFn();
  if (!first.error) return first;
  const firstCode = extractAuditErrorCode(first.error);
  if (firstCode === '23505') return { error: null };
  if (NON_RETRYABLE_AUDIT_CODES.has(firstCode)) return first;
  if (options.hasCommittedAttempt) {
    try {
      if (await options.hasCommittedAttempt()) return { error: null };
    } catch {
      // Proceed to bounded single retry when read probe fails transiently.
    }
  }
  const second = await options.insertFn();
  if (!second.error) return second;
  if (extractAuditErrorCode(second.error) === '23505') {
    return { error: null };
  }
  if (!options.hasCommittedAttempt) return second;
  try {
    if (await options.hasCommittedAttempt()) return { error: null };
  } catch {
    // Preserve second.error when post-retry probe cannot confirm commit.
  }
  return second;
}
