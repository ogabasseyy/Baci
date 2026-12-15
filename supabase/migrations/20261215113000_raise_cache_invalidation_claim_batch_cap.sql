-- Raise the claim_cache_invalidations total batch cap from 5 to 20 while
-- keeping broad targets (storefront_slug / storefront_hostname) capped at 5
-- per claim. Bulk storefront_product backlogs (2 rows per product update) can
-- now fill the remaining slots without risking unbounded heavy broad purges or
-- exceeding the cron invocation deadline. Preserves the default batch size (5),
-- broad-first rollout fairness ordering, dead-letter barriers, and
-- baci_cache_invalidation_writer authorization.
--
-- Wrapped in one atomic DO block because 20261202064500 revoked EXECUTE on
-- public.claim_cache_invalidations from service_role (and 20260727170000 had
-- already revoked it from postgres). On managed Supabase where postgres is a
-- non-superuser owner, PostgreSQL requires EXECUTE on the existing function
-- during CREATE OR REPLACE FUNCTION; granting EXECUTE to CURRENT_USER for the
-- replacement and revoking it again in the same block keeps the transition
-- atomic without introducing top-level BEGIN/COMMIT inside a migration file.
DO $replace_claim_cache_invalidations$
BEGIN
  IF to_regprocedure('public.claim_cache_invalidations(integer, text)') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION public.claim_cache_invalidations(integer, text)
      TO CURRENT_USER;
  END IF;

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
    v_batch_size integer := greatest(1, least(coalesce(p_batch_size, 5), 20));
    v_broad_limit integer := least(v_batch_size, 5);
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

    RETURN QUERY WITH broad_candidates AS MATERIALIZED (
      SELECT outbox.merchant_id, outbox.target_kind, outbox.target_id
      FROM public.cache_invalidation_outbox AS outbox
      WHERE outbox.target_kind <> 'storefront_product'
        AND outbox.attempts < outbox.max_attempts
        AND (
          (outbox.status IN ('pending', 'failed')
            AND outbox.next_attempt_at <= pg_catalog.now())
          OR (outbox.status = 'claimed'
            AND outbox.claimed_at < pg_catalog.now() - interval '2 minutes')
        )
        AND NOT EXISTS (
          SELECT 1
          FROM public.cache_invalidation_outbox AS product_target
          WHERE product_target.merchant_id = outbox.merchant_id
            AND product_target.target_kind = 'storefront_product'
            AND product_target.status = 'dead_letter'
        )
      ORDER BY outbox.next_attempt_at, outbox.updated_at
      LIMIT v_broad_limit
      FOR UPDATE SKIP LOCKED
    ), product_candidates AS MATERIALIZED (
      SELECT outbox.merchant_id, outbox.target_kind, outbox.target_id
      FROM public.cache_invalidation_outbox AS outbox
      WHERE outbox.target_kind = 'storefront_product'
        AND outbox.attempts < outbox.max_attempts
        AND (
          (outbox.status IN ('pending', 'failed')
            AND outbox.next_attempt_at <= pg_catalog.now())
          OR (outbox.status = 'claimed'
            AND outbox.claimed_at < pg_catalog.now() - interval '2 minutes')
        )
      ORDER BY outbox.next_attempt_at, outbox.updated_at
      LIMIT greatest(
        v_batch_size - (SELECT count(*)::integer FROM broad_candidates),
        0
      )
      FOR UPDATE SKIP LOCKED
    ), candidates AS MATERIALIZED (
      SELECT broad_candidates.merchant_id,
        broad_candidates.target_kind,
        broad_candidates.target_id
      FROM broad_candidates
      UNION ALL
      SELECT product_candidates.merchant_id,
        product_candidates.target_kind,
        product_candidates.target_id
      FROM product_candidates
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

  REVOKE ALL ON FUNCTION public.claim_cache_invalidations(integer, text)
    FROM PUBLIC, anon, authenticated, CURRENT_USER;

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
$replace_claim_cache_invalidations$;
