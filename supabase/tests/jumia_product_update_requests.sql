-- Synthetic rollback-only replay. Reuse real R2/R3/R4 preparation, then seed
-- exactly one protected R4 settled item without network activity.
CREATE TEMP TABLE r6_prior_xid AS SELECT pg_current_xact_id() AS id;
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL synchronous_commit='on';
\ir jumia_create_claim_fixture.inc.sql
\ir jumia_create_settlement_attempt.inc.sql

DO $default_off$
DECLARE f pg_temp.create_fixture%ROWTYPE;
BEGIN
  SELECT * INTO STRICT f FROM pg_temp.create_fixture;
  ASSERT NOT jumia_create_private.manual_price_dispatch_ready();
  ASSERT NOT has_function_privilege('authenticated','jumia_create_private.manual_price_dispatch_ready()','EXECUTE');
  PERFORM set_config('request.jwt.claim.sub',f.user_id::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',f.user_id)::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.create_jumia_product_update_request(
      f.merchant_id,f.integration_id,gen_random_uuid(),'synthetic-disabled-price','price');
    RAISE assert_failure USING MESSAGE='The default gate must reject new price intents';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  RESET ROLE;
END $default_off$;

-- Only disposable fixture-admin SQL can substitute this gate. We roll back
-- before exiting; an authenticated user has no equivalent flag or setter.
CREATE OR REPLACE FUNCTION jumia_create_private.manual_price_dispatch_ready()
RETURNS boolean LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path='' AS $$ SELECT true $$;

-- Keep join planning for the synthetic listing inside the 225 ms claim
-- window on cold CI runners. The real dispatch deadline still applies.
SET LOCAL join_collapse_limit = 1;

DO $manual$
DECLARE
  f pg_temp.create_fixture%ROWTYPE;
  frame jsonb; attempt uuid:=gen_random_uuid(); feed uuid:=gen_random_uuid();
  item uuid; remote_product uuid:=gen_random_uuid(); remote_variant uuid:=gen_random_uuid();
  mapping uuid; durable uuid; result record; saved jsonb; admitted jsonb; baseline integer;
  update_feed uuid:=gen_random_uuid(); update_attempt uuid; feed_evidence jsonb; catalog_evidence jsonb;
  anchor uuid:=gen_random_uuid(); source_sample public.jumia_product_update_requests;
  first_key constant text:='r6-manual-first';
  second_key constant text:='r6-manual-second';
  t timestamptz;
BEGIN
  ASSERT NOT has_function_privilege('anon',
    'public.create_jumia_product_update_request(uuid,uuid,uuid,text,text)','EXECUTE');
  ASSERT NOT has_function_privilege('service_role',
    'public.create_jumia_product_update_request(uuid,uuid,uuid,text,text)','EXECUTE');
  ASSERT NOT has_function_privilege('authenticated',
    'jumia_create_private.commit_manual_price_attempt(jsonb,timestamptz,timestamptz)','EXECUTE');
  ASSERT NOT has_function_privilege('service_role',
    'jumia_create_private.record_manual_price_receipt(uuid,uuid,uuid)','EXECUTE');
  ASSERT NOT has_function_privilege('authenticated',
    'jumia_create_private.complete_manual_price_success(uuid,uuid,uuid,jsonb,jsonb,timestamptz,timestamptz)','EXECUTE');
  ASSERT NOT has_table_privilege('authenticated','public.jumia_product_update_requests','INSERT,UPDATE,DELETE');
  ASSERT NOT has_column_privilege('authenticated','public.jumia_product_update_requests','attempt_token','SELECT');
  SELECT * INTO STRICT f FROM pg_temp.create_fixture;
  frame:=pg_temp.settlement_prepare_attempt(attempt);
  PERFORM pg_temp.seed_settlement_attempt(frame,(SELECT id FROM pg_temp.r6_prior_xid));
  ASSERT jumia_create_private.record_create_receipt(frame,feed);
  SELECT id INTO STRICT item FROM public.jumia_product_export_batch_items
    WHERE batch_id=f.batch_id AND seller_sku='R4-1';
  INSERT INTO public.jumia_product_mappings(product_id,variant_id,merchant_id,jumia_shop_id,jumia_sku,jumia_seller_sku,
    jumia_product_id,is_active,sync_status,jumia_price)
    VALUES(f.product_id,f.variant_id,f.merchant_id,f.shop_id::text,'R4-1','R4-1',remote_product::text,true,'synced',1)
    RETURNING id INTO mapping;
  PERFORM set_config('request.jwt.claim.sub',f.user_id::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',f.user_id)::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.create_jumia_product_update_request(f.merchant_id,f.integration_id,mapping,first_key,'price');
    RAISE assert_failure USING MESSAGE='A cached synced mapping cannot substitute for R4 creation evidence';
  EXCEPTION WHEN no_data_found THEN NULL; END;
  BEGIN
    PERFORM public.create_jumia_product_update_request(f.merchant_id,f.integration_id,mapping,first_key,'stock');
    RAISE assert_failure USING MESSAGE='Stock lacks an independent write scope';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
  RESET ROLE;
  UPDATE jumia_create_private.create_settlement SET checkpoint=jsonb_build_object('stage','catalog','rows',
    jsonb_build_array(jsonb_build_object('itemId',item,'kind','created','sellerSku','R4-1',
      'productId',remote_product,'variationId',remote_variant)))
    WHERE attempt_id=attempt;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.create_jumia_product_update_request(gen_random_uuid(),f.integration_id,mapping,first_key,'price');
    RAISE assert_failure USING MESSAGE='Foreign merchant';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SELECT * INTO STRICT result FROM public.create_jumia_product_update_request(
    f.merchant_id,f.integration_id,mapping,first_key,'price');
  durable:=result.request_id;
  ASSERT result.status='queued' AND NOT result.replayed;
  ASSERT EXISTS (SELECT id FROM public.jumia_product_update_requests WHERE id=durable);
  BEGIN
    PERFORM public.create_jumia_product_update_request(f.merchant_id,f.integration_id,mapping,second_key,'price');
    RAISE assert_failure USING MESSAGE='No second pending action may wait and publish later';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    PERFORM public.create_jumia_product_update_request(f.merchant_id,f.integration_id,gen_random_uuid(),first_key,'price');
    RAISE assert_failure USING MESSAGE='Same key, different binding';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  RESET ROLE;
  BEGIN
    UPDATE public.marketplace_integrations SET is_active=false WHERE id=f.integration_id;
    ASSERT EXISTS (SELECT FROM public.jumia_product_update_requests WHERE id=durable
      AND status='cancelled' AND attempt_token IS NULL),'Disconnect cancels only never-attempted work';
    UPDATE public.marketplace_integrations SET is_active=true WHERE id=f.integration_id;
    SET LOCAL ROLE authenticated;
    SELECT * INTO STRICT result FROM public.create_jumia_product_update_request(
      f.merchant_id,f.integration_id,mapping,first_key,'price');
    ASSERT result.status='cancelled' AND result.replayed,'Reconnect cannot reopen the same key';
    RESET ROLE;
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  BEGIN
    DELETE FROM public.product_variants WHERE id=f.variant_id;
    ASSERT EXISTS (SELECT FROM public.jumia_product_update_requests WHERE id=durable AND mapping_id IS NULL
      AND status='cancelled' AND safe_error='source_missing' AND attempt_token IS NULL),
      'Canonical variant deletion cascades only the live mapping link and cancels unsent work';
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  BEGIN
    UPDATE public.jumia_product_update_requests SET queue_expires_at=clock_timestamp()-interval '1 second'
      WHERE id=durable;
    SET LOCAL ROLE authenticated;
    SELECT * INTO STRICT result FROM public.create_jumia_product_update_request(
      f.merchant_id,f.integration_id,mapping,second_key,'price');
    ASSERT result.status='queued' AND NOT result.replayed AND result.request_id<>durable;
    SELECT * INTO STRICT result FROM public.create_jumia_product_update_request(
      f.merchant_id,f.integration_id,mapping,first_key,'price');
    ASSERT result.status='cancelled' AND result.replayed,
      'A new key can replace definitely-unsent expired work without reopening its original key';
    RESET ROLE;
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  BEGIN
    SELECT * INTO STRICT source_sample FROM public.jumia_product_update_requests WHERE id=durable;
    source_sample.source_product_id:=f.sibling_product_id;
    source_sample.source_variant_id:=NULL;
    source_sample.seller_sku:='R4-3';
    INSERT INTO public.product_variants(id,product_id,merchant_id,attributes,sku,stock_quantity,is_inventory_anchor)
      VALUES(anchor,f.sibling_product_id,f.merchant_id,'{}','R6-ANCHOR',5,true);
    UPDATE public.products SET inventory_anchor_variant_id=anchor WHERE id=f.sibling_product_id;
    BEGIN
      UPDATE public.products SET has_variants=true WHERE id=f.sibling_product_id;
      RAISE assert_failure USING MESSAGE='A sku matrix may not retain an inventory anchor';
    EXCEPTION WHEN check_violation THEN
      ASSERT SQLERRM='anchor_forbidden_for_variant_product';
    END;
    ASSERT (jumia_create_private.manual_price_projection(source_sample)->>'value')::numeric=5000,
      'A nonvariant product with a canonical inventory anchor uses product price as R1 does';
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  saved:=jumia_create_private.manual_price_preparation(durable);
  ASSERT saved->>'value'='12000.00' OR (saved->>'value')::numeric=12000,
    'Unsettled siblings do not block the exact successful item; legacy override is ignored';
  UPDATE public.product_variants SET price_override=13000 WHERE id=f.variant_id;
  t:=clock_timestamp();
  ASSERT jumia_create_private.commit_manual_price_attempt(saved,t,t+interval '225 milliseconds')->>'kind'='stale',
    'Stale canonical price never claims an attempt';
  saved:=jumia_create_private.manual_price_preparation(durable);
  ASSERT (saved->>'value')::numeric=13000,'Current variant override is canonical';
  UPDATE public.jumia_authorizations SET rotation_version=rotation_version+1 WHERE id=f.grant_id;
  ASSERT (SELECT invalidated FROM jumia_pf.connection_epoch WHERE epoch_id=f.epoch_id),
    'Routine rotation invalidates the original R3 anchor';
  t:=clock_timestamp();
  ASSERT jumia_create_private.commit_manual_price_attempt(saved,t,t+interval '225 milliseconds')->>'kind'='stale',
    'The pre-rotation proof cannot claim but its immutable R4 listing survives';
  saved:=jumia_create_private.manual_price_preparation(durable);
  ASSERT saved->>'grantRevision'='9007199254740994' AND saved->>'authorizationId'=f.grant_id::text
    AND saved->>'productId'=remote_product::text,'Reload pins fresh authorization separately from original listing';
  -- Let the short quota window expire after R3 preparation and the R4
  -- fixture receipt. The test still asserts that only one real slot is used.
  PERFORM pg_sleep(1.3);
  SELECT count(*) INTO baseline FROM jumia_quota_private.slots;
  t:=clock_timestamp();
  ASSERT jumia_create_private.commit_manual_price_attempt(saved,t-interval '16 seconds',t+interval '225 milliseconds')->>'kind'='held',
    'Expired preparation cannot spend quota';
  ASSERT jumia_create_private.commit_manual_price_attempt(saved,t,t+interval '5 seconds')->>'kind'='held',
    'A POST may not bank a quota slot beyond the 250ms shared handoff';
  ASSERT (SELECT count(*) FROM jumia_quota_private.slots)=baseline;
  t:=clock_timestamp();
  admitted:=jumia_create_private.commit_manual_price_attempt(saved,t,t+interval '225 milliseconds');
  ASSERT admitted->>'kind'='provisional' AND admitted->>'attemptId' IS NOT NULL AND admitted->'frame'=saved,
    'Real private claim accepted one exact canonical attempt';
  update_attempt:=(admitted->>'attemptId')::uuid;
  ASSERT (SELECT count(*) FROM jumia_quota_private.slots)=baseline+1,'One shared quota slot';
  ASSERT jumia_create_private.commit_manual_price_attempt(saved,t,t+interval '225 milliseconds')->>'kind'='held',
    'Second claim cannot reuse the original receipt';
  ASSERT NOT jumia_create_private.record_manual_price_receipt(durable,update_attempt,update_feed),
    'A provisional claim is not eligible to record a provider response';
  UPDATE public.marketplace_integrations SET is_active=false WHERE id=f.integration_id;
  DELETE FROM public.jumia_product_mappings WHERE id=mapping;
  ASSERT EXISTS (SELECT FROM public.jumia_product_update_requests WHERE id=durable AND mapping_id IS NULL
    AND original_mapping_id=mapping AND attempt_token=(admitted->>'attemptId')::uuid AND status='submission_unknown'
    AND canonical_value=13000 AND claimed_grant_revision=9007199254740994
    AND claimed_authorization_id=f.grant_id),'Disconnect and mapping deletion cannot release uncertain submission';
  SET LOCAL ROLE authenticated;
  SELECT * INTO STRICT result FROM public.create_jumia_product_update_request(
    f.merchant_id,f.integration_id,mapping,first_key,'price');
  ASSERT result.request_id=durable AND result.replayed AND result.status='submission_unknown';
  RESET ROLE;

  t:=clock_timestamp();
  feed_evidence:=jsonb_build_object('feedSid',update_feed,'feedType','PRICE_UPDATE','status','COMPLETED',
    'total',1,'completed',1,'failed',0,'feedItems',jsonb_build_array(jsonb_build_object(
      'status','COMPLETED','sellerSKU','R4-1','productSid',remote_product)));
  catalog_evidence:=jsonb_build_object('isLastPage',true,'nextToken',NULL,'products',jsonb_build_array(jsonb_build_object(
    'id',remote_product,'shop',jsonb_build_object('id',f.shop_id),'parentSku',saved->>'parentSku',
    'variations',jsonb_build_array(jsonb_build_object('id',remote_variant,'sellerSku','R4-1',
      'variation',saved->>'variation','businessClients',jsonb_build_array(jsonb_build_object(
        'code','NG-RETAIL','countryCode','NG','status','ACTIVE','qc',jsonb_build_object('status','APPROVED'),
        'price',jsonb_build_object('localCurrency','NGN','localValue',13000))))))));
  ASSERT NOT jumia_create_private.complete_manual_price_success(durable,update_attempt,update_feed,
    feed_evidence,catalog_evidence,t,t),'Catalog cannot release an unreceipted unknown attempt';
  -- Model prior committed attempt provenance in this rollback-only test. The
  -- actual pre-commit denial was exercised above with the real worker claim.
  UPDATE public.jumia_product_update_requests SET attempt_xid=(SELECT id FROM pg_temp.r6_prior_xid)
    WHERE id=durable;
  ASSERT jumia_create_private.record_manual_price_receipt(durable,update_attempt,update_feed);
  ASSERT jumia_create_private.record_manual_price_receipt(durable,update_attempt,update_feed),
    'Retrying receipt persistence alone does not start a feed';
  ASSERT NOT jumia_create_private.record_manual_price_receipt(durable,update_attempt,gen_random_uuid()),
    'A different receipt cannot overwrite the protected receipt';
  ASSERT NOT jumia_create_private.complete_manual_price_success(durable,update_attempt,update_feed,
    feed_evidence||'{"failed":1}',catalog_evidence,t,t),'Contradictory feed totals hold';
  ASSERT NOT jumia_create_private.complete_manual_price_success(durable,update_attempt,update_feed,
    feed_evidence,jsonb_set(catalog_evidence,'{products,0,variations,0,businessClients,0,price,localValue}','7500'),t,t),
    'Wrong value holds';
  ASSERT jumia_create_private.complete_manual_price_success(durable,update_attempt,update_feed,
    feed_evidence,catalog_evidence,t,t),'Exact terminal feed and exact readback settle even after mapping deletion';
  ASSERT EXISTS (SELECT FROM public.jumia_product_update_requests WHERE id=durable AND status='confirmed'
    AND canonical_value=13000 AND feed_id=update_feed),'Only the exact protected attempt was confirmed';
END $manual$;
ROLLBACK;
DROP TABLE r6_prior_xid;
