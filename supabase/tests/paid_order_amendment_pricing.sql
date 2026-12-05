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
    OR has_function_privilege('service_role', 'private.merchant_recorded_amendment_totals(uuid,uuid,numeric,uuid)', 'EXECUTE') THEN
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
  IF projected IS DISTINCT FROM expected || '{"total": 2980}'::jsonb THEN
    RAISE EXCEPTION 'inclusive pricing added VAT to the payable amount: %', projected;
  END IF;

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

ROLLBACK;
