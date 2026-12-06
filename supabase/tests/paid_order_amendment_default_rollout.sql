\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
  v_owner_a uuid := gen_random_uuid();
  v_merchant_a uuid := gen_random_uuid();
  v_order_a uuid := gen_random_uuid();
  v_unpaid_a uuid := gen_random_uuid();
  v_line_a uuid := gen_random_uuid();
  v_prod_old_a uuid := gen_random_uuid();
  v_prod_new_a uuid := gen_random_uuid();
  v_preview_a jsonb;
  v_summary_a jsonb;

  v_owner_b uuid := gen_random_uuid();
  v_merchant_b uuid := gen_random_uuid();
  v_order_b uuid := gen_random_uuid();
  v_line_b uuid := gen_random_uuid();
  v_prod_old_b uuid := gen_random_uuid();
  v_prod_new_b uuid := gen_random_uuid();
  v_preview_b jsonb;

  v_owner_c uuid := gen_random_uuid();
  v_merchant_c uuid := gen_random_uuid();
  v_order_c uuid := gen_random_uuid();
  v_line_c uuid := gen_random_uuid();
  v_prod_old_c uuid := gen_random_uuid();
  v_prod_new_c uuid := gen_random_uuid();
BEGIN
  -- 1. New private helpers must not be callable by non-owner roles.
  IF has_function_privilege('authenticated', 'private.default_merchant_recorded_amendment_scenarios()', 'EXECUTE')
    OR has_function_privilege('service_role', 'private.default_merchant_recorded_amendment_scenarios()', 'EXECUTE')
    OR has_function_privilege('authenticated', 'private.effective_paid_order_amendment_config(uuid)', 'EXECUTE')
    OR has_function_privilege('service_role', 'private.effective_paid_order_amendment_config(uuid)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'private.upgrade_active_legacy_paid_order_amendment_configs()', 'EXECUTE')
    OR has_function_privilege('service_role', 'private.upgrade_active_legacy_paid_order_amendment_configs()', 'EXECUTE') THEN
    RAISE EXCEPTION 'private default amendment config helpers are over-exposed';
  END IF;

  -- 2. Unconfigured merchant A (NO row in private.paid_order_amendment_config)
  --    gets merchant-recorded amendments automatically across payment methods.
  PERFORM set_config('request.jwt.claim.role','service_role',true);
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at)
  VALUES
    (v_owner_a,'00000000-0000-0000-0000-000000000000','authenticated','authenticated','default-rollout-a@example.invalid',now(),now()),
    (v_owner_b,'00000000-0000-0000-0000-000000000000','authenticated','authenticated','default-rollout-b@example.invalid',now(),now()),
    (v_owner_c,'00000000-0000-0000-0000-000000000000','authenticated','authenticated','default-rollout-c@example.invalid',now(),now());

  INSERT INTO public.merchants(id,user_id,email,business_name,slug,vat_registration_status,vat_rate)
  VALUES
    (v_merchant_a,v_owner_a,'default-rollout-a@example.invalid','Default Rollout A','default-rollout-a','unregistered',0),
    (v_merchant_b,v_owner_b,'default-rollout-b@example.invalid','Default Rollout B','default-rollout-b','unregistered',0),
    (v_merchant_c,v_owner_c,'default-rollout-c@example.invalid','Default Rollout C','default-rollout-c','unregistered',0);

  IF EXISTS (SELECT 1 FROM private.paid_order_amendment_config WHERE merchant_id IN (v_merchant_a, v_merchant_b, v_merchant_c)) THEN
    RAISE EXCEPTION 'fresh merchants unexpectedly received eager config rows';
  END IF;

  INSERT INTO public.products(id,merchant_id,name,price,status,taxable,vat_rate,manage_stock,stock_quantity,has_variants,inventory_tracking_policy)
  VALUES
    (v_prod_old_a,v_merchant_a,'Default Rollout Original A',100000,'active',false,0,true,5,false,'off'),
    (v_prod_new_a,v_merchant_a,'Default Rollout Replacement A',120000,'active',false,0,true,5,false,'off'),
    (v_prod_old_b,v_merchant_b,'Default Rollout Original B',100000,'active',false,0,true,5,false,'off'),
    (v_prod_new_b,v_merchant_b,'Default Rollout Replacement B',120000,'active',false,0,true,5,false,'off'),
    (v_prod_old_c,v_merchant_c,'Default Rollout Original C',100000,'active',false,0,true,5,false,'off'),
    (v_prod_new_c,v_merchant_c,'Default Rollout Replacement C',120000,'active',false,0,true,5,false,'off');

  INSERT INTO public.orders(id,merchant_id,order_number,source,currency,payment_method,payment_status,
    shipping_status,total,subtotal,amount_paid,tax_amount,shipping_fee,discount_amount,tracking_token)
  VALUES
    (v_order_a,v_merchant_a,'ORD-DEF-A','mobile_app','NGN','credit_direct','paid','pending',100000,100000,100000,0,0,0,'proof-def-a'),
    (v_unpaid_a,v_merchant_a,'ORD-DEF-A-UNPAID','online_store','NGN','card','unpaid','pending',100000,100000,0,0,0,0,'proof-def-unpaid'),
    (v_order_b,v_merchant_b,'ORD-DEF-B','whatsapp','NGN','bank_transfer','paid','pending',100000,100000,100000,0,0,0,'proof-def-b'),
    (v_order_c,v_merchant_c,'ORD-DEF-C','mobile_app','NGN','bank_transfer','paid','pending',100000,100000,100000,0,0,0,'proof-def-c');

  INSERT INTO public.order_items(id,order_id,product_id,name,price,quantity,line_extension_amount,vat_category_code,vat_rate,vat_amount)
  VALUES
    (v_line_a,v_order_a,v_prod_old_a,'Default Rollout Original A',100000,1,100000,'O',0,0),
    (v_line_b,v_order_b,v_prod_old_b,'Default Rollout Original B',100000,1,100000,'O',0,0),
    (v_line_c,v_order_c,v_prod_old_c,'Default Rollout Original C',100000,1,100000,'O',0,0);

  INSERT INTO public.transactions(merchant_id,order_id,transaction_type,amount,currency,status,gateway,gateway_reference)
  VALUES
    (v_merchant_a,v_order_a,'payment',100000,'NGN','completed','credit_direct','cd-def-a-001'),
    (v_merchant_b,v_order_b,'payment',100000,'NGN','completed','manual','bank-def-b-001'),
    (v_merchant_c,v_order_c,'payment',100000,'NGN','completed','manual','bank-def-c-001');

  -- Ordinary checkout remains untracked under default config.
  PERFORM set_config('request.jwt.claim.role','anon',true);
  IF public.claim_checkout_for_paid_order_amendment(
    v_unpaid_a,'proof-def-unpaid','paystack','BAC-DEFAULT-CHK1','NGN',10000000
  ) IS DISTINCT FROM 'untracked' THEN
    RAISE EXCEPTION 'default merchant-recorded rollout altered ordinary checkout';
  END IF;

  -- Merchant A can discover, search, preview, and confirm without any seeded config row.
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claim.sub',v_owner_a::text,true);

  IF public.read_paid_order_amendment_workspace(v_order_a)->>'canStart' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'unconfigured merchant did not advertise canStart=true';
  END IF;
  IF public.read_paid_order_amendment_document(v_order_a,'original')#>>'{inputs,merchantRecordedPricing}' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'unconfigured merchant original invoice did not pin merchantRecordedPricing';
  END IF;
  IF jsonb_array_length(public.search_paid_order_amendment_replacements(v_order_a,v_line_a,'Replacement A')) IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'unconfigured merchant replacement search did not find upgrade product';
  END IF;

  v_preview_a := public.preview_paid_order_amendment(v_order_a, jsonb_build_object(
    'lineId', v_line_a,
    'replacement', jsonb_build_object('kind','product','id',v_prod_new_a)
  ));
  IF v_preview_a->>'scenario' IS DISTINCT FROM 'merchant_recorded:product_scalar:upgrade'
    OR (v_preview_a->>'adjustmentMinor')::bigint IS DISTINCT FROM 2000000 THEN
    RAISE EXCEPTION 'unexpected preview for unconfigured merchant: %', v_preview_a;
  END IF;

  v_summary_a := public.confirm_paid_order_amendment(v_order_a, jsonb_build_object(
    'previewId', v_preview_a->>'previewId',
    'customerAgreed', true,
    'idempotencyKey', 'default-rollout-confirm-a-1',
    'reason', 'Customer upgraded item',
    'recordedDelta', jsonb_build_object('method','bank_transfer','receiptReference','TRF-DEF-A-0001')
  ));
  IF v_summary_a->>'state' IS DISTINCT FROM 'settled'
    OR NOT EXISTS (
      SELECT 1 FROM private.paid_order_amendment_config c
      WHERE c.merchant_id = v_merchant_a AND c.enabled AND c.version = 1
        AND cardinality(c.scenarios) = 9
        AND NOT c.checkout_capture_enabled
        AND NOT c.integration_wallet_checkout
        AND NOT c.automated_paystack_refunds
        AND NOT c.verified_cash_pos_enabled
        AND NOT c.staff_tender_enabled
        AND NOT c.verified_credit_direct_refunds_enabled
    ) THEN
    RAISE EXCEPTION 'confirm did not settle or materialize default config row: %', v_summary_a;
  END IF;
  IF (public.read_paid_order_amendment_document(v_order_a,'original')#>>'{inputs,order,total}')::numeric IS DISTINCT FROM 100000
    OR (public.read_paid_order_amendment_document(v_order_a,'current')#>>'{inputs,order,total}')::numeric IS DISTINCT FROM 120000 THEN
    RAISE EXCEPTION 'original/revised totals drifted after default-rollout confirmation';
  END IF;

  -- 3. Per-merchant kill switch (enabled = false) overrides the default immediately,
  --    including blocking a preview created right before the kill switch was applied.
  PERFORM set_config('request.jwt.claim.sub',v_owner_b::text,true);
  IF public.read_paid_order_amendment_workspace(v_order_b)->>'canStart' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'merchant B should start enabled by default';
  END IF;
  v_preview_b := public.preview_paid_order_amendment(v_order_b, jsonb_build_object(
    'lineId', v_line_b,
    'replacement', jsonb_build_object('kind','product','id',v_prod_new_b)
  ));

  INSERT INTO private.paid_order_amendment_config(merchant_id,version,enabled,scenarios)
  VALUES (v_merchant_b,1,false,'{}')
  ON CONFLICT (merchant_id) DO UPDATE
    SET enabled = false, version = private.paid_order_amendment_config.version + 1;

  IF public.read_paid_order_amendment_workspace(v_order_b)->>'canStart' IS DISTINCT FROM 'false'
    OR public.search_paid_order_amendment_replacements(v_order_b,v_line_b,'Replacement B') <> '[]'::jsonb THEN
    RAISE EXCEPTION 'kill switch did not suppress workspace or search for merchant B';
  END IF;
  BEGIN
    PERFORM public.preview_paid_order_amendment(v_order_b, jsonb_build_object(
      'lineId', v_line_b,
      'replacement', jsonb_build_object('kind','product','id',v_prod_new_b)
    ));
    RAISE EXCEPTION 'kill switch did not block new preview';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'scenario_disabled' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM public.confirm_paid_order_amendment(v_order_b, jsonb_build_object(
      'previewId', v_preview_b->>'previewId',
      'customerAgreed', true,
      'idempotencyKey', 'default-rollout-confirm-b-1',
      'reason', 'Should be blocked by kill switch',
      'recordedDelta', jsonb_build_object('method','cash')
    ));
    RAISE EXCEPTION 'kill switch did not block confirming pre-pause preview';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'scenario_disabled' THEN RAISE; END IF;
  END;
  IF public.read_paid_order_amendment_document(v_order_b,'original') IS NULL
    OR public.read_paid_order_amendment_document(v_order_b,'original')#>>'{inputs,merchantRecordedPricing}' = 'true' THEN
    RAISE EXCEPTION 'disabled merchant B original document returned unexpected pricing marker';
  END IF;

  -- 4. Explicit legacy override row takes precedence over the default, and the
  --    backfill helper preserves idle enabled=false kill-switch rows (merchant B)
  --    while upgrading idle active legacy rows (merchant C).
  INSERT INTO private.paid_order_amendment_config(merchant_id,version,enabled,scenarios,checkout_capture_enabled)
  VALUES (v_merchant_c,1,true,ARRAY['paystack_integration_wallet:product_scalar:equal'],true);

  PERFORM set_config('request.jwt.claim.sub',v_owner_c::text,true);
  IF public.read_paid_order_amendment_workspace(v_order_c)->>'canStart' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'explicit legacy config row fell back to merchant_recorded default';
  END IF;

  PERFORM private.upgrade_active_legacy_paid_order_amendment_configs();

  IF NOT EXISTS (
    SELECT 1 FROM private.paid_order_amendment_config c
    WHERE c.merchant_id = v_merchant_b AND NOT c.enabled AND c.version = 1
      AND cardinality(c.scenarios) = 0
  ) THEN
    RAISE EXCEPTION 'upgrade helper modified an explicit enabled=false kill-switch row';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM private.paid_order_amendment_config c
    WHERE c.merchant_id = v_merchant_c AND c.enabled AND c.version = 2
      AND cardinality(c.scenarios) = 9
      AND private.merchant_recorded_amendments_enabled(c.scenarios)
      AND NOT c.checkout_capture_enabled AND NOT c.integration_wallet_checkout
  ) THEN
    RAISE EXCEPTION 'upgrade helper did not migrate idle active legacy row to merchant_recorded';
  END IF;
  IF public.read_paid_order_amendment_workspace(v_order_c)->>'canStart' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'upgraded legacy merchant C did not advertise canStart=true';
  END IF;
END;
$$;

ROLLBACK;
