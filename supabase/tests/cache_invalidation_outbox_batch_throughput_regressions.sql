-- Regression: claim_cache_invalidations allows batches up to 50 so bulk
-- storefront_product backlogs drain ahead of repeated broad re-enqueues while
-- preserving the default batch size (5), broad-first ordering, and restricted
-- writer grants.
BEGIN;
SELECT set_config('request.jwt.claim.role', 'service_role', true);

DO $$
DECLARE
  v_user uuid := 'f9000000-0000-4000-8000-000000000000';
  v_merchant uuid := 'f9000000-0000-4000-8000-000000000001';
  v_fn regprocedure := 'public.claim_cache_invalidations(integer,text)'::regprocedure;
  v_claimed_count integer;
  v_broad_count integer;
  v_product_count integer;
  v_default_count integer;
BEGIN
  IF has_function_privilege('anon', v_fn, 'EXECUTE')
    OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION 'claim_cache_invalidations must remain revoked from anon and authenticated';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_roles
    WHERE rolname = 'baci_cache_invalidation_writer'
  ) THEN
    IF has_function_privilege('service_role', v_fn, 'EXECUTE')
      OR NOT has_function_privilege(
        'baci_cache_invalidation_writer',
        v_fn,
        'EXECUTE'
      ) THEN
      RAISE EXCEPTION 'claim_cache_invalidations must remain granted only to baci_cache_invalidation_writer';
    END IF;
  END IF;

  IF to_regclass('auth.users') IS NOT NULL THEN
    INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
    VALUES (v_user, 'batch-throughput@example.com', '{}', '{}');
  END IF;

  INSERT INTO public.merchants (id, user_id, email, business_name, slug)
  VALUES (
    v_merchant,
    v_user,
    'batch-throughput@example.com',
    'Batch Throughput Shop',
    'batch-throughput-shop'
  );

  PERFORM public.enqueue_storefront_cache_targets(v_merchant);
  FOR i IN 1..60 LOOP
    PERFORM public.enqueue_storefront_product_cache_target(
      v_merchant,
      'product-' || lpad(i::text, 3, '0')
    );
  END LOOP;

  UPDATE public.cache_invalidation_outbox
  SET next_attempt_at = pg_catalog.now() + interval '1 hour'
  WHERE merchant_id <> v_merchant;

  -- Requesting >50 must cap at 50 and include the broad target plus 49 products.
  SELECT
    count(*),
    count(*) FILTER (WHERE target_kind <> 'storefront_product'),
    count(*) FILTER (WHERE target_kind = 'storefront_product')
  INTO v_claimed_count, v_broad_count, v_product_count
  FROM public.claim_cache_invalidations(60, 'throughput-worker-cap');

  IF v_claimed_count <> 50
    OR v_broad_count <> 1
    OR v_product_count <> 49 THEN
    RAISE EXCEPTION
      'expected 50 claimed (1 broad + 49 products), got % (% broad + % products)',
      v_claimed_count,
      v_broad_count,
      v_product_count;
  END IF;

  -- NULL / default batch size must remain 5.
  SELECT count(*)
  INTO v_default_count
  FROM public.claim_cache_invalidations(NULL, 'throughput-worker-default');

  IF v_default_count <> 5 THEN
    RAISE EXCEPTION
      'expected default claim batch size of 5, got %',
      v_default_count;
  END IF;
END;
$$;

ROLLBACK;
