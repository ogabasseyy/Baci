\set ON_ERROR_STOP on
BEGIN;

DO $$
BEGIN
  IF to_regprocedure('public.preview_paid_order_amendment(uuid,jsonb)') IS NULL
    OR to_regprocedure('public.confirm_paid_order_amendment(uuid,jsonb)') IS NULL
    OR to_regprocedure('public.read_paid_order_amendment(uuid)') IS NULL THEN
    RAISE EXCEPTION 'paid order amendment commands are missing';
  END IF;
  IF has_table_privilege('authenticated', 'private.paid_order_amendments', 'INSERT')
    OR has_table_privilege('authenticated', 'private.paid_order_amendment_config', 'UPDATE')
    OR has_table_privilege('authenticated', 'private.paid_order_offer_amendment_writes', 'INSERT')
    OR has_table_privilege('service_role', 'private.paid_order_offer_amendment_writes', 'INSERT')
    OR has_function_privilege('anon', 'public.confirm_paid_order_amendment(uuid,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'amendment admission can be bypassed';
  END IF;
  IF to_regclass('private.paid_order_offline_disbursements_order_idx') IS NULL
    OR pg_get_indexdef(to_regclass('private.paid_order_offline_disbursements_order_idx'))
      NOT LIKE '%(order_id)%' THEN
    RAISE EXCEPTION 'offline disbursements are missing their order-leading index';
  END IF;
  IF to_regclass('public.paid_order_change_scalar_candidates_idx') IS NULL
    OR to_regclass('public.paid_order_change_offer_candidates_idx') IS NULL
    OR to_regclass('public.paid_order_change_variant_candidates_idx') IS NULL THEN
    RAISE EXCEPTION 'paid order change candidate searches are missing supporting indexes';
  END IF;
END
$$;

ROLLBACK;

-- Run with -v fixture_json="$(cat supabase/tests/fixtures/paid-order-amendments/scenarios.json)"
\if :{?fixture_json}
\else
\set fixture_json `tr -d '\n' < supabase/tests/fixtures/paid-order-amendments/scenarios.json`
\endif
BEGIN;
SELECT set_config('baci.amendment_fixture', :'fixture_json', true) IS NOT NULL AS fixture_loaded;

DO $$
DECLARE
  v_case jsonb;
  v_expected jsonb;
  v_merchant uuid := gen_random_uuid();
  v_actor uuid := gen_random_uuid();
  v_order uuid := gen_random_uuid();
  v_legacy_order uuid := gen_random_uuid();
  v_line uuid := gen_random_uuid();
  v_legacy_line uuid := gen_random_uuid();
  v_original uuid := gen_random_uuid();
  v_replacement uuid := gen_random_uuid();
  v_legacy_offer uuid := gen_random_uuid();
  v_old_variant uuid := gen_random_uuid();
  v_new_variant uuid := gen_random_uuid();
  v_old_unit uuid := gen_random_uuid();
  v_new_unit uuid := gen_random_uuid();
  v_preview jsonb;
  v_request jsonb;
  v_amendment jsonb;
  v_order_item public.order_items%ROWTYPE;
  v_line_check text;
BEGIN
  SELECT value INTO STRICT v_case FROM jsonb_array_elements(
    current_setting('baci.amendment_fixture')::jsonb->'cases'
  ) WHERE value->>'id' = 'upgrade-paystack-plus-offline';
  v_expected := v_case->'expected';

  PERFORM set_config('request.jwt.claim.role','service_role',true);
  INSERT INTO auth.users(id, instance_id, aud, role, email, created_at, updated_at)
    VALUES (v_actor,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
      'fixture@example.invalid',now(),now());
  INSERT INTO public.merchants(id,user_id,email,business_name,slug)
    VALUES (v_merchant,v_actor,'fixture@example.invalid','Amendment Fixture','fixture-amendment');
  INSERT INTO private.paid_order_amendment_config(merchant_id,version,enabled,scenarios)
    VALUES (v_merchant,1,true,ARRAY['paystack_integration_wallet:serialized_variant:upgrade']);
  INSERT INTO public.orders(id,merchant_id,order_number,source,currency,payment_method,
    payment_status,shipping_status,total,subtotal,amount_paid)
  VALUES (v_order,v_merchant,'FIXTURE-AMENDMENT','online_store','NGN','card','paid','pending',
    (v_case#>>'{order,totalMinor}')::numeric / 100,(v_case#>>'{order,totalMinor}')::numeric / 100,
    (v_case#>>'{order,totalMinor}')::numeric / 100),
    (v_legacy_order,v_merchant,'FIXTURE-AMENDMENT-LEGACY','online_store','NGN','card','paid','pending',
    (v_case#>>'{order,totalMinor}')::numeric / 100,(v_case#>>'{order,totalMinor}')::numeric / 100,
    (v_case#>>'{order,totalMinor}')::numeric / 100);
  INSERT INTO public.products(id,merchant_id,name,price,status,taxable,vat_rate,has_variants,inventory_tracking_policy)
  VALUES (v_original,v_merchant,'Fixture original',300000,'active',false,0,true,'serialized_strict'),
    (v_replacement,v_merchant,'Fixture replacement',350000,'active',false,0,true,'serialized_strict');
  INSERT INTO public.product_variants(id,product_id,merchant_id,inventory_tracking_policy,attributes)
  VALUES (v_old_variant,v_original,v_merchant,'serialized_strict','{"color":"Black","storage":"128 GB"}'),
    (v_new_variant,v_replacement,v_merchant,'serialized_strict','{"color":"Black","storage":"256 GB"}');
  INSERT INTO public.product_offers(id,product_id,merchant_id,condition,price,stock_quantity,status)
  VALUES (v_legacy_offer,v_original,v_merchant,'used',300000,1,'active');
  INSERT INTO public.order_items(id,order_id,product_id,variant_id,name,price,quantity,vat_rate,vat_amount,offer_id)
  VALUES (v_line,v_order,v_original,v_old_variant,'Fixture original',300000,1,0,0,NULL),
    (v_legacy_line,v_legacy_order,v_original,NULL,'Fixture legacy offer',300000,1,0,0,v_legacy_offer);
  INSERT INTO public.variant_inventory(
    id,variant_id,merchant_id,identifier_type,identifier_value,status,order_id,order_item_id
  ) VALUES (v_old_unit,v_old_variant,v_merchant,'serial','FIXTURE-ORIGINAL','reserved',v_order,v_line),
    (v_new_unit,v_new_variant,v_merchant,'serial','FIXTURE-REPLACEMENT','available',NULL,NULL);
  INSERT INTO public.transactions(merchant_id,order_id,transaction_type,amount,currency,status,gateway,gateway_reference,gateway_response)
  VALUES (v_merchant,v_order,'payment',300000,'NGN','completed','paystack','fixture-amendment-capture','{"channel":"card"}');
  INSERT INTO public.merchant_settlements(merchant_id,source_type,source_id,gateway,
    gateway_reference,gross_amount,net_amount,expected_settlement_date,metadata)
  VALUES (v_merchant,'order',v_order,'paystack','fixture-amendment-capture',300000,299000,current_date,
    '{"paystack_collection":"integration"}'),
    (v_merchant,'order',v_legacy_order,'paystack','fixture-amendment-legacy-capture',300000,299000,current_date,
    '{"paystack_collection":"integration"}');
  INSERT INTO public.transactions(merchant_id,order_id,transaction_type,amount,currency,status,gateway,gateway_reference,gateway_response)
  VALUES (v_merchant,v_legacy_order,'payment',300000,'NGN','completed','paystack','fixture-amendment-legacy-capture','{"channel":"card"}');

  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  BEGIN
    PERFORM public.preview_paid_order_amendment(v_order,jsonb_build_object(
      'lineId',v_line,'replacement',jsonb_build_object('kind','variant','id',v_new_variant)));
    RAISE EXCEPTION 'cross-tenant preview succeeded';
  EXCEPTION WHEN no_data_found THEN
    IF SQLERRM <> 'order_not_found' THEN RAISE; END IF;
  END;
  PERFORM set_config('request.jwt.claim.sub',v_actor::text,true);
  IF public.read_paid_order_amendment_workspace(v_order)->>'canStart' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Eligible Paystack card order was not advertised';
  END IF;
  PERFORM public.preview_paid_order_amendment(v_order,jsonb_build_object(
    'lineId',v_line,'replacement',jsonb_build_object('kind','variant','id',v_new_variant)));
  -- This test seeds the already-certified fee marker, whose production write
  -- is restricted to the Paystack capture verifier.
  ALTER TABLE public.transactions DISABLE TRIGGER paid_order_capture_allocation_fence;
  UPDATE public.transactions
  SET gateway_response = gateway_response ||
    '{"baci_paystack_checkout_customer_fee_minor":250}'::jsonb
  WHERE order_id = v_order AND gateway_reference = 'fixture-amendment-capture';
  ALTER TABLE public.transactions ENABLE TRIGGER paid_order_capture_allocation_fence;
  IF public.read_paid_order_amendment_workspace(v_order)->>'canStart' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Fee-bearing Paystack order advertised a change with only a non-equal scenario';
  END IF;
  BEGIN
    PERFORM public.preview_paid_order_amendment(v_order,jsonb_build_object(
      'lineId',v_line,'replacement',jsonb_build_object('kind','variant','id',v_new_variant)));
    RAISE EXCEPTION 'Fee-bearing Paystack order admitted a non-equal preview';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'scenario_disabled' THEN RAISE; END IF;
  END;
  ALTER TABLE public.transactions DISABLE TRIGGER paid_order_capture_allocation_fence;
  UPDATE public.transactions
  SET gateway_response = gateway_response - 'baci_paystack_checkout_customer_fee_minor'
  WHERE order_id = v_order AND gateway_reference = 'fixture-amendment-capture';
  ALTER TABLE public.transactions ENABLE TRIGGER paid_order_capture_allocation_fence;
  IF public.read_paid_order_amendment_workspace(v_order)->>'canStart' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Removing the Paystack customer fee did not restore eligible change admission';
  END IF;
  UPDATE private.paid_order_amendment_config
  SET scenarios = ARRAY['paystack_integration_wallet:condition_offer:upgrade']
  WHERE merchant_id = v_merchant;
  IF public.read_paid_order_amendment_workspace(v_order)->>'canStart' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'A scenario for a different inventory pool still advertises paid-order changes';
  END IF;
  BEGIN
    PERFORM public.preview_paid_order_amendment(v_order,jsonb_build_object(
      'lineId',v_line,'replacement',jsonb_build_object('kind','variant','id',v_new_variant)));
    RAISE EXCEPTION 'A scenario for a different inventory pool admitted a preview';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'scenario_disabled' THEN RAISE; END IF;
  END;
  UPDATE private.paid_order_amendment_config
  SET scenarios = ARRAY['paystack_integration_wallet:serialized_variant:upgrade']
  WHERE merchant_id = v_merchant;
  UPDATE public.product_variants SET price_override = 250000 WHERE id = v_new_variant;
  IF public.read_paid_order_amendment_workspace(v_order)->>'canStart' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'A cheaper replacement with only the upgrade scenario still advertises paid-order changes';
  END IF;
  BEGIN
    PERFORM public.preview_paid_order_amendment(v_order,jsonb_build_object(
      'lineId',v_line,'replacement',jsonb_build_object('kind','variant','id',v_new_variant)));
    RAISE EXCEPTION 'A cheaper replacement was admitted with only the upgrade scenario';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'scenario_disabled' THEN RAISE; END IF;
  END;
  UPDATE public.product_variants SET price_override = NULL WHERE id = v_new_variant;
  UPDATE public.order_items SET product_id = NULL WHERE id = v_line;
  IF public.read_paid_order_amendment_workspace(v_order)->>'canStart' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Order with a missing original product still advertises paid-order changes';
  END IF;
  BEGIN
    PERFORM public.preview_paid_order_amendment(v_order,jsonb_build_object(
      'lineId',v_line,'replacement',jsonb_build_object('kind','variant','id',v_new_variant)));
    RAISE EXCEPTION 'Order with a missing original product preview was admitted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'amendment_ineligible' THEN RAISE; END IF;
  END;
  UPDATE public.order_items SET product_id = v_original WHERE id = v_line;
  SELECT * INTO STRICT v_order_item FROM public.order_items WHERE id = v_line;
  FOREACH v_line_check IN ARRAY ARRAY['assurance_flag','assurance_fee','vat_rate','vat_amount',
      'line_extension','order_total'] LOOP
    CASE v_line_check
      WHEN 'assurance_flag' THEN
        UPDATE public.order_items SET has_assurance = true WHERE id = v_line;
      WHEN 'assurance_fee' THEN
        UPDATE public.order_items SET assurance_fee = 1 WHERE id = v_line;
      WHEN 'vat_rate' THEN
        UPDATE public.order_items SET vat_rate = 1 WHERE id = v_line;
      WHEN 'vat_amount' THEN
        UPDATE public.order_items SET vat_amount = 1 WHERE id = v_line;
      WHEN 'line_extension' THEN
        UPDATE public.order_items SET line_extension_amount = price * quantity + 1 WHERE id = v_line;
      WHEN 'order_total' THEN
        UPDATE public.order_items SET price = price + 1 WHERE id = v_line;
    END CASE;
    IF public.read_paid_order_amendment_workspace(v_order)->>'canStart' IS DISTINCT FROM 'false' THEN
      RAISE EXCEPTION 'Line condition % still advertised paid-order changes',v_line_check;
    END IF;
    BEGIN
      PERFORM public.preview_paid_order_amendment(v_order,jsonb_build_object(
        'lineId',v_line,'replacement',jsonb_build_object('kind','variant','id',v_new_variant)));
      RAISE EXCEPTION 'Preview admitted line condition %',v_line_check;
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'amendment_ineligible' THEN RAISE; END IF;
    END;
    UPDATE public.order_items SET
      has_assurance = v_order_item.has_assurance,
      assurance_fee = v_order_item.assurance_fee,
      vat_rate = v_order_item.vat_rate,
      vat_amount = v_order_item.vat_amount,
      line_extension_amount = v_order_item.line_extension_amount,
      price = v_order_item.price
    WHERE id = v_line;
  END LOOP;
  IF public.read_paid_order_amendment_workspace(v_legacy_order)->>'canStart' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Unsupported legacy offer line still advertises paid-order changes';
  END IF;
  BEGIN
    PERFORM public.preview_paid_order_amendment(v_legacy_order,jsonb_build_object(
      'lineId',v_legacy_line,'replacement',jsonb_build_object('kind','variant','id',v_new_variant)));
    RAISE EXCEPTION 'Legacy offer line preview was admitted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'amendment_ineligible' THEN RAISE; END IF;
  END;
  DELETE FROM public.merchant_settlements
  WHERE source_type = 'order' AND source_id = v_order;
  IF public.read_paid_order_amendment_workspace(v_order)->>'canStart' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Order without matching settlement still advertises paid-order changes';
  END IF;
  BEGIN
    PERFORM public.preview_paid_order_amendment(v_order,jsonb_build_object(
      'lineId',v_line,'replacement',jsonb_build_object('kind','variant','id',v_new_variant)));
    RAISE EXCEPTION 'Order without matching settlement preview was admitted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'amendment_ineligible' THEN RAISE; END IF;
  END;
  INSERT INTO public.merchant_settlements(merchant_id,source_type,source_id,gateway,
    gateway_reference,gross_amount,net_amount,expected_settlement_date,metadata)
  VALUES (v_merchant,'order',v_order,'paystack','fixture-amendment-capture',300000,299000,current_date,
    '{"paystack_collection":"integration"}');
  UPDATE public.orders SET currency = 'USD' WHERE id = v_order;
  IF public.read_paid_order_amendment_workspace(v_order)->>'canStart' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Ineligible currency still advertises paid-order changes';
  END IF;
  BEGIN
    PERFORM public.preview_paid_order_amendment(v_order,jsonb_build_object(
      'lineId',v_line,'replacement',jsonb_build_object('kind','variant','id',v_new_variant)));
    RAISE EXCEPTION 'USD order preview was admitted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'amendment_ineligible' THEN RAISE; END IF;
  END;
  UPDATE public.orders SET currency = 'NGN', payment_method = 'bank_transfer' WHERE id = v_order;
  IF public.read_paid_order_amendment_workspace(v_order)->>'canStart' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Ineligible payment method still advertises paid-order changes';
  END IF;
  BEGIN
    PERFORM public.preview_paid_order_amendment(v_order,jsonb_build_object(
      'lineId',v_line,'replacement',jsonb_build_object('kind','variant','id',v_new_variant)));
    RAISE EXCEPTION 'Bank-transfer order preview was admitted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'amendment_ineligible' THEN RAISE; END IF;
  END;
  UPDATE public.orders SET payment_method = 'card' WHERE id = v_order;
  UPDATE public.variant_inventory SET status = 'sold', sold_at = now() WHERE id = v_old_unit;
  IF public.read_paid_order_amendment_workspace(v_order)->>'canStart' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Paid order with an already-sold original serialized unit still advertises item changes';
  END IF;
  BEGIN
    PERFORM public.preview_paid_order_amendment(v_order,jsonb_build_object(
      'lineId',v_line,'replacement',jsonb_build_object('kind','variant','id',v_new_variant)));
    RAISE EXCEPTION 'Preview admitted a sold original serialized unit';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'amendment_ineligible' THEN RAISE; END IF;
  END;
  UPDATE public.variant_inventory SET status = 'reserved', sold_at = NULL WHERE id = v_old_unit;
END
$$;
ROLLBACK;
