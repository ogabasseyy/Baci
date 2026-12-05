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
