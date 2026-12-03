-- Transactional SQL regression test for Phase 1 Customizable Pay on Delivery
-- rules, precedence, subtotal bounds, target lifecycle, and order enforcement.
BEGIN;

DO $$
DECLARE
  v_merchant uuid := gen_random_uuid();
  v_brand_tecno uuid := gen_random_uuid();
  v_brand_apple uuid := gen_random_uuid();
  v_cat_accessories uuid := gen_random_uuid();
  v_cat_chargers uuid := gen_random_uuid();
  v_cat_parent_deny uuid := gen_random_uuid();
  v_cat_child_allow uuid := gen_random_uuid();
  v_brand_null_active uuid := gen_random_uuid();
  v_prod_tecno_ok uuid := gen_random_uuid();
  v_prod_tecno_deny uuid := gen_random_uuid();
  v_prod_charger uuid := gen_random_uuid();
  v_prod_dual_cat uuid := gen_random_uuid();
  v_prod_null_brand uuid := gen_random_uuid();
  v_prod_iphone uuid := gen_random_uuid();
  v_offer_tecno_used uuid := gen_random_uuid();
  v_eval jsonb;
  v_rule_version_before bigint;
  v_rule_version_after bigint;
  v_settings_version_before bigint;
  v_settings_version_after bigint;
  v_binding_def text;
BEGIN
  -- Canonical audit triggers on merchants/products/orders require a JWT actor (SQLSTATE 28000 without one).
  PERFORM pg_catalog.set_config('request.jwt.claims', '{"role":"service_role"}', true);

  INSERT INTO public.merchants (id, email, business_name, slug, payout_currency)
  VALUES (v_merchant, 'pod-p1-' || left(v_merchant::text, 8) || '@example.test', 'POD Phase1 Test Store', 'pod-p1-' || left(v_merchant::text, 8), 'NGN');

  INSERT INTO public.merchant_feature_settings (merchant_id, pay_on_delivery_enabled)
  VALUES (v_merchant, true)
  ON CONFLICT (merchant_id) DO UPDATE SET pay_on_delivery_enabled = true;

  INSERT INTO public.pay_on_delivery_settings (merchant_id, currency, minimum_product_subtotal)
  VALUES (v_merchant, 'NGN', 15000)
  ON CONFLICT (merchant_id) DO UPDATE
  SET currency = 'NGN', minimum_product_subtotal = 15000;

  INSERT INTO public.brands (id, merchant_id, name, slug, is_active) VALUES
    (v_brand_tecno, v_merchant, 'Tecno', 'tecno-' || left(v_merchant::text, 6), true),
    (v_brand_apple, v_merchant, 'Apple', 'apple-' || left(v_merchant::text, 6), true),
    (v_brand_null_active, v_merchant, 'NullableBrand', 'null-brand-' || left(v_merchant::text, 6), NULL);

  INSERT INTO public.categories (id, merchant_id, name, slug, parent_id, is_active) VALUES
    (v_cat_accessories, v_merchant, 'Accessories', 'acc-' || left(v_merchant::text, 6), NULL, true),
    (v_cat_chargers, v_merchant, 'Chargers', 'chg-' || left(v_merchant::text, 6), v_cat_accessories, true),
    (v_cat_parent_deny, v_merchant, 'ParentDeny', 'pdeny-' || left(v_merchant::text, 6), NULL, true),
    (v_cat_child_allow, v_merchant, 'ChildAllow', 'callow-' || left(v_merchant::text, 6), v_cat_parent_deny, true);

  INSERT INTO public.products (id, merchant_id, name, slug, price, status, brand_id, category_id) VALUES
    (v_prod_tecno_ok, v_merchant, 'Tecno Camon 30', 'tecno-camon-' || left(v_merchant::text, 6), 320000, 'active', v_brand_tecno, NULL),
    (v_prod_tecno_deny, v_merchant, 'Tecno Phantom Fold', 'tecno-fold-' || left(v_merchant::text, 6), 1500000, 'active', v_brand_tecno, NULL),
    (v_prod_charger, v_merchant, 'Fast Charger', 'charger-' || left(v_merchant::text, 6), 18000, 'active', NULL, v_cat_chargers),
    (v_prod_dual_cat, v_merchant, 'Dual Category Item', 'dual-cat-' || left(v_merchant::text, 6), 50000, 'active', NULL, v_cat_parent_deny),
    (v_prod_null_brand, v_merchant, 'Null Brand Item', 'null-brand-item-' || left(v_merchant::text, 6), 45000, 'active', v_brand_null_active, NULL),
    (v_prod_iphone, v_merchant, 'iPhone 16 Pro Max', 'iphone-16-' || left(v_merchant::text, 6), 1650000, 'active', v_brand_apple, NULL);

  -- Attach dual-category item directly to BOTH parent and child categories
  INSERT INTO public.product_categories (product_id, category_id)
  VALUES (v_prod_dual_cat, v_cat_child_allow);

  -- Selective by default (no rules yet -> denied)
  v_eval := private.evaluate_pay_on_delivery_catalog_v1(v_merchant, ARRAY[v_prod_tecno_ok], 320000, 'NGN');
  IF (v_eval ->> 'eligible')::boolean IS NOT FALSE OR (v_eval ->> 'reasonCode') <> 'POD_CART_ITEM_INELIGIBLE' THEN
    RAISE EXCEPTION 'Expected selective default deny, got: %', v_eval;
  END IF;

  -- Allow Tecno brand up to 1,000,000 + Deny specific Phantom Fold + Allow Accessories parent category
  INSERT INTO public.pay_on_delivery_rules (merchant_id, target_type, brand_id, effect, maximum_product_subtotal, active)
  VALUES (v_merchant, 'brand', v_brand_tecno, 'allow', 1000000, true);

  INSERT INTO public.pay_on_delivery_rules (merchant_id, target_type, product_id, effect, active)
  VALUES (v_merchant, 'product', v_prod_tecno_deny, 'deny', true);

  INSERT INTO public.pay_on_delivery_rules (merchant_id, target_type, category_id, effect, active)
  VALUES (v_merchant, 'category', v_cat_accessories, 'allow', true);

  INSERT INTO public.pay_on_delivery_rules (merchant_id, target_type, category_id, effect, active)
  VALUES
    (v_merchant, 'category', v_cat_parent_deny, 'deny', true),
    (v_merchant, 'category', v_cat_child_allow, 'allow', true);

  INSERT INTO public.pay_on_delivery_rules (merchant_id, target_type, brand_id, effect, active)
  VALUES (v_merchant, 'brand', v_brand_null_active, 'allow', true);

  -- 1. Tecno Camon + Charger (child category inherits Accessories allow) -> eligible!
  v_eval := private.evaluate_pay_on_delivery_catalog_v1(v_merchant, ARRAY[v_prod_tecno_ok, v_prod_charger], 338000, 'NGN');
  IF (v_eval ->> 'eligible')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Expected eligible POD cart, got: %', v_eval;
  END IF;

  -- 2. Product deny overrides Brand allow
  v_eval := private.evaluate_pay_on_delivery_catalog_v1(v_merchant, ARRAY[v_prod_tecno_deny], 500000, 'NGN');
  IF (v_eval ->> 'eligible')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'Expected product deny to override brand allow, got: %', v_eval;
  END IF;

  -- 3. Brand max subtotal bound enforced
  v_eval := private.evaluate_pay_on_delivery_catalog_v1(v_merchant, ARRAY[v_prod_tecno_ok], 1200000, 'NGN');
  IF (v_eval ->> 'reasonCode') <> 'POD_PRODUCT_SUBTOTAL_ABOVE_MAXIMUM' THEN
    RAISE EXCEPTION 'Expected POD_PRODUCT_SUBTOTAL_ABOVE_MAXIMUM, got: %', v_eval;
  END IF;

  -- 4. Mixed cart returns per-item itemEligibility map
  v_eval := private.evaluate_pay_on_delivery_catalog_v1(v_merchant, ARRAY[v_prod_tecno_ok, v_prod_iphone], 1970000, 'NGN');
  IF (v_eval -> 'itemEligibility' ->> v_prod_tecno_ok::text) <> 'true'
     OR (v_eval -> 'itemEligibility' ->> v_prod_iphone::text) <> 'false' THEN
    RAISE EXCEPTION 'Expected mixed itemEligibility map, got: %', v_eval;
  END IF;

  -- 5. Direct parent deny + direct child allow: child shadows ancestor and allows POD
  v_eval := private.evaluate_pay_on_delivery_catalog_v1(v_merchant, ARRAY[v_prod_dual_cat], 50000, 'NGN');
  IF (v_eval ->> 'eligible')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Expected child category allow to shadow parent category deny on direct dual assignment, got: %', v_eval;
  END IF;

  -- 6. Nullable brand is_active = NULL is treated as inactive (denied)
  v_eval := private.evaluate_pay_on_delivery_catalog_v1(v_merchant, ARRAY[v_prod_null_brand], 45000, 'NGN');
  IF (v_eval ->> 'eligible')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'Expected NULL is_active brand target to be treated as inactive, got: %', v_eval;
  END IF;

  -- 7. check_pay_on_delivery_catalog_eligibility_v1 applies p_discount_amount to podGroupSummary
  v_eval := public.check_pay_on_delivery_catalog_eligibility_v1(
    v_merchant,
    jsonb_build_array(
      jsonb_build_object('productId', v_prod_charger, 'quantity', 1),
      jsonb_build_object('productId', v_prod_iphone, 'quantity', 1)
    ),
    'NGN',
    5000
  );
  IF (v_eval -> 'podGroupSummary' ->> 'subtotal') <> '13000.00'
     OR (v_eval -> 'podGroupSummary' ->> 'eligible')::boolean IS NOT FALSE
     OR (v_eval -> 'podGroupSummary' ->> 'reasonCode') <> 'POD_PRODUCT_SUBTOTAL_BELOW_MINIMUM' THEN
    RAISE EXCEPTION 'Expected podGroupSummary to subtract discount and enforce minimum, got: %', v_eval;
  END IF;

  -- 7b. Selected offer price overrides parent product price for subtotal bounds
  INSERT INTO public.product_offers (id, product_id, merchant_id, condition, price, stock_quantity, status)
  VALUES (v_offer_tecno_used, v_prod_tecno_ok, v_merchant, 'used', 150000, 3, 'active');

  v_eval := public.check_pay_on_delivery_catalog_eligibility_v1(
    v_merchant,
    jsonb_build_array(
      jsonb_build_object('productId', v_prod_tecno_ok, 'offerId', v_offer_tecno_used, 'quantity', 6)
    ),
    'NGN',
    0
  );
  -- 6 * 150,000 = 900,000 <= 1,000,000 brand max (whereas parent 6 * 320,000 = 1,920,000 would fail!)
  IF (v_eval ->> 'eligible')::boolean IS NOT TRUE
     OR (v_eval -> 'podGroupSummary' ->> 'subtotal') <> '900000.00' THEN
    RAISE EXCEPTION 'Expected offer price (150000 * 6 = 900000) to govern subtotal bounds, got: %', v_eval;
  END IF;

  -- 8. Archiving a product deactivates its rule AND increments row_version + settings_version
  SELECT row_version INTO v_rule_version_before
  FROM public.pay_on_delivery_rules
  WHERE product_id = v_prod_tecno_deny;

  SELECT settings_version INTO v_settings_version_before
  FROM public.pay_on_delivery_settings
  WHERE merchant_id = v_merchant;

  UPDATE public.products SET status = 'archived' WHERE id = v_prod_tecno_deny;

  SELECT row_version INTO v_rule_version_after
  FROM public.pay_on_delivery_rules
  WHERE product_id = v_prod_tecno_deny;

  SELECT settings_version INTO v_settings_version_after
  FROM public.pay_on_delivery_settings
  WHERE merchant_id = v_merchant;

  IF EXISTS (SELECT 1 FROM public.pay_on_delivery_rules WHERE product_id = v_prod_tecno_deny AND active IS TRUE) THEN
    RAISE EXCEPTION 'Expected archived product rule to deactivate';
  END IF;
  IF v_rule_version_after <= v_rule_version_before THEN
    RAISE EXCEPTION 'Expected product lifecycle deactivation to advance row_version (% -> %)', v_rule_version_before, v_rule_version_after;
  END IF;
  IF v_settings_version_after <= v_settings_version_before THEN
    RAISE EXCEPTION 'Expected product lifecycle deactivation to advance settings_version (% -> %)', v_settings_version_before, v_settings_version_after;
  END IF;

  -- 9. Transitioning brand is_active from true -> NULL deactivates rule and advances versions
  SELECT settings_version INTO v_settings_version_before
  FROM public.pay_on_delivery_settings
  WHERE merchant_id = v_merchant;

  UPDATE public.brands SET is_active = NULL WHERE id = v_brand_tecno;

  SELECT settings_version INTO v_settings_version_after
  FROM public.pay_on_delivery_settings
  WHERE merchant_id = v_merchant;

  IF EXISTS (SELECT 1 FROM public.pay_on_delivery_rules WHERE brand_id = v_brand_tecno AND active IS TRUE) THEN
    RAISE EXCEPTION 'Expected brand is_active -> NULL to deactivate brand rule';
  END IF;
  IF v_settings_version_after <= v_settings_version_before THEN
    RAISE EXCEPTION 'Expected brand lifecycle deactivation to advance settings_version';
  END IF;

  -- 10. Confirm surgical subset patches are active on both cart RPCs
  v_binding_def := pg_catalog.pg_get_functiondef(
    'public.create_storefront_order_with_cart_binding(text,uuid,integer,jsonb)'::pg_catalog.regprocedure
  );
  IF pg_catalog.strpos(v_binding_def, '-- Subset checkout support (POD multi-cart).') = 0
     OR pg_catalog.strpos(v_binding_def, 'commerce_cart_filter_checkout_snapshot') = 0 THEN
    RAISE EXCEPTION 'Expected create_storefront_order_with_cart_binding subset checkout patch to be active';
  END IF;

  v_binding_def := pg_catalog.pg_get_functiondef(
    'public.commerce_cart_prepare_checkout(uuid,integer,text)'::pg_catalog.regprocedure
  );
  IF pg_catalog.strpos(v_binding_def, 'Exclude subset sessions from whole-cart reuse.') = 0
     OR pg_catalog.strpos(v_binding_def, 'selected_line_ids IS NULL') = 0 THEN
    RAISE EXCEPTION 'Expected commerce_cart_prepare_checkout to exclude subset sessions from whole-cart reuse';
  END IF;

  -- 11. Confirm order_items POD trigger and deferred validation-queue constraint trigger exist
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_trigger AS t
    INNER JOIN pg_catalog.pg_class AS c ON c.oid = t.tgrelid
    INNER JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'order_items'
      AND t.tgname = 'order_items_enforce_pay_on_delivery_catalog_rules'
      AND NOT t.tgisinternal
  ) THEN
    RAISE EXCEPTION 'Expected order_items_enforce_pay_on_delivery_catalog_rules trigger on public.order_items';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_trigger AS t
    INNER JOIN pg_catalog.pg_class AS c ON c.oid = t.tgrelid
    INNER JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname = 'private'
      AND c.relname = 'pay_on_delivery_order_validation_queue'
      AND t.tgname = 'pay_on_delivery_order_validation_queue_enforce'
      AND NOT t.tgisinternal
  ) THEN
    RAISE EXCEPTION 'Expected pay_on_delivery_order_validation_queue_enforce constraint trigger on private.pay_on_delivery_order_validation_queue';
  END IF;

  -- 12. Legacy master-switch write on merchant_feature_settings advances settings_version
  SELECT settings_version INTO v_settings_version_before
  FROM public.pay_on_delivery_settings
  WHERE merchant_id = v_merchant;

  UPDATE public.merchant_feature_settings
  SET pay_on_delivery_enabled = false
  WHERE merchant_id = v_merchant;

  SELECT settings_version INTO v_settings_version_after
  FROM public.pay_on_delivery_settings
  WHERE merchant_id = v_merchant;

  IF v_settings_version_after <= v_settings_version_before THEN
    RAISE EXCEPTION 'Expected legacy merchant_feature_settings master-switch write to advance settings_version (% -> %)', v_settings_version_before, v_settings_version_after;
  END IF;

  -- 13. Deleting a product referenced by a historical POD order succeeds via ON DELETE SET NULL
  UPDATE public.merchant_feature_settings
  SET pay_on_delivery_enabled = true
  WHERE merchant_id = v_merchant;

  DECLARE
    v_hist_order uuid := gen_random_uuid();
    v_hist_product uuid := gen_random_uuid();
  BEGIN
    INSERT INTO public.products (id, merchant_id, name, slug, price, status, category_id)
    VALUES (v_hist_product, v_merchant, 'Deletable Charger', 'del-chg-' || left(v_merchant::text, 6), 25000, 'active', v_cat_chargers);

    INSERT INTO public.orders (id, merchant_id, order_number, customer_name, customer_email, subtotal, total, currency, payment_method, payment_status, shipping_status)
    VALUES (v_hist_order, v_merchant, 'POD-HIST-' || left(v_hist_order::text, 8), 'POD Buyer', 'pod-buyer@example.test', 25000, 25000, 'NGN', 'pay_on_delivery', 'unpaid', 'pending');

    INSERT INTO public.order_items (order_id, product_id, name, quantity, price)
    VALUES (v_hist_order, v_hist_product, 'Deletable Charger', 1, 25000);

    SET CONSTRAINTS ALL IMMEDIATE;

    -- Deleting the product must NOT roll back on the historical order_items FK SET NULL
    DELETE FROM public.products WHERE id = v_hist_product;
    SET CONSTRAINTS ALL IMMEDIATE;

    IF NOT EXISTS (
      SELECT 1 FROM public.order_items WHERE order_id = v_hist_order AND product_id IS NULL
    ) THEN
      RAISE EXCEPTION 'Expected historical POD order_items row to unlink product_id to NULL on product deletion';
    END IF;
  END;

  -- 14. VAT relief inside server-authenticated baci_transaction_discount is excluded from merchandise subtotal deduction
  DECLARE
    v_vat_order uuid := gen_random_uuid();
    v_vat_product uuid := gen_random_uuid();
    v_vat_min_before numeric(20, 2);
  BEGIN
    SELECT minimum_product_subtotal INTO v_vat_min_before
    FROM public.pay_on_delivery_settings
    WHERE merchant_id = v_merchant;

    UPDATE public.pay_on_delivery_settings
    SET minimum_product_subtotal = 98000
    WHERE merchant_id = v_merchant;

    INSERT INTO public.products (id, merchant_id, name, slug, price, status, category_id)
    VALUES (v_vat_product, v_merchant, 'Negotiated Charger', 'neg-chg-' || left(v_merchant::text, 6), 100000, 'active', v_cat_chargers);

    INSERT INTO public.orders (id, merchant_id, order_number, customer_name, customer_email, subtotal, discount_amount, tax_amount, total, currency, payment_method, payment_status, shipping_status)
    VALUES (v_vat_order, v_merchant, 'POD-VAT-' || left(v_vat_order::text, 8), 'VAT Buyer', 'vat-buyer@example.test', 100000, 2150, 7500, 105350, 'NGN', 'card', 'unpaid', 'pending');

    INSERT INTO public.order_items (order_id, product_id, name, quantity, price)
    VALUES (v_vat_order, v_vat_product, 'Negotiated Charger', 1, 100000);

    -- Verify 98,000 minimum rejects when discount_amount = 2,150 has NO vatRelief (97,850 < 98,000)
    BEGIN
      UPDATE public.orders SET payment_method = 'pay_on_delivery' WHERE id = v_vat_order;
      SET CONSTRAINTS ALL IMMEDIATE;
      RAISE EXCEPTION 'Expected POD minimum 98000 to reject 97850 subtotal without VAT relief';
    EXCEPTION
      WHEN SQLSTATE 'P0001' THEN
        IF SQLERRM <> 'pod_subtotal_below_minimum' THEN
          RAISE;
        END IF;
    END;

    -- With server-authenticated VAT relief (150), merchandise discount is 2,000 -> 98,000 meets 98,000 minimum
    ALTER TABLE public.orders DISABLE TRIGGER sanitize_storefront_transaction_discount_metadata;
    UPDATE public.orders
    SET ad_tracking = jsonb_build_object(
      'baci_transaction_discount',
      jsonb_build_object(
        'version', 3,
        'lineDiscounts', jsonb_build_array(
          jsonb_build_object(
            'lineId', 1,
            'productId', v_vat_product,
            'merchandiseDiscount', 2000,
            'vatRelief', 150
          )
        )
      )
    )
    WHERE id = v_vat_order;
    ALTER TABLE public.orders ENABLE TRIGGER sanitize_storefront_transaction_discount_metadata;

    UPDATE public.orders SET payment_method = 'pay_on_delivery' WHERE id = v_vat_order;
    SET CONSTRAINTS ALL IMMEDIATE;

    -- Restore original minimum
    UPDATE public.pay_on_delivery_settings
    SET minimum_product_subtotal = v_vat_min_before
    WHERE merchant_id = v_merchant;
  END;

  -- 15. Subset checkout RPC grants EXECUTE to commerce_cart_shopper and service_role (matching whole-cart prepare)
  IF NOT pg_catalog.has_function_privilege(
    'commerce_cart_shopper',
    'public.commerce_cart_prepare_checkout_subset(uuid,integer,text,uuid[])',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Expected commerce_cart_shopper to have EXECUTE on commerce_cart_prepare_checkout_subset';
  END IF;
  IF pg_catalog.has_function_privilege(
    'authenticated',
    'public.commerce_cart_prepare_checkout_subset(uuid,integer,text,uuid[])',
    'EXECUTE'
  ) OR pg_catalog.has_function_privilege(
    'anon',
    'public.commerce_cart_prepare_checkout_subset(uuid,integer,text,uuid[])',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Expected authenticated/anon NOT to have EXECUTE on commerce_cart_prepare_checkout_subset';
  END IF;

  -- 16. Changing merchants.payout_currency reconciles POD currency, resets old-denomination bounds, and advances versions
  DECLARE
    v_rule_id uuid;
    v_cur_ver_before bigint;
    v_cur_ver_after bigint;
    v_cur_rule_ver_before bigint;
    v_cur_rule_ver_after bigint;
    v_cur_min numeric(20, 2);
    v_cur_rule_max numeric(20, 2);
    v_cur_code text;
  BEGIN
    UPDATE public.pay_on_delivery_settings
    SET minimum_product_subtotal = 15000, maximum_product_subtotal = 500000
    WHERE merchant_id = v_merchant;

    SELECT id, row_version INTO v_rule_id, v_cur_rule_ver_before
    FROM public.pay_on_delivery_rules
    WHERE merchant_id = v_merchant AND target_type = 'category' AND category_id = v_cat_accessories;

    UPDATE public.pay_on_delivery_rules
    SET maximum_product_subtotal = 250000
    WHERE id = v_rule_id;

    SELECT settings_version INTO v_cur_ver_before
    FROM public.pay_on_delivery_settings
    WHERE merchant_id = v_merchant;

    SELECT row_version INTO v_cur_rule_ver_before
    FROM public.pay_on_delivery_rules
    WHERE id = v_rule_id;

    UPDATE public.merchants
    SET payout_currency = 'USD'
    WHERE id = v_merchant;

    SELECT currency, minimum_product_subtotal, settings_version
    INTO v_cur_code, v_cur_min, v_cur_ver_after
    FROM public.pay_on_delivery_settings
    WHERE merchant_id = v_merchant;

    SELECT maximum_product_subtotal, row_version
    INTO v_cur_rule_max, v_cur_rule_ver_after
    FROM public.pay_on_delivery_rules
    WHERE id = v_rule_id;

    IF v_cur_code <> 'USD' OR v_cur_min IS NOT NULL OR v_cur_ver_after <= v_cur_ver_before THEN
      RAISE EXCEPTION 'Expected merchant payout_currency update to sync POD currency to USD, clear bounds, and bump settings_version (got currency=%, min=%, ver=%->%)',
        v_cur_code, v_cur_min, v_cur_ver_before, v_cur_ver_after;
    END IF;
    IF v_cur_rule_max IS NOT NULL OR v_cur_rule_ver_after <= v_cur_rule_ver_before THEN
      RAISE EXCEPTION 'Expected merchant payout_currency update to clear rule bounds and bump row_version (got max=%, ver=%->%)',
        v_cur_rule_max, v_cur_rule_ver_before, v_cur_rule_ver_after;
    END IF;

    v_eval := private.evaluate_pay_on_delivery_catalog_v1(v_merchant, ARRAY[v_prod_charger], 25, 'USD');
    IF (v_eval ->> 'eligible')::boolean IS NOT TRUE THEN
      RAISE EXCEPTION 'Expected USD POD evaluation to succeed after payout_currency transition, got: %', v_eval;
    END IF;
  END;

  -- 17. Cross-branch category precedence ranks by actual category tree depth
  --     (not assignment distance hops_up), with deny winning equal-depth ties
  DECLARE
    v_cat_shallow_allow uuid := gen_random_uuid();
    v_cat_deep_root uuid := gen_random_uuid();
    v_cat_deep_parent_deny uuid := gen_random_uuid();
    v_cat_deep_leaf uuid := gen_random_uuid();
    v_cat_tie_root uuid := gen_random_uuid();
    v_cat_tie_child_allow uuid := gen_random_uuid();
    v_prod_cross_branch uuid := gen_random_uuid();
    v_prod_equal_depth_tie uuid := gen_random_uuid();
  BEGIN
    INSERT INTO public.categories (id, merchant_id, name, slug, parent_id, is_active) VALUES
      (v_cat_shallow_allow, v_merchant, 'ShallowAllow', 'shallow-allow-' || left(v_merchant::text, 6), NULL, true),
      (v_cat_deep_root, v_merchant, 'DeepRoot', 'deep-root-' || left(v_merchant::text, 6), NULL, true),
      (v_cat_deep_parent_deny, v_merchant, 'DeepParentDeny', 'deep-parent-deny-' || left(v_merchant::text, 6), v_cat_deep_root, true),
      (v_cat_tie_root, v_merchant, 'TieRoot', 'tie-root-' || left(v_merchant::text, 6), NULL, true),
      (v_cat_tie_child_allow, v_merchant, 'TieChildAllow', 'tie-child-allow-' || left(v_merchant::text, 6), v_cat_tie_root, true);

    -- Simulate a pre-trigger legacy 3-level category row to exercise inherited depth ranking (hops=1, depth=1 vs hops=0, depth=0).
    ALTER TABLE public.categories DISABLE TRIGGER categories_hierarchy_before_write;
    INSERT INTO public.categories (id, merchant_id, name, slug, parent_id, is_active)
    VALUES (v_cat_deep_leaf, v_merchant, 'DeepLeaf', 'deep-leaf-' || left(v_merchant::text, 6), v_cat_deep_parent_deny, true);
    ALTER TABLE public.categories ENABLE TRIGGER categories_hierarchy_before_write;

    INSERT INTO public.pay_on_delivery_rules (merchant_id, target_type, category_id, effect, active) VALUES
      (v_merchant, 'category', v_cat_shallow_allow, 'allow', true),
      (v_merchant, 'category', v_cat_deep_parent_deny, 'deny', true),
      (v_merchant, 'category', v_cat_tie_child_allow, 'allow', true);

    -- Assigned directly to ShallowAllow (depth 0, hops 0) AND DeepLeaf (depth 2 -> inherits DeepParentDeny at depth 1, hops 1)
    INSERT INTO public.products (id, merchant_id, name, slug, price, status, category_id)
    VALUES (v_prod_cross_branch, v_merchant, 'Cross Branch Item', 'cross-branch-' || left(v_merchant::text, 6), 50, 'active', v_cat_shallow_allow);
    INSERT INTO public.product_categories (product_id, category_id)
    VALUES (v_prod_cross_branch, v_cat_deep_leaf);

    v_eval := private.evaluate_pay_on_delivery_catalog_v1(v_merchant, ARRAY[v_prod_cross_branch], 50, 'USD');
    IF (v_eval ->> 'eligible')::boolean IS NOT FALSE THEN
      RAISE EXCEPTION 'Expected deeper category deny (tree_depth=1, hops=1) to beat shallower direct allow (tree_depth=0, hops=0), got: %', v_eval;
    END IF;

    -- Equal-depth cross-branch tie: direct allow at depth 1 vs inherited deny at depth 1 -> deny wins
    INSERT INTO public.products (id, merchant_id, name, slug, price, status, category_id)
    VALUES (v_prod_equal_depth_tie, v_merchant, 'Equal Depth Tie Item', 'equal-depth-tie-' || left(v_merchant::text, 6), 50, 'active', v_cat_tie_child_allow);
    INSERT INTO public.product_categories (product_id, category_id)
    VALUES (v_prod_equal_depth_tie, v_cat_deep_leaf);

    v_eval := private.evaluate_pay_on_delivery_catalog_v1(v_merchant, ARRAY[v_prod_equal_depth_tie], 50, 'USD');
    IF (v_eval ->> 'eligible')::boolean IS NOT FALSE THEN
      RAISE EXCEPTION 'Expected deny to win equal-depth cross-branch tie (depth 1 vs depth 1), got: %', v_eval;
    END IF;
  END;

  -- 18. Deferred validation queue keeps public.orders and public.order_items free
  --     of pending trigger events (no SQLSTATE 55006 on subsequent ALTER TABLE)
  --     while still enforcing POD rules at constraint check time and cleaning up
  --     the queue row.
  DECLARE
    v_ddl_non_pod_order uuid := gen_random_uuid();
    v_ddl_pod_order uuid := gen_random_uuid();
    v_remaining_queue integer;
  BEGIN
    SET CONSTRAINTS ALL DEFERRED;

    INSERT INTO public.orders (id, merchant_id, order_number, customer_name, customer_email, subtotal, total, currency, payment_method, payment_status, shipping_status)
    VALUES (v_ddl_non_pod_order, v_merchant, 'NON-POD-DDL-' || left(v_ddl_non_pod_order::text, 8), 'Card Buyer', 'card-ddl@example.test', 50, 50, 'USD', 'card', 'unpaid', 'pending');

    INSERT INTO public.order_items (order_id, product_id, name, quantity, price)
    VALUES (v_ddl_non_pod_order, v_prod_charger, 'Chargers DDL', 1, 50);

    INSERT INTO public.orders (id, merchant_id, order_number, customer_name, customer_email, subtotal, total, currency, payment_method, payment_status, shipping_status)
    VALUES (v_ddl_pod_order, v_merchant, 'POD-DDL-' || left(v_ddl_pod_order::text, 8), 'POD DDL Buyer', 'pod-ddl@example.test', 50, 50, 'USD', 'pay_on_delivery', 'unpaid', 'pending');

    INSERT INTO public.order_items (order_id, product_id, name, quantity, price)
    VALUES (v_ddl_pod_order, v_prod_charger, 'Chargers POD DDL', 1, 50);

    -- Must succeed in the same transaction without calling SET CONSTRAINTS ALL IMMEDIATE first
    ALTER TABLE public.orders DISABLE TRIGGER orders_enforce_pay_on_delivery_policy;
    ALTER TABLE public.orders ENABLE TRIGGER orders_enforce_pay_on_delivery_policy;
    ALTER TABLE public.order_items DISABLE TRIGGER order_items_enforce_pay_on_delivery_catalog_rules;
    ALTER TABLE public.order_items ENABLE TRIGGER order_items_enforce_pay_on_delivery_catalog_rules;

    -- Flush queued deferred validation and confirm queue is drained for this transaction
    SET CONSTRAINTS ALL IMMEDIATE;

    SELECT COUNT(*) INTO v_remaining_queue
    FROM private.pay_on_delivery_order_validation_queue
    WHERE txid = pg_catalog.txid_current();

    IF v_remaining_queue <> 0 THEN
      RAISE EXCEPTION 'Expected private.pay_on_delivery_order_validation_queue to be empty after validation, found % rows', v_remaining_queue;
    END IF;

    -- Confirm deferred validation still rejects an ineligible POD order queued in DEFERRED mode
    BEGIN
      DECLARE
        v_ddl_bad_pod_order uuid := gen_random_uuid();
      BEGIN
        SET CONSTRAINTS ALL DEFERRED;
        INSERT INTO public.orders (id, merchant_id, order_number, customer_name, customer_email, subtotal, total, currency, payment_method, payment_status, shipping_status)
        VALUES (v_ddl_bad_pod_order, v_merchant, 'POD-DDL-BAD-' || left(v_ddl_bad_pod_order::text, 8), 'Bad POD Buyer', 'bad-pod-ddl@example.test', 50, 50, 'USD', 'pay_on_delivery', 'unpaid', 'pending');
        INSERT INTO public.order_items (order_id, product_id, name, quantity, price)
        VALUES (v_ddl_bad_pod_order, v_prod_iphone, 'Ineligible iPhone', 1, 50);
        SET CONSTRAINTS ALL IMMEDIATE;
        RAISE EXCEPTION 'Expected deferred queue constraint trigger to reject ineligible POD order';
      END;
    EXCEPTION
      WHEN SQLSTATE 'P0001' THEN
        IF SQLERRM <> 'pod_cart_item_ineligible' THEN
          RAISE;
        END IF;
    END;
  END;

  -- 19. Bank-transfer reconciliation recognizes submitted subset sessions even
  --     when remaining unpurchased lines keep commerce_carts.state = 'active',
  --     while still rejecting active carts for whole-cart sessions and canceled
  --     carts for subset sessions.
  DECLARE
    v_bt_cart uuid := gen_random_uuid();
    v_bt_grant uuid := gen_random_uuid();
    v_bt_session uuid := gen_random_uuid();
    v_bt_customer uuid := gen_random_uuid();
    v_bt_order uuid := gen_random_uuid();
    v_bt_line uuid := gen_random_uuid();
    v_bt_key text := 'bt-subset-key-' || replace(v_bt_order::text, '-', '');
    v_bt_principal text := 'guest:' || v_bt_cart::text;
    v_bt_result jsonb;
  BEGIN
    INSERT INTO public.customers (id, merchant_id, email, full_name)
    VALUES (v_bt_customer, v_merchant, 'bt-subset@example.test', 'Subset BT Buyer');

    INSERT INTO public.orders (
      id, merchant_id, customer_id, order_number, customer_name, customer_email,
      subtotal, total, currency, payment_method, payment_status, shipping_status,
      tracking_token, checkout_idempotency_key
    ) VALUES (
      v_bt_order, v_merchant, v_bt_customer, 'BT-SUB-' || left(v_bt_order::text, 8),
      'Subset BT Buyer', 'bt-subset@example.test',
      120000, 120000, 'NGN', 'bank_transfer', 'unpaid', 'pending',
      'trk-' || left(v_bt_order::text, 12), v_bt_key
    );

    INSERT INTO public.commerce_carts (id, merchant_id, currency, version, state, expires_at)
    VALUES (v_bt_cart, v_merchant, 'NGN', 2, 'active', now() + interval '1 day');

    INSERT INTO public.commerce_cart_grants (
      id, merchant_id, cart_id, principal_id, principal_type, expires_at
    ) VALUES (
      v_bt_grant, v_merchant, v_bt_cart, v_bt_principal, 'guest', now() + interval '1 day'
    );

    INSERT INTO public.commerce_cart_checkout_sessions (
      id, merchant_id, cart_id, checkout_generation, cart_version_reviewed,
      principal_id, preparing_grant_id, status, order_id, result,
      selected_line_ids, expires_at, submitted_at
    ) VALUES (
      v_bt_session, v_merchant, v_bt_cart, 1, 1,
      v_bt_principal, v_bt_grant, 'submitted', v_bt_order,
      jsonb_build_object('binding', jsonb_build_object('variant', 'base')),
      ARRAY[v_bt_line], now() + interval '30 minutes', now()
    );

    PERFORM set_config(
      'request.jwt.claims',
      jsonb_build_object(
        'role', 'commerce_cart_shopper',
        'cart_scope', 'checkout_recovery',
        'exp', (extract(epoch FROM now()) + 3600)::bigint::text,
        'cart_recovery_key_hash', pg_catalog.encode(extensions.digest(v_bt_key, 'sha256'), 'hex'),
        'cart_recovery_generation', '1',
        'cart_recovery_version', '1',
        'cart_recovery_email', 'bt-subset@example.test',
        'cart_recovery_user_id', 'guest',
        'cart_principal_id', v_bt_principal,
        'cart_recovery_session_id', v_bt_session::text,
        'cart_merchant_id', v_merchant::text,
        'cart_id', v_bt_cart::text,
        'cart_grant_id', v_bt_grant::text
      )::text,
      true
    );

    -- Submitted subset session with active cart (remaining lines) must reconcile
    v_bt_result := cart_checkout_recovery_private.reconcile_checkout('bank_transfer');
    IF v_bt_result ->> 'kind' IS DISTINCT FROM 'submitted'
       OR (v_bt_result -> 'order' ->> 'id')::uuid IS DISTINCT FROM v_bt_order THEN
      RAISE EXCEPTION 'Expected subset bank-transfer reconciliation to succeed on active cart, got: %', v_bt_result;
    END IF;

    -- Whole-cart session (selected_line_ids IS NULL) with active cart must still return unavailable
    UPDATE public.commerce_cart_checkout_sessions
    SET selected_line_ids = NULL
    WHERE id = v_bt_session;

    v_bt_result := cart_checkout_recovery_private.reconcile_checkout('bank_transfer');
    IF v_bt_result ->> 'kind' IS DISTINCT FROM 'unavailable' THEN
      RAISE EXCEPTION 'Expected whole-cart bank-transfer reconciliation to stay unavailable on active cart, got: %', v_bt_result;
    END IF;

    -- Subset session on canceled cart must still return unavailable
    UPDATE public.commerce_cart_checkout_sessions
    SET selected_line_ids = ARRAY[v_bt_line]
    WHERE id = v_bt_session;
    UPDATE public.commerce_carts
    SET state = 'canceled'
    WHERE id = v_bt_cart;

    v_bt_result := cart_checkout_recovery_private.reconcile_checkout('bank_transfer');
    IF v_bt_result ->> 'kind' IS DISTINCT FROM 'unavailable' THEN
      RAISE EXCEPTION 'Expected subset bank-transfer reconciliation to reject canceled cart, got: %', v_bt_result;
    END IF;

    -- Restore service actor claims before subsequent audited fixture writes.
    PERFORM pg_catalog.set_config('request.jwt.claims', '{"role":"service_role"}', true);
  END;

  -- 20. Accepted zero-price negotiations (negotiatedPrice = 0) are preserved in
  --     both whole-cart and podGroupSummary subtotal calculations
  DECLARE
    v_zero_max_before numeric(20, 2);
    v_zero_prod_free uuid := gen_random_uuid();
    v_zero_prod_paid uuid := gen_random_uuid();
    v_zero_eval jsonb;
  BEGIN
    SELECT maximum_product_subtotal INTO v_zero_max_before
    FROM public.pay_on_delivery_settings
    WHERE merchant_id = v_merchant;

    UPDATE public.pay_on_delivery_settings
    SET maximum_product_subtotal = 150
    WHERE merchant_id = v_merchant;

    INSERT INTO public.products (id, merchant_id, name, slug, price, status, category_id) VALUES
      (v_zero_prod_free, v_merchant, 'Free Negotiated Charger', 'free-neg-chg-' || left(v_merchant::text, 6), 200, 'active', v_cat_chargers),
      (v_zero_prod_paid, v_merchant, 'Paid Charger', 'paid-chg-' || left(v_merchant::text, 6), 100, 'active', v_cat_chargers);

    -- Free negotiated item (catalog 200 -> negotiated 0) + regular 100 item = 100 <= 150 max
    v_zero_eval := public.check_pay_on_delivery_catalog_eligibility_v1(
      v_merchant,
      jsonb_build_array(
        jsonb_build_object('productId', v_zero_prod_free, 'quantity', 1, 'negotiatedPrice', 0),
        jsonb_build_object('productId', v_zero_prod_paid, 'quantity', 1)
      ),
      'USD',
      0
    );
    IF (v_zero_eval ->> 'eligible')::boolean IS NOT TRUE
       OR (v_zero_eval -> 'podGroupSummary' ->> 'subtotal') IS DISTINCT FROM '100.00'
       OR (v_zero_eval -> 'podGroupSummary' ->> 'eligible')::boolean IS NOT TRUE THEN
      RAISE EXCEPTION 'Expected zero-price accepted negotiation to yield subtotal 100.00 and eligible=true, got: %', v_zero_eval;
    END IF;

    -- Negative negotiatedPrice must still fall back to catalog price (200 + 100 = 300 > 150 -> ineligible)
    v_zero_eval := public.check_pay_on_delivery_catalog_eligibility_v1(
      v_merchant,
      jsonb_build_array(
        jsonb_build_object('productId', v_zero_prod_free, 'quantity', 1, 'negotiatedPrice', -10),
        jsonb_build_object('productId', v_zero_prod_paid, 'quantity', 1)
      ),
      'USD',
      0
    );
    IF (v_zero_eval ->> 'eligible')::boolean IS NOT FALSE
       OR (v_zero_eval ->> 'reasonCode') IS DISTINCT FROM 'POD_PRODUCT_SUBTOTAL_ABOVE_MAXIMUM'
       OR (v_zero_eval -> 'podGroupSummary' ->> 'subtotal') IS DISTINCT FROM '300.00' THEN
      RAISE EXCEPTION 'Expected negative negotiatedPrice to fall back to catalog subtotal 300.00, got: %', v_zero_eval;
    END IF;

    UPDATE public.pay_on_delivery_settings
    SET maximum_product_subtotal = v_zero_max_before
    WHERE merchant_id = v_merchant;
  END;
END;
$$;

ROLLBACK;
