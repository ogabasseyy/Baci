-- Regression & containment suite for PR 3 migrations:
--   20261201163000_experience_products_anon_containment_and_split_generations.sql
--   20261201163100_experience_edge_catalog_projection.sql
--   20261201163200_experience_edge_catalog_search_and_pdp_rpcs.sql
BEGIN;

DO $$
BEGIN
  -- 1. Column-ACL containment invariants on products and product_variants.
  IF has_column_privilege('anon', 'public.products', 'cost_price', 'SELECT') THEN
    RAISE EXCEPTION 'anon still holds SELECT on public.products.cost_price';
  END IF;
  IF has_column_privilege('anon', 'public.product_variants', 'cost_price', 'SELECT') THEN
    RAISE EXCEPTION 'anon still holds SELECT on public.product_variants.cost_price';
  END IF;
  IF NOT has_column_privilege('anon', 'public.products', 'price', 'SELECT') THEN
    RAISE EXCEPTION 'anon lost SELECT on public.products.price';
  END IF;
  IF NOT has_column_privilege('authenticated', 'public.products', 'cost_price', 'SELECT') THEN
    RAISE EXCEPTION 'authenticated lost SELECT on public.products.cost_price';
  END IF;
  IF has_table_privilege('anon', 'public.products', 'INSERT')
     OR has_table_privilege('anon', 'public.products', 'UPDATE')
     OR has_table_privilege('anon', 'public.products', 'DELETE') THEN
    RAISE EXCEPTION 'anon must not hold write privileges on public.products';
  END IF;

  -- 2. Edge catalog RPCs must be SECURITY INVOKER (prosecdef = false) and executable by anon.
  IF (SELECT prosecdef FROM pg_proc WHERE oid = 'public.search_edge_storefront_catalog(uuid,text,text,uuid,text,text,integer,integer)'::regprocedure) THEN
    RAISE EXCEPTION 'search_edge_storefront_catalog must be SECURITY INVOKER';
  END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid = 'public.get_edge_storefront_product(uuid,text,uuid,text,text,uuid)'::regprocedure) THEN
    RAISE EXCEPTION 'get_edge_storefront_product must be SECURITY INVOKER';
  END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid = 'public.get_edge_storefront_availability(uuid,uuid[])'::regprocedure) THEN
    RAISE EXCEPTION 'get_edge_storefront_availability must be SECURITY INVOKER';
  END IF;
  IF has_function_privilege('anon', 'public.experience_owner_serialized_availability_counts(uuid,uuid,bigint,uuid[])', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon must not execute experience_owner_serialized_availability_counts';
  END IF;
END $$;

-- 3. Seed published + unpublished merchants, categories, products, variants, and serialized units.
DO $$
DECLARE
  v_actor uuid := '00000000-0000-4000-8000-0000000ec301';
  v_priv_actor uuid := '00000000-0000-4000-8000-0000000ec308';
  v_pub_merchant uuid := '00000000-0000-4000-8000-0000000ec302';
  v_priv_merchant uuid := '00000000-0000-4000-8000-0000000ec303';
  v_cat uuid := '00000000-0000-4000-8000-0000000ec304';
  v_prod uuid := '00000000-0000-4000-8000-0000000ec305';
  v_var uuid := '00000000-0000-4000-8000-0000000ec306';
  v_priv_prod uuid := '00000000-0000-4000-8000-0000000ec307';
  v_s0 bigint;
  v_a0 bigint;
  v_s1 bigint;
  v_a1 bigint;
  v_s2 bigint;
  v_a2 bigint;
BEGIN
  PERFORM pg_catalog.set_config('app.audit_actor_user_id', v_actor::text, true);
  INSERT INTO auth.users (id, email) VALUES
    (v_actor, 'edge-cat-actor@example.com'),
    (v_priv_actor, 'edge-cat-priv-actor@example.com')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.merchants (id, user_id, email, business_name, slug, payout_currency, is_published)
  VALUES
    (v_pub_merchant, v_actor, 'edge-pub@example.com', 'Edge Pub Store', 'edge-pub-store', 'NGN', true),
    (v_priv_merchant, v_priv_actor, 'edge-priv@example.com', 'Edge Priv Store', 'edge-priv-store', 'NGN', false);

  INSERT INTO public.categories (id, merchant_id, name, slug, is_active)
  VALUES (v_cat, v_pub_merchant, 'Smartphones', 'smartphones', true);

  INSERT INTO public.products (
    id, merchant_id, name, slug, sku, description, price, cost_price,
    brand, condition, category_id, has_variants, manage_stock, stock_quantity,
    images, status
  ) VALUES
    (
      v_prod, v_pub_merchant, 'iPhone 16 Pro', 'iphone-16-pro', 'IP16P-BASE',
      'Flagship titanium smartphone', 1850000, 1520000,
      'Apple', 'new', v_cat, true, true, 5,
      '["https://cdn.usebaci.com/iphone-16-pro.webp"]'::jsonb, 'active'
    ),
    (
      v_priv_prod, v_priv_merchant, 'Secret Prototype', 'secret-prototype', 'SEC-001',
      'Unpublished draft item', 990000, 700000,
      'Apple', 'new', NULL, false, true, 3,
      '[]'::jsonb, 'active'
    );

  INSERT INTO public.product_variants (
    id, product_id, merchant_id, sku, attributes, condition,
    price_override, cost_price, stock_quantity, is_inventory_anchor
  ) VALUES (
    v_var, v_prod, v_pub_merchant, 'IP16P-256-BLK',
    '{"storage":"256GB","color":"Black Titanium"}'::jsonb, 'new',
    1900000, 1550000, 4, false
  );

  SELECT catalog_structure_generation, availability_generation
  INTO STRICT v_s0, v_a0
  FROM public.experience_catalog_generations
  WHERE merchant_id = v_pub_merchant;

  -- Internal cost_price edit must NOT bump public catalog or availability generations.
  UPDATE public.products SET cost_price = 1530000 WHERE id = v_prod;

  SELECT catalog_structure_generation, availability_generation
  INTO STRICT v_s1, v_a1
  FROM public.experience_catalog_generations
  WHERE merchant_id = v_pub_merchant;

  IF v_s1 IS DISTINCT FROM v_s0 OR v_a1 IS DISTINCT FROM v_a0 THEN
    RAISE EXCEPTION 'Internal cost_price update must not bump public generations (%->%, %->%)',
      v_s0, v_s1, v_a0, v_a1;
  END IF;

  -- Pure stock update bumps availability_generation ONLY.
  UPDATE public.product_variants SET stock_quantity = 3 WHERE id = v_var;

  SELECT catalog_structure_generation, availability_generation
  INTO STRICT v_s1, v_a1
  FROM public.experience_catalog_generations
  WHERE merchant_id = v_pub_merchant;

  IF v_s0 IS NULL OR v_a0 IS NULL OR v_s1 IS DISTINCT FROM v_s0 OR NOT (v_a1 > v_a0) THEN
    RAISE EXCEPTION 'Expected stock update to preserve structure_gen (% vs %) and bump avail_gen (% vs %)',
      v_s0, v_s1, v_a0, v_a1;
  END IF;

  -- Structural update on specifications (public non-core column) bumps BOTH generations.
  UPDATE public.products SET specifications = '{"chip":"A18 Pro"}'::jsonb WHERE id = v_prod;

  SELECT catalog_structure_generation, availability_generation
  INTO STRICT v_s2, v_a2
  FROM public.experience_catalog_generations
  WHERE merchant_id = v_pub_merchant;

  IF v_s2 IS NULL OR v_a2 IS NULL OR NOT (v_s2 > v_s1) OR NOT (v_a2 > v_a1) THEN
    RAISE EXCEPTION 'Expected specifications update to bump both structure_gen (% -> %) and avail_gen (% -> %)',
      v_s1, v_s2, v_a1, v_a2;
  END IF;

  -- Parent product with has_variants=true and zero public variants must preserve requiresVariant=true and fail closed on stock.
  INSERT INTO public.products (
    id, merchant_id, name, slug, price, has_variants, manage_stock, status
  ) VALUES (
    '00000000-0000-4000-8000-0000000ec309', v_pub_merchant, 'Empty Variant Parent',
    'empty-variant-parent', 500000, true, false, 'active'
  );

  -- Simple product with inventory_tracking_policy='off', stock=0, and an inventory anchor overriding to serialized_then_unlimited must be inStock=true.
  INSERT INTO public.products (
    id, merchant_id, name, slug, price, has_variants, manage_stock, stock, stock_quantity, inventory_tracking_policy, status
  ) VALUES (
    '00000000-0000-4000-8000-0000000ec310', v_pub_merchant, 'Anchor Unlimited Cable',
    'anchor-unlimited-cable', 15000, false, true, 0, 0, 'off', 'active'
  );
  UPDATE public.product_variants
  SET inventory_tracking_policy = 'serialized_then_unlimited'
  WHERE product_id = '00000000-0000-4000-8000-0000000ec310'
    AND is_inventory_anchor IS TRUE;
  IF NOT FOUND THEN
    INSERT INTO public.product_variants (
      id, product_id, merchant_id, sku, attributes, stock_quantity, inventory_tracking_policy, is_inventory_anchor
    ) VALUES (
      '00000000-0000-4000-8000-0000000ec311', '00000000-0000-4000-8000-0000000ec310', v_pub_merchant,
      'ANCHOR-CABLE', '{}'::jsonb, 0, 'serialized_then_unlimited', true
    );
  END IF;
END $$;

-- 4. Execute PostgREST-equivalent direct SELECTs and RPCs under SET LOCAL ROLE anon.
SET LOCAL ROLE anon;

DO $$
DECLARE
  v_pub_merchant uuid := '00000000-0000-4000-8000-0000000ec302';
  v_priv_merchant uuid := '00000000-0000-4000-8000-0000000ec303';
  v_prod uuid := '00000000-0000-4000-8000-0000000ec305';
  v_denied boolean;
  v_cost numeric;
  v_search jsonb;
  v_missing_cat jsonb;
  v_pdp jsonb;
  v_avail jsonb;
  v_priv_search jsonb;
BEGIN
  v_denied := false;
  BEGIN
    SELECT cost_price INTO v_cost FROM public.products WHERE id = v_prod;
  EXCEPTION WHEN insufficient_privilege THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'anon direct SELECT of products.cost_price succeeded unexpectedly';
  END IF;

  v_denied := false;
  BEGIN
    SELECT cost_price INTO v_cost FROM public.product_variants LIMIT 1;
  EXCEPTION WHEN insufficient_privilege THEN
    v_denied := true;
  END;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'anon direct SELECT of product_variants.cost_price succeeded unexpectedly';
  END IF;

  v_search := public.search_edge_storefront_catalog(
    v_pub_merchant, 'iPhone', 'smartphones', NULL, 'Apple', 'new', 12, 1
  );
  IF (v_search->>'categoryExists')::boolean IS NOT TRUE
     OR jsonb_array_length(v_search->'products') <> 1
     OR (v_search->'facets'->>'totalMatches')::integer <> 1 THEN
    RAISE EXCEPTION 'Unexpected search_edge_storefront_catalog payload: %', v_search;
  END IF;
  IF v_search::text ~* 'cost_?price|1520000|1550000' THEN
    RAISE EXCEPTION 'Catalog search leaked cost_price data: %', v_search;
  END IF;

  v_missing_cat := public.search_edge_storefront_catalog(
    v_pub_merchant, NULL, 'nonexistent-category', NULL, NULL, NULL, 12, 1
  );
  IF (v_missing_cat->>'categoryExists')::boolean IS NOT FALSE
     OR jsonb_array_length(v_missing_cat->'products') <> 0 THEN
    RAISE EXCEPTION 'Unknown category must return categoryExists=false: %', v_missing_cat;
  END IF;

  v_pdp := public.get_edge_storefront_product(
    v_pub_merchant, 'iphone-16-pro', NULL, 'IP16P-256-BLK', 'smartphones', NULL
  );
  IF v_pdp->'product' IS NULL
     OR v_pdp->'product'->>'slug' <> 'iphone-16-pro'
     OR (v_pdp->'product'->'variants'->0->>'inStock')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Unexpected get_edge_storefront_product payload: %', v_pdp;
  END IF;
  IF v_pdp::text ~* 'cost_?price|1520000|1550000' THEN
    RAISE EXCEPTION 'PDP RPC leaked cost_price data: %', v_pdp;
  END IF;

  v_avail := public.get_edge_storefront_availability(
    v_pub_merchant,
    ARRAY[v_prod, '00000000-0000-4000-8000-0000000ec309'::uuid, '00000000-0000-4000-8000-0000000ec310'::uuid]
  );
  IF jsonb_array_length(v_avail->'products') <> 3
     OR (v_avail->'products'->0->>'inStock')::boolean IS NOT TRUE
     OR (v_avail->'products'->1->>'requiresVariant')::boolean IS NOT TRUE
     OR (v_avail->'products'->1->>'inStock')::boolean IS NOT FALSE
     OR (v_avail->'products'->2->>'inStock')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Unexpected get_edge_storefront_availability payload: %', v_avail;
  END IF;

  v_pdp := public.get_edge_storefront_product(v_pub_merchant, 'anchor-unlimited-cable', NULL, NULL, NULL, NULL);
  IF (v_pdp->'product'->>'inStock')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Anchor override serialized_then_unlimited must report inStock=true: %', v_pdp;
  END IF;

  v_pdp := public.get_edge_storefront_product(v_pub_merchant, 'empty-variant-parent', NULL, NULL, NULL, NULL);
  IF (v_pdp->'product'->>'requiresVariant')::boolean IS NOT TRUE
     OR (v_pdp->'product'->>'inStock')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'Empty variant parent must preserve requiresVariant=true and inStock=false: %', v_pdp;
  END IF;

  -- Unpublished merchant must never leak products to anon.
  v_priv_search := public.search_edge_storefront_catalog(v_priv_merchant);
  IF jsonb_array_length(v_priv_search->'products') <> 0
     OR (v_priv_search->>'categoryExists')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'Unpublished merchant leaked products to anon: %', v_priv_search;
  END IF;
END $$;

RESET ROLE;
ROLLBACK;
