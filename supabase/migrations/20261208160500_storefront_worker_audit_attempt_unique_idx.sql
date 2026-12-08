-- Enforce DB-level idempotency for storefront_worker deployment/rollback success audit rows
-- keyed by (merchant_id, changes->>'auditAttemptId') so bounded retries when a post-commit
-- network error or probe read-lag occurs cannot insert duplicate authoritative audit rows.
-- Note: `storefront_worker` audit rows and `auditAttemptId` are introduced in this same PR's
-- migration sequence (`20261206211500_storefront_edge_wfp_foundation.sql`) and protected by
-- `trg_audit_logs_storefront_worker_append_only` (no UPDATE/DELETE permitted); fail fast with
-- an explicit diagnostic message if an out-of-band environment ever contains duplicate keys.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.audit_logs
    WHERE resource_type = 'storefront_worker'
      AND (changes ->> 'auditAttemptId') IS NOT NULL
    GROUP BY merchant_id, (changes ->> 'auditAttemptId')
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate storefront_worker (merchant_id, auditAttemptId) rows detected in public.audit_logs; reconcile with owner approval before creating idx_audit_logs_storefront_worker_attempt_unique.';
  END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_audit_logs_storefront_worker_attempt_unique
  ON public.audit_logs (merchant_id, ((changes ->> 'auditAttemptId')))
  WHERE resource_type = 'storefront_worker'
    AND (changes ->> 'auditAttemptId') IS NOT NULL;
