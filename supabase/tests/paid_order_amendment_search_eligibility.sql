\set ON_ERROR_STOP on
\ir fixtures/paid-order-amendments/settlement-setup.inc.sql
BEGIN;
DO $$
DECLARE
  fixture jsonb := pg_temp.amendment_settlement_seed(5000,NULL,false);
  order_id uuid := (fixture->>'order')::uuid;
  merchant_id uuid := (fixture->>'merchant')::uuid;
  equal_product uuid := gen_random_uuid();
  equal_price_results jsonb;
BEGIN
  UPDATE private.paid_order_amendment_config config
  SET scenarios = ARRAY[
    'paystack_integration_wallet:product_scalar:upgrade',
    'paystack_integration_wallet:product_scalar:equal'
  ] WHERE config.merchant_id = (fixture->>'merchant')::uuid;
  INSERT INTO public.products(
    id,merchant_id,name,price,status,taxable,stock_quantity,manage_stock,inventory_tracking_policy
  ) VALUES (equal_product,merchant_id,'Replacement Equal',300000,'active',false,1,true,'off');
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claim.sub',fixture->>'actor',true);
  equal_price_results := public.search_paid_order_amendment_replacements(
    order_id,(fixture->>'line')::uuid,'Replacement');
  IF NOT equal_price_results @> jsonb_build_array(jsonb_build_object('id',equal_product,'kind','product'))
    OR NOT equal_price_results @> jsonb_build_array(jsonb_build_object('id',fixture->>'replacement','kind','product')) THEN
    RAISE EXCEPTION 'Fee-free Paystack search did not return both equal-price and upgrade candidates';
  END IF;
  -- Seed the already-certified marker; production writes it only during
  -- Paystack capture verification.
  ALTER TABLE public.transactions DISABLE TRIGGER paid_order_capture_allocation_fence;
  UPDATE public.transactions
  SET gateway_response = gateway_response || '{"baci_paystack_checkout_customer_fee_minor":250}'::jsonb
  WHERE id = (fixture->>'capture')::uuid;
  ALTER TABLE public.transactions ENABLE TRIGGER paid_order_capture_allocation_fence;
  equal_price_results := public.search_paid_order_amendment_replacements(
    order_id,(fixture->>'line')::uuid,'Replacement');
  IF NOT equal_price_results @> jsonb_build_array(jsonb_build_object('id',equal_product,'kind','product'))
    OR equal_price_results @> jsonb_build_array(jsonb_build_object('id',fixture->>'replacement','kind','product')) THEN
    RAISE EXCEPTION 'Fee-bearing Paystack search did not retain equal-price choices and exclude upgrades';
  END IF;
END;
$$;
ROLLBACK;
