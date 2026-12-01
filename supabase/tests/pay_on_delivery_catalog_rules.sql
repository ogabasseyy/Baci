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
  v_prod_tecno_ok uuid := gen_random_uuid();
  v_prod_tecno_deny uuid := gen_random_uuid();
  v_prod_charger uuid := gen_random_uuid();
  v_prod_iphone uuid := gen_random_uuid();
  v_eval jsonb;
BEGIN
  INSERT INTO public.merchants (id, business_name, slug, payout_currency)
  VALUES (v_merchant, 'POD Phase1 Test Store', 'pod-p1-' || left(v_merchant::text, 8), 'NGN');

  INSERT INTO public.merchant_feature_settings (merchant_id, pay_on_delivery_enabled)
  VALUES (v_merchant, true)
  ON CONFLICT (merchant_id) DO UPDATE SET pay_on_delivery_enabled = true;

  INSERT INTO public.brands (id, merchant_id, name, slug, is_active) VALUES
    (v_brand_tecno, v_merchant, 'Tecno', 'tecno-' || left(v_merchant::text, 6), true),
    (v_brand_apple, v_merchant, 'Apple', 'apple-' || left(v_merchant::text, 6), true);

  INSERT INTO public.categories (id, merchant_id, name, slug, parent_id, is_active) VALUES
    (v_cat_accessories, v_merchant, 'Accessories', 'acc-' || left(v_merchant::text, 6), NULL, true),
    (v_cat_chargers, v_merchant, 'Chargers', 'chg-' || left(v_merchant::text, 6), v_cat_accessories, true);

  INSERT INTO public.products (id, merchant_id, name, slug, price, status, brand_id, category_id) VALUES
    (v_prod_tecno_ok, v_merchant, 'Tecno Camon 30', 'tecno-camon-' || left(v_merchant::text, 6), 320000, 'active', v_brand_tecno, NULL),
    (v_prod_tecno_deny, v_merchant, 'Tecno Phantom Fold', 'tecno-fold-' || left(v_merchant::text, 6), 1500000, 'active', v_brand_tecno, NULL),
    (v_prod_charger, v_merchant, 'Fast Charger', 'charger-' || left(v_merchant::text, 6), 18000, 'active', NULL, v_cat_chargers),
    (v_prod_iphone, v_merchant, 'iPhone 16 Pro Max', 'iphone-16-' || left(v_merchant::text, 6), 1650000, 'active', v_brand_apple, NULL);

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

  -- 5. Archiving a product deactivates its rule
  UPDATE public.products SET status = 'archived' WHERE id = v_prod_tecno_deny;
  IF EXISTS (SELECT 1 FROM public.pay_on_delivery_rules WHERE product_id = v_prod_tecno_deny AND active IS TRUE) THEN
    RAISE EXCEPTION 'Expected archived product rule to deactivate';
  END IF;
END;
$$;

ROLLBACK;
