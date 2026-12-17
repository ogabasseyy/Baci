-- Regression test: optimized PDP preflight preserves exact verdict semantics,
-- direct-category vs junction-category precedence, slug vs UUID UNION ALL
-- priority, catalog_nonempty short-circuiting, and EXECUTE privileges.

BEGIN;

SET LOCAL ROLE service_role;
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);

DO $fixtures$
DECLARE
  v_merchant_id constant uuid := '4d19ab10-0000-4000-8000-000000000a01';
  v_empty_merchant_id constant uuid := '4d19ab10-0000-4000-8000-000000000a02';
  v_slugless_merchant_id constant uuid := '4d19ab10-0000-4000-8000-000000000a03';
  v_unpub_merchant_id constant uuid := '4d19ab10-0000-4000-8000-000000000a04';
  v_archived_only_merchant_id constant uuid := '4d19ab10-0000-4000-8000-000000000a05';
  v_direct_cat_id constant uuid := '4d19ab10-0000-4000-8000-000000000a12';
  v_junction_low_cat_id constant uuid := '4d19ab10-0000-4000-8000-000000000a11';
  v_inactive_cat_id constant uuid := '4d19ab10-0000-4000-8000-000000000a13';
  v_active_direct_prod_id constant uuid := '4d19ab10-0000-4000-8000-000000000a21';
  v_inactive_direct_prod_id constant uuid := '4d19ab10-0000-4000-8000-000000000a22';
  v_archived_alias_id constant uuid := '4d19ab10-0000-4000-8000-000000000a23';
  v_slugless_prod_id constant uuid := '4d19ab10-0000-4000-8000-000000000a24';
  v_collision_archived_id constant uuid := '4d19ab10-0000-4000-8000-000000000a25';
  v_collision_active_id constant uuid := '4d19ab10-0000-4000-8000-000000000a26';
  v_uuid_slug_archived_id constant uuid := '4d19ab10-0000-4000-8000-000000000a27';
  v_archived_only_prod_id constant uuid := '4d19ab10-0000-4000-8000-000000000a28';
BEGIN
  INSERT INTO public.merchants (id, email, business_name, slug, is_published)
  VALUES
    (v_merchant_id, 'pdp-opt-live@example.test', 'PDP Opt Live', 'pdp-opt-live', true),
    (v_empty_merchant_id, 'pdp-opt-empty@example.test', 'PDP Opt Empty', 'pdp-opt-empty', true),
    (v_slugless_merchant_id, 'pdp-opt-slugless@example.test', 'PDP Opt Slugless', 'pdp-opt-slugless', true),
    (v_unpub_merchant_id, 'pdp-opt-unpub@example.test', 'PDP Opt Unpub', 'pdp-opt-unpub', false),
    (v_archived_only_merchant_id, 'pdp-opt-archived-only@example.test', 'PDP Opt Archived Only', 'pdp-opt-archived-only', true);

  INSERT INTO public.categories (id, merchant_id, name, slug, is_active)
  VALUES
    (v_junction_low_cat_id, v_merchant_id, 'Junction Low', 'junction-low', true),
    (v_direct_cat_id, v_merchant_id, 'Direct Active', 'direct-active', true),
    (v_inactive_cat_id, v_merchant_id, 'Inactive Direct', 'inactive-direct', false);

  INSERT INTO public.products (id, merchant_id, category_id, parent_product_id, name, slug, price, status)
  VALUES
    (v_active_direct_prod_id, v_merchant_id, v_direct_cat_id, NULL, 'Active Direct', 'active-direct-phone', 100, 'active'),
    (v_inactive_direct_prod_id, v_merchant_id, v_inactive_cat_id, NULL, 'Inactive Direct', 'inactive-direct-phone', 100, 'active'),
    (v_archived_alias_id, v_merchant_id, v_direct_cat_id, v_active_direct_prod_id, 'Old Alias', 'old-alias-phone', 100, 'archived'),
    (v_collision_archived_id, v_merchant_id, v_direct_cat_id, v_active_direct_prod_id, 'Colliding Old', 'Colliding-Slug', 100, 'archived'),
    (v_collision_active_id, v_merchant_id, v_direct_cat_id, NULL, 'Colliding Active', 'colliding-slug', 100, 'active'),
    (v_uuid_slug_archived_id, v_merchant_id, v_direct_cat_id, v_collision_active_id, 'UUID Slug Alias', '4d19ab10-0000-4000-8000-000000000a21', 100, 'archived'),
    (v_slugless_prod_id, v_slugless_merchant_id, NULL, NULL, 'Slugless Active', '   ', 100, 'active'),
    (v_archived_only_prod_id, v_archived_only_merchant_id, NULL, NULL, 'Previously Published Archived', 'previously-published-archived', 100, 'active');

  UPDATE public.products
  SET status = 'archived'
  WHERE id = v_archived_only_prod_id;

  INSERT INTO public.product_categories (product_id, category_id)
  VALUES
    (v_active_direct_prod_id, v_junction_low_cat_id),
    (v_inactive_direct_prod_id, v_junction_low_cat_id);
END;
$fixtures$;

SET LOCAL ROLE anon;
SELECT pg_catalog.set_config('request.jwt.claim.role', 'anon', true);

DO $assertions$
DECLARE
  v_row record;
BEGIN
  -- 1. Direct active category wins over lower-UUID junction category (LATERAL skipped).
  SELECT * INTO v_row
  FROM public.get_storefront_pdp_preflight('pdp-opt-live', '  Active-Direct-Phone  ');
  IF v_row.storefront_status IS DISTINCT FROM 'published'
    OR v_row.catalog_nonempty IS DISTINCT FROM true
    OR v_row.present IS DISTINCT FROM true
    OR v_row.match_kind IS DISTINCT FROM 'active'
    OR v_row.product_id IS DISTINCT FROM '4d19ab10-0000-4000-8000-000000000a21'::uuid
    OR v_row.category_slug IS DISTINCT FROM 'direct-active'
  THEN
    RAISE EXCEPTION 'direct category fast-path mismatch: %', v_row;
  END IF;

  -- 2. UUID lookup resolves the active product even if an archived row shares its UUID as a slug.
  SELECT * INTO v_row
  FROM public.get_storefront_pdp_preflight('pdp-opt-live', '4d19ab10-0000-4000-8000-000000000a21');
  IF v_row.present IS DISTINCT FROM true
    OR v_row.match_kind IS DISTINCT FROM 'active'
    OR v_row.product_id IS DISTINCT FROM '4d19ab10-0000-4000-8000-000000000a21'::uuid
    OR v_row.product_slug IS DISTINCT FROM 'active-direct-phone'
    OR v_row.category_slug IS DISTINCT FROM 'direct-active'
  THEN
    RAISE EXCEPTION 'UUID lookup mismatch: %', v_row;
  END IF;

  -- 3. Inactive direct category still falls back to product_categories junction.
  SELECT * INTO v_row
  FROM public.get_storefront_pdp_preflight('pdp-opt-live', 'inactive-direct-phone');
  IF v_row.present IS DISTINCT FROM true
    OR v_row.category_slug IS DISTINCT FROM 'junction-low'
  THEN
    RAISE EXCEPTION 'relation category fallback mismatch: %', v_row;
  END IF;

  -- 4. Active row wins priority over archived alias sharing the same slug.
  SELECT * INTO v_row
  FROM public.get_storefront_pdp_preflight('pdp-opt-live', 'colliding-slug');
  IF v_row.present IS DISTINCT FROM true
    OR v_row.match_kind IS DISTINCT FROM 'active'
    OR v_row.product_id IS DISTINCT FROM '4d19ab10-0000-4000-8000-000000000a26'::uuid
  THEN
    RAISE EXCEPTION 'slug collision priority mismatch: %', v_row;
  END IF;

  -- 5. Archived alias resolves to active parent via both slug and UUID.
  SELECT * INTO v_row
  FROM public.get_storefront_pdp_preflight('pdp-opt-live', 'old-alias-phone');
  IF v_row.present IS DISTINCT FROM true
    OR v_row.match_kind IS DISTINCT FROM 'alias'
    OR v_row.product_id IS DISTINCT FROM '4d19ab10-0000-4000-8000-000000000a21'::uuid
    OR v_row.category_slug IS DISTINCT FROM 'direct-active'
  THEN
    RAISE EXCEPTION 'archived alias slug mismatch: %', v_row;
  END IF;

  SELECT * INTO v_row
  FROM public.get_storefront_pdp_preflight('pdp-opt-live', '4d19ab10-0000-4000-8000-000000000a23');
  IF v_row.present IS DISTINCT FROM true
    OR v_row.match_kind IS DISTINCT FROM 'alias'
    OR v_row.product_id IS DISTINCT FROM '4d19ab10-0000-4000-8000-000000000a21'::uuid
  THEN
    RAISE EXCEPTION 'archived alias UUID mismatch: %', v_row;
  END IF;

  -- 6. Missing slug: nonempty catalog vs empty catalog vs unpublished vs unknown.
  SELECT * INTO v_row
  FROM public.get_storefront_pdp_preflight('pdp-opt-live', 'does-not-exist');
  IF v_row.storefront_status IS DISTINCT FROM 'published'
    OR v_row.catalog_nonempty IS DISTINCT FROM true
    OR v_row.present IS DISTINCT FROM false
    OR v_row.match_kind IS DISTINCT FROM 'none'
    OR v_row.product_id IS NOT NULL
  THEN
    RAISE EXCEPTION 'nonempty catalog miss mismatch: %', v_row;
  END IF;

  SELECT * INTO v_row
  FROM public.get_storefront_pdp_preflight('pdp-opt-empty', 'does-not-exist');
  IF v_row.storefront_status IS DISTINCT FROM 'published'
    OR v_row.catalog_nonempty IS DISTINCT FROM false
    OR v_row.present IS DISTINCT FROM false
  THEN
    RAISE EXCEPTION 'empty catalog miss mismatch: %', v_row;
  END IF;

  -- Previously published standalone archived product keeps catalog_nonempty=true on miss.
  SELECT * INTO v_row
  FROM public.get_storefront_pdp_preflight('pdp-opt-archived-only', 'does-not-exist');
  IF v_row.storefront_status IS DISTINCT FROM 'published'
    OR v_row.catalog_nonempty IS DISTINCT FROM true
    OR v_row.present IS DISTINCT FROM false
    OR v_row.match_kind IS DISTINCT FROM 'none'
    OR v_row.product_id IS NOT NULL
  THEN
    RAISE EXCEPTION 'archived-only catalog miss mismatch: %', v_row;
  END IF;

  -- 7. Slugless active product matched by UUID keeps catalog_nonempty=false when no slugged products exist.
  SELECT * INTO v_row
  FROM public.get_storefront_pdp_preflight('pdp-opt-slugless', '4d19ab10-0000-4000-8000-000000000a24');
  IF v_row.storefront_status IS DISTINCT FROM 'published'
    OR v_row.catalog_nonempty IS DISTINCT FROM false
    OR v_row.present IS DISTINCT FROM true
    OR v_row.match_kind IS DISTINCT FROM 'active'
  THEN
    RAISE EXCEPTION 'slugless UUID mismatch: %', v_row;
  END IF;

  SELECT * INTO v_row
  FROM public.get_storefront_pdp_preflight('pdp-opt-unpub', 'anything');
  IF v_row.storefront_status IS DISTINCT FROM 'unpublished'
    OR v_row.catalog_nonempty IS DISTINCT FROM false
    OR v_row.present IS DISTINCT FROM false
  THEN
    RAISE EXCEPTION 'unpublished storefront mismatch: %', v_row;
  END IF;

  SELECT * INTO v_row
  FROM public.get_storefront_pdp_preflight('nonexistent-storefront', 'anything');
  IF v_row.storefront_status IS DISTINCT FROM 'unknown'
    OR v_row.catalog_nonempty IS DISTINCT FROM false
    OR v_row.present IS DISTINCT FROM false
  THEN
    RAISE EXCEPTION 'unknown storefront mismatch: %', v_row;
  END IF;
END;
$assertions$;

-- 8. Privilege parity: public RPC callable by anon/authenticated/service_role (not PUBLIC);
--    private RPC restricted to service_role (not PUBLIC/anon/authenticated).
SET LOCAL ROLE service_role;
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);

DO $privileges$
DECLARE
  v_public_oid constant oid := pg_catalog.to_regprocedure(
    'public.get_storefront_pdp_preflight(text, text)'
  )::oid;
  v_private_oid constant oid := pg_catalog.to_regprocedure(
    'private.get_storefront_pdp_preflight(text, text)'
  )::oid;
BEGIN
  IF v_public_oid IS NULL OR v_private_oid IS NULL THEN
    RAISE EXCEPTION 'missing get_storefront_pdp_preflight signature(s)';
  END IF;

  IF NOT pg_catalog.has_function_privilege('anon', v_public_oid, 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege('authenticated', v_public_oid, 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege('service_role', v_public_oid, 'EXECUTE')
    OR pg_catalog.has_function_privilege('anon', v_private_oid, 'EXECUTE')
    OR pg_catalog.has_function_privilege('authenticated', v_private_oid, 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege('service_role', v_private_oid, 'EXECUTE')
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_proc AS proc
      CROSS JOIN LATERAL pg_catalog.aclexplode(
        COALESCE(proc.proacl, pg_catalog.acldefault('f', proc.proowner))
      ) AS acl
      WHERE proc.oid IN (v_public_oid, v_private_oid)
        AND acl.grantee = 0
        AND acl.privilege_type = 'EXECUTE'
    )
  THEN
    RAISE EXCEPTION 'unexpected EXECUTE privilege grant on get_storefront_pdp_preflight';
  END IF;
END;
$privileges$;

ROLLBACK;
