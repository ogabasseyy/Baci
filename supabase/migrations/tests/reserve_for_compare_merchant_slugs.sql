-- =============================================
-- REGRESSION TEST: platform route prefixes 'for' and 'compare' are reserved
--   Validates 20261201070000_reserve_for_compare_merchant_slugs.sql
--
-- USAGE:
--   psql $DATABASE_URL -f supabase/migrations/tests/reserve_for_compare_merchant_slugs.sql
--   Read-only apart from generate_slug(); wrapped in a transaction that ROLLBACKs.
-- =============================================

BEGIN;

DO $test$
DECLARE
  v_word text;
  v_slug text;
BEGIN
  -- 1. Newly reserved prefixes are blocked (normalized), while longer names stay free.
  IF NOT public.is_reserved_merchant_slug('for')
     OR NOT public.is_reserved_merchant_slug('  FOR ')
     OR NOT public.is_reserved_merchant_slug('compare')
     OR NOT public.is_reserved_merchant_slug(' Compare ') THEN
    RAISE EXCEPTION 'for/compare is not reserved';
  END IF;
  IF public.is_reserved_merchant_slug('for-you-store')
     OR public.is_reserved_merchant_slug('compare-deals') THEN
    RAISE EXCEPTION 'a store name that only contains for/compare was reserved';
  END IF;

  -- 2. Previously reserved slugs remain reserved.
  FOREACH v_word IN ARRAY ARRAY[
    'www','app','api','admin','dashboard','mail','smtp',
    'assets','static','cdn','status','support','help','chat',
    'cart','checkout','auth','login','logout','builder','onboarding','preview',
    'about','contact','blog','pricing','terms','privacy','faq','features','demo',
    'developers','track','invite','reset-password','template-preview','orders',
    'saved','addresses','reviews','wallet','repairs','swap','account',
    'delete-account','images','product','staff',
    'signup','forgot-password','update-password','verify'
  ] LOOP
    IF NOT public.is_reserved_merchant_slug(v_word) THEN
      RAISE EXCEPTION 'previously reserved slug "%" is no longer reserved', v_word;
    END IF;
  END LOOP;

  -- 3. generate_slug() will not hand out 'for' or 'compare'.
  v_slug := public.generate_slug('For');
  IF v_slug = 'for' OR public.is_reserved_merchant_slug(v_slug) THEN
    RAISE EXCEPTION 'generate_slug handed out a reserved slug: "%"', v_slug;
  END IF;
  v_slug := public.generate_slug('Compare');
  IF v_slug = 'compare' OR public.is_reserved_merchant_slug(v_slug) THEN
    RAISE EXCEPTION 'generate_slug handed out a reserved slug: "%"', v_slug;
  END IF;

  -- 4. Existing EXECUTE grants survived.
  IF NOT pg_catalog.has_function_privilege('anon', 'public.is_reserved_merchant_slug(text)', 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('authenticated', 'public.is_reserved_merchant_slug(text)', 'EXECUTE')
     OR NOT pg_catalog.has_function_privilege('service_role', 'public.is_reserved_merchant_slug(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'is_reserved_merchant_slug lost an EXECUTE grant';
  END IF;

  -- 5. No store or retired alias holds 'for' or 'compare'.
  IF EXISTS (SELECT 1 FROM public.merchants WHERE lower(btrim(slug)) IN ('for', 'compare')) THEN
    RAISE EXCEPTION 'a store still holds a reserved slug for/compare';
  END IF;
  IF EXISTS (SELECT 1 FROM public.merchant_slug_aliases WHERE lower(btrim(old_slug)) IN ('for', 'compare')) THEN
    RAISE EXCEPTION 'a retired alias still claims a reserved slug for/compare';
  END IF;

  RAISE NOTICE 'reserve_for_compare_merchant_slugs: ALL ASSERTIONS PASSED';
END;
$test$;

ROLLBACK;
