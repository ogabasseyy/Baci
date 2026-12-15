-- Regression: claim_cache_invalidations caps broad targets at 5 per claim
-- while allowing storefront_product targets to fill up to 20 total claims,
-- preserving the default batch size (5), broad-first ordering, and restricted
-- writer grants.
BEGIN;
SELECT set_config('request.jwt.claim.role', 'service_role', true);

DO $$
DECLARE
  v_merchant uuid;
  v_fn regprocedure := 'public.claim_cache_invalidations(integer,text)'::regprocedure;
  v_has_restricted_writer boolean := EXISTS (
    SELECT 1
    FROM pg_catalog.pg_roles
    WHERE rolname = 'baci_cache_invalidation_writer'
  );
  v_is_superuser boolean := (
    SELECT rolsuper
    FROM pg_catalog.pg_roles
    WHERE rolname = CURRENT_USER
  );
  v_claimed_count integer;
  v_broad_count integer;
  v_product_count integer;
  v_default_count integer;
BEGIN
  IF has_function_privilege('anon', v_fn, 'EXECUTE')
    OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION 'claim_cache_invalidations must remain revoked from anon and authenticated';
  END IF;

  IF v_has_restricted_writer THEN
    IF has_function_privilege('service_role', v_fn, 'EXECUTE')
      OR (NOT v_is_superuser AND has_function_privilege(CURRENT_USER, v_fn, 'EXECUTE'))
      OR NOT has_function_privilege(
        'baci_cache_invalidation_writer',
        v_fn,
        'EXECUTE'
      ) THEN
      RAISE EXCEPTION 'claim_cache_invalidations must remain granted only to baci_cache_invalidation_writer';
    END IF;
    -- Transaction-local membership (rolled back at ROLLBACK below) so a
    -- non-superuser replay role can exercise the restricted writer grant.
    GRANT baci_cache_invalidation_writer TO CURRENT_USER WITH SET TRUE;
  END IF;

  -- Park pre-existing rows so only this test's merchants are due.
  UPDATE public.cache_invalidation_outbox
  SET next_attempt_at = pg_catalog.now() + interval '1 hour';

  -- Seed 8 merchants with broad targets only (NULL user_id avoids
  -- merchants_user_id_key collisions in full-schema replay): a 20-row claim
  -- must cap broad rows at 5 so heavy purges stay inside one bounded window.
  FOR i IN 1..8 LOOP
    v_merchant := ('f9000000-0000-4000-8000-0000000000' || lpad(i::text, 2, '0'))::uuid;
    INSERT INTO public.merchants (id, user_id, email, business_name, slug)
    VALUES (
      v_merchant,
      NULL,
      'broad-cap-' || i || '@example.com',
      'Broad Cap Shop ' || i,
      'broad-cap-shop-' || i
    );
    PERFORM public.enqueue_storefront_cache_targets(v_merchant);
  END LOOP;

  IF v_has_restricted_writer THEN
    SET LOCAL ROLE baci_cache_invalidation_writer;
  END IF;

  SELECT
    count(*),
    count(*) FILTER (WHERE target_kind <> 'storefront_product'),
    count(*) FILTER (WHERE target_kind = 'storefront_product')
  INTO v_claimed_count, v_broad_count, v_product_count
  FROM public.claim_cache_invalidations(20, 'throughput-broad-cap');

  IF v_has_restricted_writer THEN
    RESET ROLE;
  END IF;

  IF v_claimed_count <> 5 OR v_broad_count <> 5 OR v_product_count <> 0 THEN
    RAISE EXCEPTION
      'expected broad-only claim capped at 5, got % (% broad + % products)',
      v_claimed_count,
      v_broad_count,
      v_product_count;
  END IF;

  -- Now seed 30 storefront_product rows on merchant 8: requesting 30 must cap
  -- total at 20, taking the 3 remaining broad targets plus 17 product targets.
  FOR i IN 1..30 LOOP
    PERFORM public.enqueue_storefront_product_cache_target(
      v_merchant,
      'product-' || lpad(i::text, 3, '0')
    );
  END LOOP;

  IF v_has_restricted_writer THEN
    SET LOCAL ROLE baci_cache_invalidation_writer;
  END IF;

  SELECT
    count(*),
    count(*) FILTER (WHERE target_kind <> 'storefront_product'),
    count(*) FILTER (WHERE target_kind = 'storefront_product')
  INTO v_claimed_count, v_broad_count, v_product_count
  FROM public.claim_cache_invalidations(30, 'throughput-mixed-cap');

  IF v_claimed_count <> 20 OR v_broad_count <> 3 OR v_product_count <> 17 THEN
    RAISE EXCEPTION
      'expected 20 claimed (3 broad + 17 products), got % (% broad + % products)',
      v_claimed_count,
      v_broad_count,
      v_product_count;
  END IF;

  -- NULL / default batch size must remain 5.
  SELECT count(*)
  INTO v_default_count
  FROM public.claim_cache_invalidations(NULL, 'throughput-worker-default');

  IF v_has_restricted_writer THEN
    RESET ROLE;
  END IF;

  IF v_default_count <> 5 THEN
    RAISE EXCEPTION
      'expected default claim batch size of 5, got %',
      v_default_count;
  END IF;
END;
$$;

ROLLBACK;
