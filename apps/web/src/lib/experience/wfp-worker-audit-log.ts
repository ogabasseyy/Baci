import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Records an attested `storefront_worker_*` row via the `authenticated`-scoped
 * `record_storefront_worker_audit_log` RPC (whose actor is resolved server-side
 * from `auth.uid()` on the merchant owner's Supabase session, passing `brokerToken`
 * strictly as a scalar RPC parameter rather than inside `audit_logs.changes`).
 */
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
