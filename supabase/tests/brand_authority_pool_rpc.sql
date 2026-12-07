-- Rollback-only regression & containment suite for
-- 20261207065600_brand_authority_pool_index.sql,
-- 20261207065700_brand_authority_pool_helpers.sql, and
-- 20261207065800_brand_authority_pool_rpc.sql.
BEGIN;

SELECT pg_catalog.set_config('app.audit_actor_user_id', '00000000-0000-4000-8000-0000000ba101', true);
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);
SELECT pg_catalog.set_config('request.jwt.claims', '{"role":"service_role"}', true);

DO $$
DECLARE
  v_proc regprocedure;
  v_prosecdef boolean;
  v_proconfig text[];
  v_idx_valid boolean;
  v_idx_ready boolean;
BEGIN
  FOREACH v_proc IN ARRAY ARRAY[
    'public.normalize_brand_authority_slug_v1(text)'::regprocedure,
    'public.serialize_brand_authority_key_specs_v1(public.product_key_specs)'::regprocedure,
    'public.get_storefront_brand_authority_pool_v1(uuid,text,text[],integer)'::regprocedure
  ] LOOP
    SELECT prosecdef, proconfig INTO v_prosecdef, v_proconfig
    FROM pg_catalog.pg_proc
    WHERE oid = v_proc;

    IF v_prosecdef IS NOT FALSE THEN
      RAISE EXCEPTION '% must be SECURITY INVOKER', v_proc;
    END IF;
    IF v_proconfig IS NULL OR NOT ('search_path=""' = ANY(v_proconfig) OR 'search_path=' = ANY(v_proconfig)) THEN
      RAISE EXCEPTION '% must set search_path = '''' (got %)', v_proc, v_proconfig;
    END IF;
    IF NOT has_function_privilege('anon', v_proc, 'EXECUTE') THEN
      RAISE EXCEPTION 'anon must execute %', v_proc;
    END IF;
    IF NOT has_function_privilege('authenticated', v_proc, 'EXECUTE') THEN
      RAISE EXCEPTION 'authenticated must execute %', v_proc;
    END IF;
  END LOOP;

  SELECT indisvalid, indisready INTO v_idx_valid, v_idx_ready
  FROM pg_catalog.pg_index
  WHERE indexrelid = 'public.idx_products_merchant_brand_norm_active_updated'::regclass;
  IF v_idx_valid IS NOT TRUE OR v_idx_ready IS NOT TRUE THEN
    RAISE EXCEPTION 'idx_products_merchant_brand_norm_active_updated must be valid and ready';
  END IF;
END $$;

INSERT INTO auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) VALUES
  ('00000000-0000-4000-8000-0000000ba101', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'brand-pool-actor@example.test', 'test', now(), now(), now(), '{}', '{}'),
  ('00000000-0000-4000-8000-0000000ba111', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'priv-brand-pool-actor@example.test', 'test', now(), now(), now(), '{}', '{}')
ON CONFLICT (id) DO NOTHING;

SET LOCAL ROLE service_role;

DO $$
DECLARE
  v_actor uuid := '00000000-0000-4000-8000-0000000ba101';
  v_priv_actor uuid := '00000000-0000-4000-8000-0000000ba111';
  v_pub_merchant uuid := '00000000-0000-4000-8000-0000000ba102';
  v_priv_merchant uuid := '00000000-0000-4000-8000-0000000ba103';
  v_cat_active uuid := '00000000-0000-4000-8000-0000000ba104';
  v_cat_inactive uuid := '00000000-0000-4000-8000-0000000ba105';
  v_cat_other uuid := '00000000-0000-4000-8000-0000000ba106';
  v_priv_cat uuid := '00000000-0000-4000-8000-0000000ba107';
  v_p_direct uuid := '00000000-0000-4000-8000-0000000ba201';
  v_p_junction uuid := '00000000-0000-4000-8000-0000000ba202';
  v_p_legacy uuid := '00000000-0000-4000-8000-0000000ba203';
  v_p_serialized uuid := '00000000-0000-4000-8000-0000000ba204';
  v_p_unlimited uuid := '00000000-0000-4000-8000-0000000ba205';
  v_p_variant_strict uuid := '00000000-0000-4000-8000-0000000ba210';
  v_p_child_variant uuid := '00000000-0000-4000-8000-0000000ba206';
  v_p_draft uuid := '00000000-0000-4000-8000-0000000ba207';
  v_p_other_cat uuid := '00000000-0000-4000-8000-0000000ba208';
  v_p_priv uuid := '00000000-0000-4000-8000-0000000ba209';
  v_anchor_strict uuid := '00000000-0000-4000-8000-0000000ba301';
  v_anchor_unlim uuid := '00000000-0000-4000-8000-0000000ba302';
BEGIN
  INSERT INTO public.merchants (id, user_id, email, business_name, slug, payout_currency, is_published)
  VALUES
    (v_pub_merchant, v_actor, 'pub-brand@example.test', 'Pub Brand Store', 'pub-brand-store', 'NGN', true),
    (v_priv_merchant, v_priv_actor, 'priv-brand@example.test', 'Priv Brand Store', 'priv-brand-store', 'NGN', false);

  INSERT INTO public.categories (id, merchant_id, name, slug, is_active) VALUES
    (v_cat_active, v_pub_merchant, 'Smartphones', 'smartphones', true),
    (v_cat_inactive, v_pub_merchant, 'Tablets', 'tablets', false),
    (v_cat_other, v_pub_merchant, 'Laptops', 'laptops', true),
    (v_priv_cat, v_priv_merchant, 'Smartphones', 'smartphones', true);

  INSERT INTO public.products (
    id, merchant_id, name, slug, price, cost_price, brand, condition,
    category, category_id, has_variants, manage_stock, stock, stock_quantity,
    inventory_tracking_policy, is_parent, parent_product_id, status, updated_at
  ) VALUES
    (v_p_direct, v_pub_merchant, 'iPhone 16', 'iphone-16', 1200000, 999999, ' Apple ', 'new',
     NULL, v_cat_active, false, true, 4, 4, 'off', true, NULL, 'active', now() - interval '1 minute'),
    (v_p_junction, v_pub_merchant, 'iPhone 15', 'iphone-15', 950000, 888888, 'iPhone', 'used',
     NULL, NULL, false, true, 2, 2, 'off', false, NULL, 'active', now() - interval '2 minutes'),
    (v_p_legacy, v_pub_merchant, 'iPhone 14', 'iphone-14', 750000, 666666, 'APPLE', 'new',
     'Smartphones', NULL, false, true, 3, 3, 'off', false, NULL, 'active', now() - interval '3 minutes'),
    (v_p_serialized, v_pub_merchant, 'iPhone 16 Pro Serialized', 'iphone-16-pro-ser', 1800000, 1500000, 'Apple', 'new',
     NULL, v_cat_active, false, true, 0, 0, 'off', false, NULL, 'active', now() - interval '4 minutes'),
    (v_p_unlimited, v_pub_merchant, 'iPhone 13 Unlimited', 'iphone-13-unlim', 600000, 500000, 'Apple', 'new',
     NULL, v_cat_active, false, true, 0, 0, 'serialized_then_unlimited', false, NULL, 'active', now() - interval '5 minutes'),
    (v_p_variant_strict, v_pub_merchant, 'iPhone 16 Pro Variant Serialized', 'iphone-16-pro-var-ser', 1750000, 1400000, 'Apple', 'new',
     NULL, v_cat_active, true, true, 7, 7, 'serialized_strict', true, NULL, 'active', now() - interval '6 minutes'),
    (v_p_child_variant, v_pub_merchant, 'iPhone 16 Variant Row', 'iphone-16-var', 1250000, 900000, 'Apple', 'new',
     NULL, v_cat_active, false, true, 5, 5, 'off', false, v_p_direct, 'active', now()),
    (v_p_draft, v_pub_merchant, 'iPhone Draft', 'iphone-draft', 990000, 700000, 'Apple', 'new',
     NULL, v_cat_active, false, true, 5, 5, 'off', false, NULL, 'draft', now()),
    (v_p_other_cat, v_pub_merchant, 'MacBook Pro', 'macbook-pro', 2500000, 2000000, 'Apple', 'new',
     NULL, v_cat_other, false, true, 5, 5, 'off', false, NULL, 'active', now()),
    (v_p_priv, v_priv_merchant, 'Secret iPhone', 'secret-iphone', 990000, 700000, 'Apple', 'new',
     NULL, v_priv_cat, false, true, 5, 5, 'off', false, NULL, 'active', now());

  INSERT INTO public.product_categories (product_id, category_id)
  VALUES (v_p_junction, v_cat_active);

  INSERT INTO public.product_key_specs (product_id, chipset, ram_gb)
  VALUES (v_p_direct, 'A18', 8);

  -- Update or create inventory anchor variants for serialized simple products.
  UPDATE public.product_variants
  SET inventory_tracking_policy = 'serialized_strict'
  WHERE product_id = v_p_serialized AND is_inventory_anchor IS TRUE;
  IF NOT FOUND THEN
    INSERT INTO public.product_variants (
      id, product_id, merchant_id, sku, attributes, stock_quantity, condition, inventory_tracking_policy, is_inventory_anchor
    ) VALUES (
      v_anchor_strict, v_p_serialized, v_pub_merchant, 'ANCHOR-STR', '{"role":"anchor"}'::jsonb, 0, 'new', 'serialized_strict', true
    );
  END IF;

  SELECT id INTO v_anchor_strict
  FROM public.product_variants
  WHERE product_id = v_p_serialized AND is_inventory_anchor IS TRUE;

  INSERT INTO public.variant_inventory (
    variant_id, merchant_id, identifier_type, identifier_value, status
  ) VALUES
    (v_anchor_strict, v_pub_merchant, 'serial', 'SER-POOL-001', 'available'),
    (v_anchor_strict, v_pub_merchant, 'serial', 'SER-POOL-002', 'available');

  UPDATE public.product_variants
  SET inventory_tracking_policy = 'serialized_then_unlimited'
  WHERE product_id = v_p_unlimited AND is_inventory_anchor IS TRUE;
  IF NOT FOUND THEN
    INSERT INTO public.product_variants (
      id, product_id, merchant_id, sku, attributes, stock_quantity, condition, inventory_tracking_policy, is_inventory_anchor
    ) VALUES (
      v_anchor_unlim, v_p_unlimited, v_pub_merchant, 'ANCHOR-UNLIM', '{"role":"anchor"}'::jsonb, 0, 'new', 'serialized_then_unlimited', true
    );
  END IF;
END $$;

SET LOCAL ROLE anon;
SELECT pg_catalog.set_config('request.jwt.claim.role', 'anon', true);
SELECT pg_catalog.set_config('request.jwt.claims', '{"role":"anon"}', true);

DO $$
DECLARE
  v_pub_merchant uuid := '00000000-0000-4000-8000-0000000ba102';
  v_priv_merchant uuid := '00000000-0000-4000-8000-0000000ba103';
  v_res jsonb;
  v_empty jsonb;
  v_unavail jsonb;
  v_priv jsonb;
  v_over jsonb;
  v_ser jsonb;
  v_unlim jsonb;
  v_var_strict jsonb;
  v_direct jsonb;
BEGIN
  -- 1. Published merchant + active category returns all 6 category/brand-matched rows (never child variants, drafts, wrong category, or cost_price).
  v_res := public.get_storefront_brand_authority_pool_v1(
    v_pub_merchant,
    'smartphones',
    ARRAY['Apple', 'iPhone'],
    300
  );
  IF (v_res->>'categoryAvailable')::boolean IS NOT TRUE
     OR (v_res->>'truncated')::boolean IS NOT FALSE
     OR jsonb_array_length(v_res->'products') <> 6 THEN
    RAISE EXCEPTION 'Unexpected brand pool result: %', v_res;
  END IF;
  IF v_res::text ~* 'cost_?price|999999|888888|666666|1500000|1400000|500000' THEN
    RAISE EXCEPTION 'Brand pool RPC leaked cost_price data: %', v_res;
  END IF;

  -- Verify serialized_strict product got its 2 available serialized units hydrated.
  SELECT elem INTO v_ser
  FROM jsonb_array_elements(v_res->'products') elem
  WHERE elem->>'id' = '00000000-0000-4000-8000-0000000ba204';
  IF (v_ser->>'stock')::integer <> 2
     OR (v_ser->>'stock_quantity')::integer <> 2
     OR (v_ser->>'manage_stock')::boolean IS NOT TRUE
     OR v_ser->>'inventory_tracking_policy' <> 'serialized_strict'
     OR (v_ser->>'serialized_stock_hydrated')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Serialized strict hydration mismatch: %', v_ser;
  END IF;

  -- Verify variant-bearing product with product-level serialized_strict policy preserves root stock.
  SELECT elem INTO v_var_strict
  FROM jsonb_array_elements(v_res->'products') elem
  WHERE elem->>'id' = '00000000-0000-4000-8000-0000000ba210';
  IF (v_var_strict->>'stock')::integer <> 7
     OR (v_var_strict->>'stock_quantity')::integer <> 7
     OR (v_var_strict->>'manage_stock')::boolean IS NOT TRUE
     OR v_var_strict ? 'quantity'
     OR v_var_strict ? 'track_quantity' THEN
    RAISE EXCEPTION 'Variant-bearing serialized_strict product must preserve root stock: %', v_var_strict;
  END IF;

  -- Verify serialized_then_unlimited product with 0 units gets 9999 and manage_stock=false.
  SELECT elem INTO v_unlim
  FROM jsonb_array_elements(v_res->'products') elem
  WHERE elem->>'id' = '00000000-0000-4000-8000-0000000ba205';
  IF (v_unlim->>'stock')::integer <> 9999
     OR (v_unlim->>'manage_stock')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'Serialized unlimited hydration mismatch: %', v_unlim;
  END IF;

  -- Verify product_key_specs embedded cleanly.
  SELECT elem INTO v_direct
  FROM jsonb_array_elements(v_res->'products') elem
  WHERE elem->>'id' = '00000000-0000-4000-8000-0000000ba201';
  IF v_direct->'product_key_specs'->>'chipset' <> 'A18' THEN
    RAISE EXCEPTION 'Missing product_key_specs in brand pool row: %', v_direct;
  END IF;

  -- 2. Active category with zero matching brand rows distinguishes from unavailable category.
  v_empty := public.get_storefront_brand_authority_pool_v1(
    v_pub_merchant,
    'smartphones',
    ARRAY['Samsung'],
    300
  );
  IF (v_empty->>'categoryAvailable')::boolean IS NOT TRUE
     OR jsonb_array_length(v_empty->'products') <> 0 THEN
    RAISE EXCEPTION 'Active empty category mismatch: %', v_empty;
  END IF;

  -- 3. Inactive category fails closed with categoryAvailable=false.
  v_unavail := public.get_storefront_brand_authority_pool_v1(
    v_pub_merchant,
    'tablets',
    ARRAY['Apple'],
    300
  );
  IF (v_unavail->>'categoryAvailable')::boolean IS NOT FALSE
     OR jsonb_array_length(v_unavail->'products') <> 0 THEN
    RAISE EXCEPTION 'Inactive category must return categoryAvailable=false: %', v_unavail;
  END IF;

  -- 4. Unpublished merchant fails closed with categoryAvailable=false.
  v_priv := public.get_storefront_brand_authority_pool_v1(
    v_priv_merchant,
    'smartphones',
    ARRAY['Apple'],
    300
  );
  IF (v_priv->>'categoryAvailable')::boolean IS NOT FALSE
     OR jsonb_array_length(v_priv->'products') <> 0 THEN
    RAISE EXCEPTION 'Unpublished merchant leaked data: %', v_priv;
  END IF;

  -- 5. Sentinel truncation at p_max_products + 1.
  v_over := public.get_storefront_brand_authority_pool_v1(
    v_pub_merchant,
    'smartphones',
    ARRAY['Apple', 'iPhone'],
    2
  );
  IF (v_over->>'categoryAvailable')::boolean IS NOT TRUE
     OR (v_over->>'truncated')::boolean IS NOT TRUE
     OR jsonb_array_length(v_over->'products') <> 3 THEN
    RAISE EXCEPTION 'Expected p_max_products + 1 sentinel (3 rows, truncated=true), got: %', v_over;
  END IF;
END $$;

RESET ROLE;
ROLLBACK;
