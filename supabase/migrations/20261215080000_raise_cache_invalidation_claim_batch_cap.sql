-- Raise the claim_cache_invalidations upper batch cap from 5 to 50 so bulk
-- product catalog mutations (which enqueue two storefront_product rows per
-- product) do not starve behind repeated broad-target re-enqueues. Preserves
-- the default batch size (5), broad-first rollout fairness ordering,
-- dead-letter barriers, and baci_cache_invalidation_writer authorization.
CREATE OR REPLACE FUNCTION public.claim_cache_invalidations(
  p_batch_size integer DEFAULT 5,
  p_worker_id text DEFAULT 'cache-invalidation-cron'::text
)
RETURNS TABLE(
  merchant_id uuid,
  target_kind text,
  target_id text,
  related_identifiers text[],
  product_slugs text[],
  generation bigint,
  claim_token uuid,
  attempts integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_batch_size integer := greatest(1, least(coalesce(p_batch_size, 5), 50));
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_roles AS member_role
    JOIN pg_catalog.pg_auth_members AS membership
      ON membership.member = member_role.oid
    JOIN pg_catalog.pg_roles AS writer_role
      ON writer_role.oid = membership.roleid
    WHERE member_role.rolname = SESSION_USER
      AND NOT member_role.rolsuper
      AND writer_role.rolname = 'baci_cache_invalidation_writer'
  ) AND (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.cache_invalidation_outbox AS outbox
  WHERE outbox.target_kind = 'storefront_product'
    AND outbox.status = 'completed'
    AND outbox.completed_generation = outbox.generation;

  UPDATE public.cache_invalidation_outbox AS outbox
  SET status = 'pending', attempts = 0, next_attempt_at = pg_catalog.now(),
      claim_token = NULL, claimed_by = NULL, claimed_at = NULL,
      last_error_code = NULL, updated_at = pg_catalog.now()
  WHERE outbox.status = 'claimed'
    AND outbox.generation > outbox.claimed_generation
    AND outbox.claimed_at < pg_catalog.now() - interval '2 minutes';

  UPDATE public.cache_invalidation_outbox AS outbox
  SET status = 'dead_letter', claim_token = NULL, claimed_by = NULL,
      claimed_at = NULL, updated_at = pg_catalog.now()
  WHERE outbox.status = 'claimed'
    AND outbox.generation = outbox.claimed_generation
    AND outbox.attempts >= outbox.max_attempts
    AND outbox.claimed_at < pg_catalog.now() - interval '2 minutes';

  RETURN QUERY WITH candidates AS MATERIALIZED (
    SELECT outbox.merchant_id, outbox.target_kind, outbox.target_id
    FROM public.cache_invalidation_outbox AS outbox
    WHERE outbox.attempts < outbox.max_attempts
      AND (
        (outbox.status IN ('pending', 'failed')
          AND outbox.next_attempt_at <= pg_catalog.now())
        OR (outbox.status = 'claimed'
          AND outbox.claimed_at < pg_catalog.now() - interval '2 minutes')
      )
      AND (
        outbox.target_kind = 'storefront_product'
        OR NOT EXISTS (
          SELECT 1
          FROM public.cache_invalidation_outbox AS product_target
          WHERE product_target.merchant_id = outbox.merchant_id
            AND product_target.target_kind = 'storefront_product'
            AND product_target.status = 'dead_letter'
        )
      )
    ORDER BY
      CASE WHEN outbox.target_kind = 'storefront_product' THEN 1 ELSE 0 END,
      outbox.next_attempt_at, outbox.updated_at
    LIMIT v_batch_size
    FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE public.cache_invalidation_outbox AS outbox
    SET status = 'claimed', claim_token = gen_random_uuid(),
      claimed_generation = outbox.generation,
      claimed_by = pg_catalog.left(coalesce(
        nullif(pg_catalog.btrim(p_worker_id), ''),
        'cache-invalidation-cron'
      ), 100),
      claimed_at = pg_catalog.now(), attempts = outbox.attempts + 1,
      updated_at = pg_catalog.now()
    FROM candidates
    WHERE outbox.merchant_id = candidates.merchant_id
      AND outbox.target_kind = candidates.target_kind
      AND outbox.target_id = candidates.target_id
    RETURNING outbox.merchant_id, outbox.target_kind, outbox.target_id,
      outbox.related_identifiers, outbox.product_slugs,
      outbox.claimed_generation, outbox.claim_token, outbox.attempts
  )
  SELECT claimed.merchant_id, claimed.target_kind, claimed.target_id,
    claimed.related_identifiers, claimed.product_slugs,
    claimed.claimed_generation, claimed.claim_token, claimed.attempts
  FROM claimed;
END;
$function$;

DO $enforce_grants$
BEGIN
  REVOKE ALL ON FUNCTION public.claim_cache_invalidations(integer, text)
    FROM PUBLIC, anon, authenticated;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_roles
    WHERE rolname = 'baci_cache_invalidation_writer'
  ) THEN
    REVOKE ALL ON FUNCTION public.claim_cache_invalidations(integer, text)
      FROM service_role;
    GRANT EXECUTE ON FUNCTION public.claim_cache_invalidations(integer, text)
      TO baci_cache_invalidation_writer;
  END IF;
END;
$enforce_grants$;
