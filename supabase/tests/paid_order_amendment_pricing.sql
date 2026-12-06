\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  merchant uuid := gen_random_uuid();
  order_id uuid := gen_random_uuid();
  original_id uuid := gen_random_uuid();
  replacement_id uuid := gen_random_uuid();
  waived_vat_id uuid := gen_random_uuid();
  original_line_id uuid := gen_random_uuid();
  projected jsonb;
  expected jsonb := '{
    "subtotal": 2900, "total": 3160, "taxAmount": 180,
    "taxExclusiveAmount": 2900, "taxInclusiveAmount": 3080,
    "lineExtensionAmount": 2400, "vatRate": 7.50,
    "vatAmount": 180, "vatCategoryCode": "S"
  }'::jsonb;
BEGIN
  IF has_function_privilege('anon', 'private.merchant_recorded_amendment_totals(uuid,uuid,numeric,uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'private.merchant_recorded_amendment_totals(uuid,uuid,numeric,uuid)', 'EXECUTE')
    OR has_function_privilege('service_role', 'private.merchant_recorded_amendment_totals(uuid,uuid,numeric,uuid)', 'EXECUTE')
    OR has_function_privilege('anon', 'private.pin_merchant_recorded_amendment_document(jsonb,jsonb)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'private.pin_merchant_recorded_amendment_document(jsonb,jsonb)', 'EXECUTE')
    OR has_function_privilege('service_role', 'private.pin_merchant_recorded_amendment_document(jsonb,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'amendment pricing helper is directly callable by a runtime role';
  END IF;

  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  INSERT INTO auth.users(id, instance_id, aud, role, email, created_at, updated_at)
  VALUES (owner_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
    'amendment-pricing-fixture@example.invalid', now(), now());
  INSERT INTO public.merchants(id, user_id, email, business_name, slug, vat_registration_status, vat_rate)
  VALUES (merchant, owner_id, 'amendment-pricing-fixture@example.invalid', 'Amendment pricing fixture',
    'amendment-pricing-fixture', 'registered', 7.5);
  INSERT INTO public.products(id, merchant_id, name, price, status, taxable, vat_category_code, vat_rate)
  VALUES (original_id, merchant, 'Original payable item', 1000, 'active', true, 'S', 7.5),
    (replacement_id, merchant, 'Replacement payable item', 1200, 'active', true, 'S', 9),
    (waived_vat_id, merchant, 'Tax-exempt item', 500, 'active', false, 'E', 0);
  INSERT INTO public.orders(id, merchant_id, order_number, source, currency, payment_method, payment_status,
    shipping_status, subtotal, shipping_fee, discount_amount, gift_wrapping_fee, tax_basis,
    total, amount_paid, customer_email)
  VALUES (order_id, merchant, 'AMENDMENT-PRICING-FIXTURE', 'online_store', 'NGN', 'cash', 'paid',
    'pending', 2500, 100, 40, 20, 'exclusive', 2730, 2730, 'pricing-shopper@example.invalid');
  INSERT INTO public.order_items(id, order_id, product_id, name, price, quantity)
  VALUES (original_line_id, order_id, original_id, 'Original payable item', 1000, 2),
    (gen_random_uuid(), order_id, waived_vat_id, 'Tax-exempt item', 500, 1);

  projected := private.merchant_recorded_amendment_totals(order_id, original_line_id, 1200, replacement_id);
  IF projected IS DISTINCT FROM expected OR (projected->>'total')::numeric - 2730 <> 430 THEN
    RAISE EXCEPTION 'exclusive pricing did not preserve charges or the historical VAT rate: %', projected;
  END IF;

  projected := private.merchant_recorded_amendment_totals(order_id, original_line_id, 1000, waived_vat_id);
  IF projected->>'vatCategoryCode' IS DISTINCT FROM 'E'
    OR (projected->>'vatAmount')::numeric IS DISTINCT FROM 0
    OR (projected->>'total')::numeric IS DISTINCT FROM 2580 THEN
    RAISE EXCEPTION 'same-price tax-exempt replacement did not refund only the original line VAT: %', projected;
  END IF;

  UPDATE public.orders o SET tax_basis = NULL WHERE o.id = order_id;
  IF private.merchant_recorded_amendment_totals(order_id, original_line_id, 1200, replacement_id) IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'the exact legacy totals did not establish the exclusive basis';
  END IF;

  UPDATE public.orders o SET tax_basis = 'inclusive', total = 2580 WHERE o.id = order_id;
  projected := private.merchant_recorded_amendment_totals(order_id, original_line_id, 1200, replacement_id);
  IF projected IS DISTINCT FROM expected || '{
    "total": 2980, "taxAmount": 167.44, "taxInclusiveAmount": 3067.44, "vatAmount": 167.44
  }'::jsonb THEN
    RAISE EXCEPTION 'inclusive pricing did not extract VAT from the unchanged payable amount: %', projected;
  END IF;

  UPDATE public.orders o SET discount_amount = 2440,total = 180 WHERE o.id = order_id;
  IF private.merchant_recorded_amendment_totals(order_id, original_line_id, 950, replacement_id) IS NOT NULL THEN
    RAISE EXCEPTION 'A replacement with VAT exceeding the revised total received a quote';
  END IF;
  UPDATE public.orders o SET discount_amount = 2500,total = 120 WHERE o.id = order_id;
  IF private.merchant_recorded_amendment_totals(order_id, original_line_id, 1200, replacement_id) IS NOT NULL THEN
    RAISE EXCEPTION 'An order with VAT exceeding the original total received a quote';
  END IF;
  UPDATE public.orders o SET discount_amount = 40 WHERE o.id = order_id;

  UPDATE public.orders o SET tax_basis = 'exclusive', total = 2730,
    tax_exclusive_amount = 2580, tax_inclusive_amount = 2730 WHERE o.id = order_id;
  projected := private.merchant_recorded_amendment_totals(order_id, original_line_id, 1200, replacement_id);
  IF projected IS DISTINCT FROM expected || '{"taxExclusiveAmount": 2980, "taxInclusiveAmount": 3160}'::jsonb THEN
    RAISE EXCEPTION 'recorded invoice-total convention was lost: %', projected;
  END IF;

  UPDATE public.orders o SET total = 2730,
    tax_exclusive_amount = 2500, tax_inclusive_amount = 2650 WHERE o.id = order_id;
  IF private.merchant_recorded_amendment_totals(order_id, original_line_id, 1200, replacement_id) IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'line-based headers failed to quote at the reconciled total';
  END IF;
  UPDATE public.orders o SET total = 2730.01 WHERE o.id = order_id;
  IF private.merchant_recorded_amendment_totals(order_id, original_line_id, 1200, replacement_id) IS NOT NULL THEN
    RAISE EXCEPTION 'an order with irreconcilable original charges received a quote';
  END IF;
  UPDATE public.orders o SET total = 2730 WHERE o.id = order_id;
  UPDATE public.products p SET status = 'archived' WHERE p.id = replacement_id;
  IF private.merchant_recorded_amendment_totals(order_id, original_line_id, 1200, replacement_id) IS NOT NULL THEN
    RAISE EXCEPTION 'an archived replacement received a quote';
  END IF;

  UPDATE public.products p SET status = 'active' WHERE p.id = replacement_id;
  UPDATE public.order_items i SET vat_category_code = 'Z', vat_rate = 0, vat_amount = 0 WHERE i.id = original_line_id;
  UPDATE public.orders o SET tax_basis = NULL WHERE o.id = order_id;
  IF private.merchant_recorded_amendment_totals(order_id, original_line_id, 1200, replacement_id) IS NOT NULL THEN
    RAISE EXCEPTION 'a zero-tax order with an unknown basis received a VAT-changing quote';
  END IF;
END;
$$;

DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  merchant uuid := gen_random_uuid();
  exclusive_order_id uuid := gen_random_uuid();
  inclusive_order_id uuid := gen_random_uuid();
  zero_vat_s_product_id uuid := gen_random_uuid();
  ten_pct_product_id uuid := gen_random_uuid();
  zero_rated_product_id uuid := gen_random_uuid();
  std_inclusive_product_id uuid := gen_random_uuid();
  zero_vat_s_line_id uuid := gen_random_uuid();
  inclusive_zero_line_id uuid := gen_random_uuid();
  projected jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  INSERT INTO auth.users(id, instance_id, aud, role, email, created_at, updated_at)
  VALUES (owner_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
    'amendment-pricing-edge@example.invalid', now(), now());
  INSERT INTO public.merchants(id, user_id, email, business_name, slug, vat_registration_status, vat_rate)
  VALUES (merchant, owner_id, 'amendment-pricing-edge@example.invalid', 'Amendment pricing edge',
    'amendment-pricing-edge', 'registered', 7.5);
  INSERT INTO public.products(id, merchant_id, name, price, status, taxable, vat_category_code, vat_rate)
  VALUES
    (zero_vat_s_product_id, merchant, 'Rounding-zero S item', 0.05, 'active', true, 'S', 7.5),
    (ten_pct_product_id, merchant, 'Ten-percent S replacement', 10, 'active', true, 'S', 10),
    (zero_rated_product_id, merchant, 'Zero-rated item', 1000, 'active', false, 'Z', 0),
    (std_inclusive_product_id, merchant, 'Inclusive S replacement', 1075, 'active', true, 'S', 7.5);

  -- Exclusive-basis order with a zero-VAT standard (S) line preserves its stored 7.5% rate.
  INSERT INTO public.orders(id, merchant_id, order_number, source, currency, payment_method, payment_status,
    shipping_status, subtotal, shipping_fee, discount_amount, gift_wrapping_fee, tax_basis,
    tax_amount, tax_exclusive_amount, tax_inclusive_amount, total, amount_paid, customer_email)
  VALUES (exclusive_order_id, merchant, 'AMENDMENT-ZERO-VAT-S', 'online_store', 'NGN', 'cash', 'paid',
    'pending', 0.05, 0, 0, 0, 'exclusive', 0, 0.05, 0.05, 0.05, 0.05, 'edge-shopper@example.invalid');
  INSERT INTO public.order_items(id, order_id, product_id, name, price, quantity, vat_category_code, vat_rate, vat_amount)
  VALUES (zero_vat_s_line_id, exclusive_order_id, zero_vat_s_product_id, 'Rounding-zero S item', 0.05, 1, 'S', 7.5, 0);
  UPDATE public.order_items SET vat_category_code = 'S', vat_rate = 7.5, vat_amount = 0 WHERE id = zero_vat_s_line_id;
  UPDATE public.orders SET tax_amount = 0, tax_exclusive_amount = 0.05, tax_inclusive_amount = 0.05, total = 0.05
  WHERE id = exclusive_order_id;

  projected := private.merchant_recorded_amendment_totals(exclusive_order_id, zero_vat_s_line_id, 10, ten_pct_product_id);
  IF projected IS NULL
    OR (projected->>'vatRate')::numeric IS DISTINCT FROM 7.5
    OR (projected->>'vatAmount')::numeric IS DISTINCT FROM 0.75
    OR (projected->>'total')::numeric IS DISTINCT FROM 10.75 THEN
    RAISE EXCEPTION 'zero-VAT standard line did not retain its stored 7.5%% rate: %', projected;
  END IF;

  -- A standard-rated (S) line without a valid stored rate is rejected rather than guessing.
  UPDATE public.order_items SET vat_rate = 0, vat_amount = 0 WHERE id = zero_vat_s_line_id;
  IF private.merchant_recorded_amendment_totals(exclusive_order_id, zero_vat_s_line_id, 10, ten_pct_product_id) IS NOT NULL THEN
    RAISE EXCEPTION 'standard-rated line with zero stored rate received a quote';
  END IF;

  -- Inclusive zero-VAT order where line and payable tax headers overlap accepts
  -- a standard-rated replacement under the payable convention (tax excluded from BT-109).
  INSERT INTO public.orders(id, merchant_id, order_number, source, currency, payment_method, payment_status,
    shipping_status, subtotal, shipping_fee, discount_amount, gift_wrapping_fee, tax_basis,
    tax_amount, tax_exclusive_amount, tax_inclusive_amount, total, amount_paid, customer_email)
  VALUES (inclusive_order_id, merchant, 'AMENDMENT-INCLUSIVE-ZERO', 'online_store', 'NGN', 'cash', 'paid',
    'pending', 1000, 0, 0, 0, 'inclusive', 0, 1000, 1000, 1000, 1000, 'edge-shopper@example.invalid');
  INSERT INTO public.order_items(id, order_id, product_id, name, price, quantity, vat_category_code, vat_rate, vat_amount)
  VALUES (inclusive_zero_line_id, inclusive_order_id, zero_rated_product_id, 'Zero-rated item', 1000, 1, 'Z', 0, 0);
  UPDATE public.order_items SET vat_category_code = 'Z', vat_rate = 0, vat_amount = 0 WHERE id = inclusive_zero_line_id;
  UPDATE public.orders SET tax_amount = 0, tax_exclusive_amount = 1000, tax_inclusive_amount = 1000, total = 1000
  WHERE id = inclusive_order_id;

  projected := private.merchant_recorded_amendment_totals(inclusive_order_id, inclusive_zero_line_id, 1075, std_inclusive_product_id);
  IF projected IS NULL
    OR (projected->>'total')::numeric IS DISTINCT FROM 1075
    OR (projected->>'taxAmount')::numeric IS DISTINCT FROM 75
    OR (projected->>'taxExclusiveAmount')::numeric IS DISTINCT FROM 1000
    OR (projected->>'taxInclusiveAmount')::numeric IS DISTINCT FROM 1075 THEN
    RAISE EXCEPTION 'inclusive zero-VAT to S replacement failed overlapping tax-header resolution: %', projected;
  END IF;

  -- When tax_basis is NULL on a zero-VAT order, reject a replacement whose
  -- inclusive and exclusive rounded VAT diverge (0.05 at 10% -> 0.00 vs 0.01),
  -- while still accepting a replacement where both round to 0.00 (0.04 at 10%).
  UPDATE public.orders SET tax_basis = NULL WHERE id = inclusive_order_id;
  IF private.merchant_recorded_amendment_totals(inclusive_order_id, inclusive_zero_line_id, 0.05, ten_pct_product_id) IS NOT NULL THEN
    RAISE EXCEPTION 'ambiguous tax_basis accepted replacement where exclusive (0.01) and inclusive (0.00) VAT disagree';
  END IF;
  IF private.merchant_recorded_amendment_totals(inclusive_order_id, inclusive_zero_line_id, 0.04, ten_pct_product_id) IS NULL THEN
    RAISE EXCEPTION 'ambiguous tax_basis rejected replacement where exclusive and inclusive VAT both round to 0.00';
  END IF;
END;
$$;

DO $$
DECLARE
  inclusive_snapshot jsonb := '{
    "order":{"subtotal":150,"shipping_fee":18,"gift_wrapping_fee":5,"discount_amount":8,
      "total":165,"tax_amount":7.5,"tax_basis":null},
    "items":[{"vat_category_code":"S","vat_rate":7.5,"line_extension_amount":107.5,"vat_amount":7.5},
      {"vat_category_code":"E","vat_rate":0,"line_extension_amount":42.5,"vat_amount":0}]
  }';
  result jsonb;
BEGIN
  result := private.pin_merchant_recorded_amendment_document(inclusive_snapshot);
  IF (result->'taxSubtotals' @> '[{"vat_category_code":"S","taxable_amount":100,"tax_amount":7.5}]') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Pinned inclusive line failed to exclude embedded VAT: %',result;
  END IF;
  result := private.pin_merchant_recorded_amendment_document('{
    "order":{"subtotal":100,"shipping_fee":18,"gift_wrapping_fee":5,"discount_amount":8,
      "total":115,"tax_amount":0,"tax_basis":"exclusive"},
    "items":[{"vat_category_code":"O","vat_rate":0,"line_extension_amount":100,"vat_amount":0}]
  }');
  IF (result->'taxSubtotals' @> '[{"vat_category_code":"O","taxable_amount":115,"tax_amount":0,"exemption_reason":"Outside scope of VAT"}]') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Pinned outside-VAT charges and allowances did not reconcile: %',result;
  END IF;
  result := private.pin_merchant_recorded_amendment_document(
    inclusive_snapshot,
    '{"taxSubtotals":[{"vat_category_code":"E","vat_rate":0,"exemption_reason":"Statutory educational exemption"}]}'::jsonb
  );
  IF (result->'taxSubtotals' @> '[{"vat_category_code":"E","vat_rate":0,"taxable_amount":42.5,"tax_amount":0,"exemption_reason":"Statutory educational exemption"}]') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Pinned exempt subtotal did not preserve original exemption reason: %',result;
  END IF;
  result := private.pin_merchant_recorded_amendment_document(
    inclusive_snapshot || '{"taxSubtotals":[{"vat_category_code":"E","vat_rate":0,"exemption_reason":"Live exemption reason"}]}'::jsonb,
    '{"taxSubtotals":null}'::jsonb
  );
  IF (result->'taxSubtotals' @> '[{"vat_category_code":"E","vat_rate":0,"exemption_reason":"Live exemption reason"}]') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Pinned exempt subtotal did not fall back to input exemption reason safely: %',result;
  END IF;
END;
$$;

ROLLBACK;
