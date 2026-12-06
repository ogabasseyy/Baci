\set ON_ERROR_STOP on
\ir fixtures/paid-order-amendments/verified-funding-setup.inc.sql

BEGIN;

DO $$
DECLARE
  method text;
  fixture jsonb;
  v_order_id uuid;
  v_merchant_id uuid;
  original_payments jsonb;
  quote jsonb;
  change jsonb;
BEGIN
  FOREACH method IN ARRAY ARRAY[
    'credit_direct','paystack','korapay','klump','juicyway','cash','bank_transfer','pos','synthetic_new_gateway'
  ] LOOP
    fixture := pg_temp.verified_funding_fixture(method,true,0);
    v_order_id := (fixture->>'order')::uuid;
    v_merchant_id := (fixture->>'merchant')::uuid;
    DELETE FROM private.paid_order_verified_funding f WHERE f.order_id = v_order_id;
    UPDATE private.paid_order_amendment_config c
      SET scenarios = ARRAY['merchant_recorded:serialized_variant:equal']
      WHERE c.merchant_id = v_merchant_id;
    BEGIN
      UPDATE private.paid_order_amendment_config
        SET scenarios = array_append(scenarios,'verified_funds:credit_direct:serialized_variant:equal')
        WHERE merchant_id = v_merchant_id;
      RAISE EXCEPTION 'Configuration mixed recorded and provider settlement';
    EXCEPTION WHEN check_violation THEN
      IF SQLERRM NOT LIKE '%paid_order_amendment_settlement_family%' THEN RAISE; END IF;
    END;
    SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) INTO original_payments
      FROM public.transactions t WHERE t.order_id = v_order_id;

    PERFORM set_config('request.jwt.claim.role','authenticated',true);
    PERFORM set_config('request.jwt.claim.sub',fixture->>'actor',true);
    IF public.read_paid_order_amendment_workspace(v_order_id)->'canStart' IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION 'Merchant-recorded swap hidden for previously paid % order', method;
    END IF;
    quote := public.preview_paid_order_amendment(v_order_id,jsonb_build_object(
      'lineId',fixture->>'line','replacement',jsonb_build_object('kind','variant','id',fixture->>'variant')
    ));
    change := public.confirm_paid_order_amendment(v_order_id,jsonb_build_object(
      'previewId',quote->>'previewId','customerAgreed',true,
      'idempotencyKey','merchant-recorded-equal','reason','Synthetic same-price replacement'
    ));
    IF change->>'state' IS DISTINCT FROM 'settled'
       OR original_payments IS DISTINCT FROM (
         SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM public.transactions t WHERE t.order_id = v_order_id
       ) OR NOT EXISTS (SELECT 1 FROM public.order_items i WHERE i.order_id = v_order_id
         AND i.variant_id = (fixture->>'variant')::uuid) THEN
      RAISE EXCEPTION 'Same-price swap did not preserve the original payments for %', method;
    END IF;
  END LOOP;
END;
$$;

DO $$
DECLARE
  contract_kind text;
  fixture jsonb;
  v_order_id uuid;
  v_merchant_id uuid;
  v_discount_id uuid;
  selection jsonb;
  quote jsonb;
BEGIN
  FOREACH contract_kind IN ARRAY ARRAY['bank_card_offer','redvault'] LOOP
    fixture := pg_temp.verified_funding_fixture('paystack',true,0);
    v_order_id := (fixture->>'order')::uuid;
    v_merchant_id := (fixture->>'merchant')::uuid;
    IF contract_kind = 'bank_card_offer' THEN
      UPDATE public.orders SET payment_method = 'bank_card_offer',tax_basis = 'exclusive',discount_amount = 0
        WHERE id = v_order_id;
    END IF;
    DELETE FROM private.paid_order_verified_funding f WHERE f.order_id = v_order_id;
    UPDATE private.paid_order_amendment_config c
      SET scenarios = ARRAY['merchant_recorded:serialized_variant:equal']
      WHERE c.merchant_id = v_merchant_id;
    selection := jsonb_build_object('lineId',fixture->>'line',
      'replacement',jsonb_build_object('kind','variant','id',fixture->>'variant'));
    PERFORM set_config('request.jwt.claim.role','authenticated',true);
    PERFORM set_config('request.jwt.claim.sub',fixture->>'actor',true);
    quote := public.preview_paid_order_amendment(v_order_id,selection);
    IF contract_kind = 'bank_card_offer' THEN
      INSERT INTO private.bank_card_offer_order_snapshots(
        order_id,merchant_id,payable_kobo,customer_email,offer_quote
      ) SELECT id,merchant_id,total * 100,'financing-test@example.invalid','{}'
        FROM public.orders WHERE id = v_order_id;
    ELSE
      UPDATE private.uba_redvault_runtime
      SET commercial_terms_confirmed = true,
        commercial_terms = jsonb_build_object(
          'campaign_dates',jsonb_build_object('starts_at',now()-interval '1 day','ends_at',now()+interval '1 day'),
          'minimum_spend',jsonb_build_object('eligible_subtotal_kobo',1000),
          'caps',jsonb_build_object('discount_kobo',1000000),
          'usage_limits',jsonb_build_object('usage_limit',1000000,'usage_limit_per_customer',1000000)
        )
      WHERE partnership = 'uba_redvault';
      INSERT INTO public.discount_codes(merchant_id,code,discount_type,discount_value)
      VALUES (v_merchant_id,'SYNTHETIC-FROZEN-FINANCING','fixed_amount',10)
      RETURNING id INTO v_discount_id;
      INSERT INTO private.uba_redvault_applications(
        order_id,discount_code_id,merchant_id,quote_version_id,quote_payload_hash,
        quote_payload,customer_email,checkout_key,request_hash,
        discount_kobo,eligible_subtotal_kobo,status
      ) VALUES (v_order_id,v_discount_id,'6b5cb8a4-5575-456c-b936-8cdfae30db74',
        gen_random_uuid(),repeat('a',64),'{}','financing-test@example.invalid',
        v_order_id::text,'synthetic-request',1000,10000,'approved');
    END IF;
    IF public.read_paid_order_amendment_workspace(v_order_id)->'canStart'
        IS DISTINCT FROM 'false'::jsonb THEN
      RAISE EXCEPTION 'Workspace offered replacement on immutable % order',contract_kind;
    END IF;
    BEGIN
      PERFORM public.confirm_paid_order_amendment(v_order_id,jsonb_build_object(
        'previewId',quote->>'previewId','customerAgreed',true,
        'idempotencyKey','immutable-financing','reason','Synthetic order replacement'));
      RAISE EXCEPTION 'Accepted pending preview on immutable % order',contract_kind;
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'amendment_ineligible' THEN RAISE; END IF;
    END;
  END LOOP;
END;
$$;

DO $$
DECLARE
  fixture jsonb;
  v_order_id uuid;
  v_merchant_id uuid;
  v_delta integer;
  original_payment jsonb;
  selection jsonb;
  quote jsonb;
  payload jsonb;
  change jsonb;
  retry_change jsonb;
  invoice jsonb;
  original_invoice jsonb;
  method text;
BEGIN
  FOREACH v_delta IN ARRAY ARRAY[2000000,-2000000] LOOP
    fixture := pg_temp.verified_funding_fixture('credit_direct',false,v_delta);
    v_order_id := (fixture->>'order')::uuid;
    v_merchant_id := (fixture->>'merchant')::uuid;
    method := CASE WHEN v_delta > 0 THEN 'bank_transfer' ELSE 'pos' END;
    DELETE FROM private.paid_order_bank_evidence e WHERE e.bound_order_id = v_order_id;
    DELETE FROM private.paid_order_verified_funding f WHERE f.order_id = v_order_id;
    UPDATE private.paid_order_amendment_config c SET scenarios = ARRAY[
      'merchant_recorded:serialized_variant:upgrade','merchant_recorded:serialized_variant:downgrade'
    ] WHERE c.merchant_id = v_merchant_id;
    SELECT to_jsonb(t) INTO STRICT original_payment FROM public.transactions t WHERE t.order_id = v_order_id;
    PERFORM set_config('request.jwt.claim.role','authenticated',true);
    PERFORM set_config('request.jwt.claim.sub',fixture->>'actor',true);

    selection := jsonb_build_object('lineId',fixture->>'line',
      'replacement',jsonb_build_object('kind','variant','id',fixture->>'variant'));
    IF public.read_paid_order_amendment_workspace(v_order_id)->>'canStart' IS DISTINCT FROM 'true'
       OR NOT public.search_paid_order_amendment_replacements(v_order_id,(fixture->>'line')::uuid,'Tecno Pop 20')
         @> jsonb_build_array(jsonb_build_object('id',fixture->>'variant')) THEN
      RAISE EXCEPTION 'Signed-delta replacement was not discoverable for %',v_delta;
    END IF;
    quote := public.preview_paid_order_amendment(v_order_id,selection);
    IF quote->>'canRecordMerchantDelta' IS DISTINCT FROM 'true'
       OR (quote->>'adjustmentMinor')::integer IS DISTINCT FROM v_delta THEN
      RAISE EXCEPTION 'Preview did not derive the exact signed difference for %',v_delta;
    END IF;
    payload := jsonb_build_object('previewId',quote->>'previewId','customerAgreed',true,
      'idempotencyKey','merchant-recorded-difference','reason','Synthetic difference');
    BEGIN
      PERFORM public.confirm_paid_order_amendment(v_order_id,payload);
      RAISE EXCEPTION 'Confirmation accepted an unrecorded difference';
    EXCEPTION WHEN invalid_parameter_value THEN
      IF SQLERRM <> 'invalid_amendment_confirmation' THEN RAISE; END IF;
    END;
    payload := payload || jsonb_build_object('recordedDelta',jsonb_build_object(
      'method',method,'receiptReference',' STAGE-RECEIPT-001 '));
    change := public.confirm_paid_order_amendment(v_order_id,payload);
    retry_change := public.confirm_paid_order_amendment(v_order_id,payload);
    IF change->>'state' IS DISTINCT FROM 'settled'
       OR change IS DISTINCT FROM retry_change
       OR original_payment IS DISTINCT FROM (SELECT to_jsonb(t) FROM public.transactions t
         WHERE t.id = (original_payment->>'id')::uuid)
       OR (SELECT count(*) FROM public.transactions t WHERE t.order_id = v_order_id) <> 2
       OR NOT EXISTS (SELECT 1 FROM public.transactions t WHERE t.order_id = v_order_id
         AND t.gateway = 'manual' AND (t.amount*100)::integer = abs(v_delta)
         AND t.transaction_type = CASE WHEN v_delta > 0 THEN 'payment' ELSE 'refund' END
         AND t.metadata->>'payment_method' = method) THEN
      RAISE EXCEPTION 'Signed difference changed the capture or failed exact-once recording for %',v_delta;
    END IF;
    invoice := public.read_paid_order_amendment_document(v_order_id,'current');
    original_invoice := public.read_paid_order_amendment_document(v_order_id,'original');
    IF original_invoice#>>'{inputs,items,0,name}' IS DISTINCT FROM 'Tecno Pop 10'
       OR invoice#>>'{inputs,items,0,name}' IS DISTINCT FROM 'Tecno Pop 20'
       OR (invoice#>>'{inputs,order,amount_paid}')::numeric IS DISTINCT FROM 129867.50 + v_delta::numeric/100
       OR (SELECT count(*) FROM private.paid_order_amendment_documents d
         WHERE d.amendment_id = (change->>'amendmentId')::uuid) <> 1 THEN
      RAISE EXCEPTION 'Invoice did not preserve the original and show the net difference for %',v_delta;
    END IF;
    IF v_delta < 0 AND (
      NOT COALESCE(invoice#>'{inputs,payments}' @> jsonb_build_array(jsonb_build_object(
        'amount',abs(v_delta)::numeric/100,'transaction_type','refund','payment_method',method
      )),false) OR original_invoice#>'{inputs,payments}' @> '[{"transaction_type":"refund"}]'::jsonb
    ) THEN RAISE EXCEPTION 'Only the revised invoice should show the merchant-recorded refund'; END IF;
    BEGIN
      UPDATE public.transactions SET amount = amount + 1 WHERE id = (original_payment->>'id')::uuid;
      RAISE EXCEPTION 'Original ledger entry could be overwritten';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'amendment_hold' THEN RAISE; END IF;
    END;
  END LOOP;
END;
$$;

DO $$
DECLARE
  f jsonb := pg_temp.verified_funding_fixture('credit_direct',false,0);
  o uuid := (f->>'order')::uuid;
  m uuid := (f->>'merchant')::uuid;
  quote jsonb;
  advisory_lock_key bigint := pg_catalog.hashtextextended('baci_order_payment:' || o::text, 0);
  advisory_locks_before bigint;
  advisory_locks_after bigint;
BEGIN
  IF has_function_privilege('anon', 'private.lock_order_payment_for_refund_review()', 'EXECUTE')
    OR has_function_privilege('authenticated', 'private.lock_order_payment_for_refund_review()', 'EXECUTE')
    OR has_function_privilege('service_role', 'private.lock_order_payment_for_refund_review()', 'EXECUTE') THEN
    RAISE EXCEPTION 'refund review lock trigger helper is directly callable by a runtime role';
  END IF;
  DELETE FROM private.paid_order_verified_funding WHERE order_id = o;
  UPDATE private.paid_order_amendment_config SET scenarios = ARRAY['merchant_recorded:serialized_variant:equal']
    WHERE merchant_id = m;
  PERFORM set_config('request.jwt.claim.sub',f->>'actor',true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  quote := public.preview_paid_order_amendment(o,jsonb_build_object('lineId',f->>'line',
    'replacement',jsonb_build_object('kind','variant','id',f->>'variant')));

  SELECT count(*) INTO advisory_locks_before
  FROM pg_catalog.pg_locks
  WHERE pid = pg_catalog.pg_backend_pid()
    AND locktype = 'advisory'
    AND objsubid = 1
    AND ((classid::bigint << 32) | objid::bigint) = advisory_lock_key;

  PERFORM set_config('request.jwt.claim.role','service_role',true);
  INSERT INTO public.reconciliation_review(issue_type,order_id,merchant_id,reason)
  VALUES ('provider_refund_outside_cancellation',o,m,'Synthetic unresolved provider refund');

  SELECT count(*) INTO advisory_locks_after
  FROM pg_catalog.pg_locks
  WHERE pid = pg_catalog.pg_backend_pid()
    AND locktype = 'advisory'
    AND objsubid = 1
    AND ((classid::bigint << 32) | objid::bigint) = advisory_lock_key;

  IF advisory_locks_before <> 0 OR advisory_locks_after < 1 THEN
    RAISE EXCEPTION 'Inserting provider refund review did not acquire baci_order_payment advisory lock (before=%, after=%)',
      advisory_locks_before, advisory_locks_after;
  END IF;

  PERFORM set_config('request.jwt.claim.sub',f->>'actor',true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  IF public.read_paid_order_amendment_workspace(o)->>'canStart' IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Unresolved provider refund remained eligible';
  END IF;
  BEGIN
    PERFORM public.confirm_paid_order_amendment(o,jsonb_build_object(
      'previewId',quote->>'previewId','customerAgreed',true,
      'idempotencyKey','refund-review-blocked','reason','Synthetic review race test'));
    RAISE EXCEPTION 'Confirmation accepted pending preview after unresolved provider refund review';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'amendment_ineligible' THEN RAISE; END IF;
  END;
END;
$$;

DO $$
DECLARE
  f jsonb := pg_temp.verified_funding_fixture('cash');
  o uuid := (f->>'order')::uuid;
  m uuid := (f->>'merchant')::uuid;
  earlier_order uuid := gen_random_uuid();
  quote jsonb;
  bank uuid;
  payload jsonb;
BEGIN
  DELETE FROM private.paid_order_bank_evidence WHERE bound_order_id = o;
  DELETE FROM private.paid_order_verified_funding WHERE order_id = o;
  UPDATE private.paid_order_amendment_config SET scenarios = ARRAY['merchant_recorded:serialized_variant:upgrade']
    WHERE merchant_id = m;
  INSERT INTO public.orders(id,merchant_id,order_number,source,currency,total,subtotal)
  VALUES (earlier_order,m,'STAGE-PREVIOUS-' || earlier_order,'mobile_app','NGN',20000,20000);
  INSERT INTO private.paid_order_bank_evidence(merchant_id,account_id,bank_transaction_id,direction,
    amount_minor,currency,occurred_at,statement_entry,collection_method,bound_order_id)
  SELECT m,c.bank_account_id,'tender:pos:LEGACY-REC-001','incoming',2000000,'NGN',clock_timestamp(),
    'Previously recorded POS receipt','pos',earlier_order FROM private.paid_order_amendment_config c WHERE c.merchant_id = m;
  SELECT bank_account_id INTO bank FROM private.paid_order_amendment_config WHERE merchant_id = m;
  PERFORM public.register_paid_order_bank_evidence(bank,'legacy-Bank-01','incoming',2000000,
    clock_timestamp()-interval '1 minute','Synthetic imported bank receipt',NULL,earlier_order);
  PERFORM set_config('request.jwt.claim.sub',f->>'actor',true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  quote := public.preview_paid_order_amendment(o,jsonb_build_object('lineId',f->>'line',
    'replacement',jsonb_build_object('kind','variant','id',f->>'variant')));
  BEGIN
    PERFORM public.confirm_paid_order_amendment(o,jsonb_build_object('previewId',quote->>'previewId',
      'customerAgreed',true,'idempotencyKey','merchant-receipt-legacy','reason','Synthetic receipt collision',
      'recordedDelta',jsonb_build_object('method','pos','receiptReference','legacy-rec-001')));
    RAISE EXCEPTION 'Existing POS receipt was recorded a second time';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'amendment_delta_receipt_used' THEN RAISE; END IF;
  END;
  payload := jsonb_build_object('previewId',quote->>'previewId','customerAgreed',true,
    'idempotencyKey','merchant-bank-de-duplicate','reason','Synthetic bank receipt collision');
  BEGIN
    PERFORM public.confirm_paid_order_amendment(o,payload ||
      '{"recordedDelta":{"method":"bank_transfer","receiptReference":"LEGACY-bank-01"}}');
    RAISE EXCEPTION 'Imported bank receipt was recorded a second time';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'amendment_delta_receipt_used' THEN RAISE; END IF;
  END;
  PERFORM public.confirm_paid_order_amendment(o,payload ||
    '{"recordedDelta":{"method":"bank_transfer","receiptReference":"New-Transfer-01"}}');
  PERFORM set_config('request.jwt.claim.role','service_role',true);
  BEGIN
    PERFORM public.register_paid_order_bank_evidence(bank,'new-transfer-01','incoming',2000000,
      clock_timestamp()-interval '1 minute','Synthetic recorded bank receipt',NULL,earlier_order);
    RAISE EXCEPTION 'Bank evidence imported a recorded receipt a second time';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'bank_evidence_requires_reconciliation' THEN RAISE; END IF;
  END;
END;
$$;

DO $$
DECLARE
  f jsonb := pg_temp.verified_funding_fixture('cash',false,0);
  o uuid := (f->>'order')::uuid;
  m uuid := (f->>'merchant')::uuid;
  quote jsonb;
  before_revision jsonb;
  after_revision jsonb;
BEGIN
  DELETE FROM private.paid_order_verified_funding WHERE order_id = o;
  UPDATE public.orders SET gift_wrapping_fee = 500,
    total = total + 500,amount_paid = amount_paid + 500 WHERE id = o;
  UPDATE public.transactions SET amount = amount + 500 WHERE order_id = o;
  UPDATE private.paid_order_amendment_config SET scenarios = ARRAY['merchant_recorded:serialized_variant:equal']
    WHERE merchant_id = m;
  PERFORM set_config('request.jwt.claim.sub',f->>'actor',true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  quote := public.preview_paid_order_amendment(o,jsonb_build_object('lineId',f->>'line',
    'replacement',jsonb_build_object('kind','variant','id',f->>'variant')));
  PERFORM public.confirm_paid_order_amendment(o,jsonb_build_object('previewId',quote->>'previewId',
    'customerAgreed',true,'idempotencyKey','frozen-gift-wrap','reason','Synthetic gift-wrapped order'));
  before_revision := public.read_paid_order_amendment_document(o,'original');
  after_revision := public.read_paid_order_amendment_document(o,'current');
  IF (before_revision#>>'{inputs,order,gift_wrapping_fee}')::numeric IS DISTINCT FROM 500
     OR (after_revision#>>'{inputs,order,gift_wrapping_fee}')::numeric IS DISTINCT FROM 500
     OR before_revision#>>'{inputs,order,total}' IS DISTINCT FROM after_revision#>>'{inputs,order,total}' THEN
    RAISE EXCEPTION 'Gift wrapping was not preserved in original and revised document inputs';
  END IF;
END;
$$;

DO $$
DECLARE
  f jsonb := pg_temp.verified_funding_fixture('cash',false,2000000);
  o uuid := (f->>'order')::uuid;
  m uuid := (f->>'merchant')::uuid;
  amended_item_id uuid := (f->>'line')::uuid;
  replacement_product uuid;
  new_price numeric;
  included_tax numeric;
  quote jsonb;
  revised jsonb;
BEGIN
  DELETE FROM private.paid_order_bank_evidence WHERE bound_order_id = o;
  DELETE FROM private.paid_order_verified_funding WHERE order_id = o;
  UPDATE public.merchants SET vat_registration_status = 'registered',vat_rate = 7.5 WHERE id = m;
  SELECT v.product_id INTO replacement_product FROM public.product_variants v WHERE v.id = (f->>'variant')::uuid;
  UPDATE public.products SET taxable = true,vat_category_code = 'S',vat_rate = 7.5
    WHERE id = replacement_product RETURNING price INTO new_price;
  included_tax := round(new_price * 7.5 / 107.5,2);
  UPDATE public.order_items SET vat_category_code = 'S',vat_rate = 7.5,vat_amount = round(price * 7.5 / 107.5,2)
    WHERE id = amended_item_id;
  UPDATE public.orders SET tax_basis = 'inclusive',
    tax_amount = (SELECT vat_amount FROM public.order_items WHERE id = amended_item_id)
    WHERE id = o;
  UPDATE private.paid_order_amendment_config SET scenarios = ARRAY['merchant_recorded:serialized_variant:upgrade']
    WHERE merchant_id = m;
  PERFORM set_config('request.jwt.claim.sub',f->>'actor',true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  quote := public.preview_paid_order_amendment(o,jsonb_build_object('lineId',f->>'line',
    'replacement',jsonb_build_object('kind','variant','id',f->>'variant')));
  PERFORM public.confirm_paid_order_amendment(o,jsonb_build_object('previewId',quote->>'previewId',
    'customerAgreed',true,'idempotencyKey','inclusive-vat-change','reason','Synthetic tax-inclusive swap',
    'recordedDelta',jsonb_build_object('method','cash')));
  revised := public.read_paid_order_amendment_document(o,'current');
  IF (quote->>'adjustmentMinor')::numeric IS DISTINCT FROM 2000000
    OR (revised#>>'{inputs,order,total}')::numeric IS DISTINCT FROM new_price
    OR (revised#>>'{inputs,order,tax_amount}')::numeric IS DISTINCT FROM included_tax
    OR (revised#>>'{inputs,items,0,vat_amount}')::numeric IS DISTINCT FROM included_tax
    OR (revised#>>'{inputs,taxSubtotals,0,taxable_amount}')::numeric IS DISTINCT FROM new_price - included_tax THEN
    RAISE EXCEPTION 'Inclusive VAT did not reconcile after confirmation and invoice projection';
  END IF;
END;
$$;

DO $$
DECLARE
  f jsonb := pg_temp.verified_funding_fixture('cash',false,2000000);
  o uuid := (f->>'order')::uuid;
  m uuid := (f->>'merchant')::uuid;
  amended_item_id uuid := (f->>'line')::uuid;
  exempt_product uuid := gen_random_uuid();
  replacement_product uuid;
  unamended_doc jsonb;
  quote jsonb;
  original_doc jsonb;
  revised_doc jsonb;
  live_doc jsonb;
BEGIN
  DELETE FROM private.paid_order_bank_evidence WHERE bound_order_id = o;
  DELETE FROM private.paid_order_verified_funding WHERE order_id = o;
  UPDATE public.merchants SET vat_registration_status = 'registered',vat_rate = 7.5 WHERE id = m;
  SELECT v.product_id INTO replacement_product FROM public.product_variants v WHERE v.id = (f->>'variant')::uuid;
  UPDATE public.products SET taxable = false,vat_category_code = 'E',vat_rate = 0
    WHERE id = replacement_product;
  INSERT INTO public.products(id,merchant_id,name,price,status,taxable,vat_category_code,vat_rate)
  VALUES (exempt_product,m,'VAT-exempt accessory',5000,'active',false,'E',0);
  UPDATE public.order_items SET vat_category_code = 'E',vat_rate = 0,vat_amount = 0
    WHERE id = amended_item_id;
  INSERT INTO public.order_items(id,order_id,product_id,name,price,quantity,vat_category_code,vat_rate,vat_amount)
  VALUES (gen_random_uuid(),o,exempt_product,'VAT-exempt accessory',5000,1,'E',0,0);
  UPDATE public.orders SET subtotal = subtotal + 5000,total = total + 5000,
    amount_paid = amount_paid + 5000,tax_amount = 0,tax_basis = 'exclusive',
    tax_exclusive_amount = subtotal + 5000,tax_inclusive_amount = total + 5000
    WHERE id = o;
  UPDATE public.transactions SET amount = amount + 5000 WHERE order_id = o;
  INSERT INTO public.order_tax_subtotals(order_id,vat_category_code,vat_rate,taxable_amount,tax_amount,exemption_reason)
  SELECT o,'E',0,subtotal,0,'Statutory educational exemption' FROM public.orders WHERE id = o
  ON CONFLICT (order_id,vat_category_code,vat_rate) DO UPDATE
    SET taxable_amount = EXCLUDED.taxable_amount,
        tax_amount = EXCLUDED.tax_amount,
        exemption_reason = EXCLUDED.exemption_reason;
  UPDATE private.paid_order_amendment_config SET scenarios = ARRAY['merchant_recorded:serialized_variant:upgrade']
    WHERE merchant_id = m;

  PERFORM set_config('request.jwt.claim.sub',f->>'actor',true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  unamended_doc := public.read_paid_order_amendment_document(o,'original');
  IF NOT COALESCE(unamended_doc#>'{inputs,taxSubtotals}' @> '[{"vat_category_code":"E","exemption_reason":"Statutory educational exemption"}]'::jsonb,false) THEN
    RAISE EXCEPTION 'Unamended pinned document dropped exemption_reason: %',unamended_doc;
  END IF;

  quote := public.preview_paid_order_amendment(o,jsonb_build_object('lineId',f->>'line',
    'replacement',jsonb_build_object('kind','variant','id',f->>'variant')));
  PERFORM public.confirm_paid_order_amendment(o,jsonb_build_object('previewId',quote->>'previewId',
    'customerAgreed',true,'idempotencyKey','exempt-reason-preserved','reason','Synthetic VAT-exempt replacement',
    'recordedDelta',jsonb_build_object('method','cash')));

  original_doc := public.read_paid_order_amendment_document(o,'original');
  revised_doc := public.read_paid_order_amendment_document(o,'current');
  live_doc := public.read_paid_order_amendment_document(o,'live');
  IF NOT COALESCE(original_doc#>'{inputs,taxSubtotals}' @> '[{"vat_category_code":"E","exemption_reason":"Statutory educational exemption"}]'::jsonb,false)
    OR NOT COALESCE(revised_doc#>'{inputs,taxSubtotals}' @> '[{"vat_category_code":"E","exemption_reason":"Statutory educational exemption"}]'::jsonb,false)
    OR NOT COALESCE(live_doc#>'{inputs,taxSubtotals}' @> '[{"vat_category_code":"E","exemption_reason":"Statutory educational exemption"}]'::jsonb,false) THEN
    RAISE EXCEPTION 'Amended documents dropped frozen E exemption_reason (original=%, revised=%, live=%)',
      original_doc#>'{inputs,taxSubtotals}',revised_doc#>'{inputs,taxSubtotals}',live_doc#>'{inputs,taxSubtotals}';
  END IF;
END;
$$;

DO $$
DECLARE
  fiscal_field text;
  fixture jsonb;
  v_order_id uuid;
  v_merchant_id uuid;
  quote jsonb;
BEGIN
  FOREACH fiscal_field IN ARRAY ARRAY['firs_irn','firs_csid','firs_qr_code','invoice_pdf_url'] LOOP
    fixture := pg_temp.verified_funding_fixture('paystack',true,0);
    v_order_id := (fixture->>'order')::uuid;
    v_merchant_id := (fixture->>'merchant')::uuid;
    DELETE FROM private.paid_order_verified_funding f WHERE f.order_id = v_order_id;
    UPDATE private.paid_order_amendment_config c
      SET scenarios = ARRAY['merchant_recorded:serialized_variant:equal']
      WHERE c.merchant_id = v_merchant_id;

    PERFORM set_config('request.jwt.claim.role','authenticated',true);
    PERFORM set_config('request.jwt.claim.sub',fixture->>'actor',true);
    quote := public.preview_paid_order_amendment(v_order_id,jsonb_build_object(
      'lineId',fixture->>'line',
      'replacement',jsonb_build_object('kind','variant','id',fixture->>'variant')
    ));

    EXECUTE format('UPDATE public.orders SET %I = %L WHERE id = $1', fiscal_field, 'SYNTHETIC-' || fiscal_field)
      USING v_order_id;

    IF public.read_paid_order_amendment_workspace(v_order_id)->'canStart'
        IS DISTINCT FROM 'false'::jsonb THEN
      RAISE EXCEPTION 'Workspace offered replacement on fiscalized/static-PDF order (%)', fiscal_field;
    END IF;
    BEGIN
      PERFORM public.confirm_paid_order_amendment(v_order_id,jsonb_build_object(
        'previewId',quote->>'previewId','customerAgreed',true,
        'idempotencyKey','fiscalized-' || fiscal_field,'reason','Synthetic fiscalized guard test'));
      RAISE EXCEPTION 'Confirmation accepted pending preview on fiscalized/static-PDF order (%)', fiscal_field;
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'amendment_ineligible' THEN RAISE; END IF;
    END;
  END LOOP;
END;
$$;

DO $$
DECLARE
  f jsonb := pg_temp.verified_funding_fixture('cash',false,0);
  v_order_id uuid := (f->>'order')::uuid;
  v_merchant_id uuid := (f->>'merchant')::uuid;
  v_line_id uuid := (f->>'line')::uuid;
  historical_doc jsonb;
BEGIN
  -- Historical unamended order with null line vat_amount keeps stored
  -- order_tax_subtotals instead of overwriting them with zero-VAT subtotals.
  DELETE FROM private.paid_order_verified_funding WHERE order_id = v_order_id;
  -- Set null line vat_amount while merchant is unregistered so the order_items
  -- trigger does not rebuild order_tax_subtotals, reproducing pre-backfill rows.
  UPDATE public.order_items SET vat_category_code = 'S',vat_rate = 7.5,vat_amount = NULL WHERE id = v_line_id;
  UPDATE public.merchants SET vat_registration_status = 'registered',vat_rate = 7.5 WHERE id = v_merchant_id;
  UPDATE public.orders SET tax_amount = 750,tax_basis = 'exclusive' WHERE id = v_order_id;
  INSERT INTO public.order_tax_subtotals(order_id,vat_category_code,vat_rate,taxable_amount,tax_amount,exemption_reason)
  VALUES (v_order_id,'S',7.5,10000,750,NULL)
  ON CONFLICT (order_id,vat_category_code,vat_rate) DO UPDATE
    SET taxable_amount = EXCLUDED.taxable_amount,
        tax_amount = EXCLUDED.tax_amount,
        exemption_reason = EXCLUDED.exemption_reason;
  UPDATE private.paid_order_amendment_config SET scenarios = ARRAY[
    'merchant_recorded:serialized_variant:equal','merchant_recorded:condition_offer:equal'
  ] WHERE merchant_id = v_merchant_id;

  PERFORM set_config('request.jwt.claim.sub',f->>'actor',true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  historical_doc := public.read_paid_order_amendment_document(v_order_id,'original');
  IF historical_doc#>'{inputs,merchantRecordedPricing}' IS NOT NULL
    OR NOT COALESCE(historical_doc#>'{inputs,taxSubtotals}' @> '[{"vat_category_code":"S","vat_rate":7.5,"tax_amount":750}]'::jsonb,false) THEN
    RAISE EXCEPTION 'Historical order with null line vat_amount lost stored tax subtotal: %', historical_doc;
  END IF;
END;
$$;

DO $$
DECLARE
  f jsonb := pg_temp.verified_funding_fixture('cash',false,0);
  v_order_id uuid := (f->>'order')::uuid;
  v_merchant_id uuid := (f->>'merchant')::uuid;
  v_variant_line_id uuid := (f->>'line')::uuid;
  v_offer_line_id uuid := gen_random_uuid();
  source_product uuid;
  replacement_product uuid := gen_random_uuid();
  source_offer uuid := gen_random_uuid();
  replacement_offer uuid := gen_random_uuid();
  v_line_price numeric := 129867.50;
BEGIN
  -- Verify enforce_order_item_product_offer rejects mixed variant+offer lines
  -- and search_paid_order_amendment_replacements returns condition_offer hits
  -- for offer-only lines while keeping variant lines isolated.
  DELETE FROM private.paid_order_verified_funding WHERE order_id = v_order_id;
  UPDATE private.paid_order_amendment_config SET scenarios = ARRAY[
    'merchant_recorded:condition_offer:equal'
  ] WHERE merchant_id = v_merchant_id;

  SELECT product_id INTO STRICT source_product FROM public.order_items WHERE id = v_variant_line_id;
  UPDATE public.products SET has_condition_offers = true,manage_stock = true,has_variants = false,
    inventory_tracking_policy = 'off' WHERE id = source_product;
  INSERT INTO public.products(id,merchant_id,name,price,status,taxable,vat_rate,has_condition_offers,manage_stock,has_variants,inventory_tracking_policy)
  VALUES (replacement_product,v_merchant_id,'Condition Offer Mixed Replacement',v_line_price,'active',false,0,true,true,false,'off');
  INSERT INTO public.product_offers(id,product_id,merchant_id,condition,price,stock_quantity,status)
  VALUES (source_offer,source_product,v_merchant_id,'used',v_line_price,5,'active'),
    (replacement_offer,replacement_product,v_merchant_id,'used',v_line_price,5,'active');

  -- Mixed variant_id + product_offer_id line is rejected at write time by trigger.
  BEGIN
    UPDATE public.order_items SET product_offer_id = source_offer,condition = 'used'
    WHERE id = v_variant_line_id;
    RAISE EXCEPTION 'Mixed variant_id + product_offer_id order line was unexpectedly accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'order_item_condition_offer_mismatch' THEN RAISE; END IF;
  END;

  -- Seed a legacy mixed row bypassing the write trigger (within this rolled-back
  -- test transaction) so the search predicate line.variant_id IS NULL is directly exercised.
  ALTER TABLE public.order_items DISABLE TRIGGER enforce_order_item_product_offer;
  UPDATE public.order_items SET product_offer_id = source_offer,condition = 'used'
  WHERE id = v_variant_line_id;
  ALTER TABLE public.order_items ENABLE TRIGGER enforce_order_item_product_offer;

  -- Positive-control line: offer-only (variant_id IS NULL) on the same order.
  INSERT INTO public.order_items(id,order_id,product_id,variant_id,product_offer_id,condition,name,price,quantity,vat_rate,vat_amount)
  VALUES (v_offer_line_id,v_order_id,source_product,NULL,source_offer,'used','Tecno Pop 10',v_line_price,1,0,0);
  UPDATE public.orders SET subtotal = subtotal + v_line_price,total = total + v_line_price,
    amount_paid = amount_paid + v_line_price,tax_amount = 0,
    tax_exclusive_amount = subtotal + v_line_price,tax_inclusive_amount = total + v_line_price
  WHERE id = v_order_id;
  UPDATE public.transactions SET amount = amount + v_line_price WHERE order_id = v_order_id;

  PERFORM set_config('request.jwt.claim.sub',f->>'actor',true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  IF public.read_paid_order_amendment_workspace(v_order_id)->>'canStart' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Workspace was unexpectedly ineligible during condition_offer search regression test';
  END IF;
  IF NOT public.search_paid_order_amendment_replacements(v_order_id,v_offer_line_id,'Condition Offer Mixed')
    @> jsonb_build_array(jsonb_build_object('id',replacement_offer)) THEN
    RAISE EXCEPTION 'Offer-only positive control line did not find condition_offer replacement';
  END IF;
  IF public.search_paid_order_amendment_replacements(v_order_id,v_variant_line_id,'Condition Offer Mixed') <> '[]'::jsonb THEN
    RAISE EXCEPTION 'Search returned condition_offer replacements for a stored mixed variant+offer line';
  END IF;

  -- Unamended paid mobile_app order returns an atomic snapshot even when
  -- paid_order_amendment_config is disabled.
  PERFORM set_config('request.jwt.claim.role','service_role',true);
  UPDATE public.orders SET source = 'mobile_app' WHERE id = v_order_id;
  UPDATE private.paid_order_amendment_config SET enabled = false WHERE merchant_id = v_merchant_id;
  PERFORM set_config('request.jwt.claim.sub',f->>'actor',true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  IF public.read_paid_order_amendment_document(v_order_id,'original') IS NULL THEN
    RAISE EXCEPTION 'Disabled-config paid mobile_app order did not return an atomic original snapshot';
  END IF;
END;
$$;

ROLLBACK;
