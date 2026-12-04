BEGIN;
SET LOCAL timezone='Pacific/Kiritimati';
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL synchronous_commit=on;
\ir jumia_native_oauth_order_effect_fixture.inc.sql

\if :{?oauth_effect_session_setup}
SELECT pg_temp.native_oauth_effect_seed();
COMMIT;
\else
CREATE FUNCTION pg_temp.import_native_effect(p jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
BEGIN
  RETURN jumia_order_private.import_native_oauth_order_member_with_cache((p->>'leaseId')::uuid,p->>'orderId',
    p->>'listingFingerprint',p->'projection',p->'items',p->'cacheFrame',p->'effectScope');
END $$;

CREATE TEMP SEQUENCE native_effect_cache_entries;
CREATE FUNCTION pg_temp.corrupt_native_effect_cache() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('app.jumia_test_corrupt_cache',true)='on' THEN
    PERFORM nextval('pg_temp.native_effect_cache_entries');
    NEW.status:='substituted-after-canonical-write';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER native_effect_cache_substitution BEFORE INSERT ON public.jumia_orders FOR EACH ROW
  EXECUTE FUNCTION pg_temp.corrupt_native_effect_cache();

CREATE TEMP SEQUENCE native_effect_tax_recomputes;
CREATE FUNCTION pg_temp.observe_native_effect_tax_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM nextval('pg_temp.native_effect_tax_recomputes');
  RETURN NEW;
END $$;
-- Observe, but do not alter, the real item VAT trigger's recomputation.
CREATE TRIGGER native_effect_observe_tax_update AFTER UPDATE OF tax_amount ON public.orders FOR EACH ROW
  WHEN (OLD.external_id='oauth-effect-ng' AND OLD.tax_amount=0.23 AND NEW.tax_amount=0)
  EXECUTE FUNCTION pg_temp.observe_native_effect_tax_update();

DO $effect$
DECLARE seed jsonb:=pg_temp.native_oauth_effect_seed(); ng jsonb:=seed->0; ke jsonb:=seed->1;
  w uuid:=(ng->>'leaseId')::uuid; k_canonical uuid; n_canonical uuid; bad jsonb; result jsonb; r text;
  legacy_merchant uuid; xy record; stamps jsonb; other jsonb; expired jsonb;
BEGIN
  IF to_regprocedure('jumia_order_private.import_native_oauth_order_member_with_cache(uuid,text,text,jsonb,jsonb,jsonb,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'a real attested OAuth member lacks the fixed atomic order/items/cache effect';
  END IF;
  other:=pg_temp.native_oauth_effect_seed(10000,1)->0;
  expired:=pg_temp.native_oauth_effect_seed(160,1)->0;
  ASSERT (jumia_order_private.lock_native_oauth_order_lease((expired->>'leaseId')::uuid)).id IS NOT NULL;
  PERFORM pg_sleep_for(interval '165 milliseconds');
  ASSERT (SELECT expires_at<=clock_timestamp() FROM jumia_order_private.lease WHERE id=(expired->>'leaseId')::uuid);
  FOREACH bad IN ARRAY ARRAY[
    jsonb_set(ng,'{leaseId}',other->'leaseId'),
    expired,
    jsonb_set(ng,'{orderId}','"not-in-manifest"'),
    jsonb_set(ng,'{listingFingerprint}',to_jsonb('v1:sha256:'||repeat('a',64))),
    jsonb_set(ng,'{projection,updated_at}','"2004-01-01T12:36:00.000001+00:00"'),
    jsonb_set(ng,'{projection,total}','"1"'),
    jsonb_set(ng,'{projection,payment_status}','"unexpected"'),
    jsonb_set(ng,'{projection,created_at}','"infinity"'),
    jsonb_set(ng,'{effectScope,countryCode}','"KE"'),
    jsonb_set(ng,'{effectScope,shopId}',to_jsonb(gen_random_uuid())),
    jsonb_set(ng,'{effectScope,itemAuthorities,0,countryCode}','"KE"'),
    jsonb_set(ng,'{effectScope,itemAuthorities,0,shopId}',to_jsonb(gen_random_uuid())),
    jsonb_set(ng,'{effectScope,itemAuthorities,0,orderItemId}','"other-line"'),
    jsonb_set(ng,'{cacheFrame,items,0,id}','"other-line"'),
    jsonb_set(ke,'{effectScope,itemAuthorities}',jsonb_build_array(ke#>'{effectScope,itemAuthorities,1}',ke#>'{effectScope,itemAuthorities,0}')),
    ng #- '{effectScope,itemAuthorities}'
  ] LOOP
    ASSERT pg_temp.import_native_effect(bad) IS NULL,'unbound input returned an effect';
  END LOOP;
  PERFORM set_config('synchronous_commit','off',true);
  ASSERT pg_temp.import_native_effect(ng) IS NULL,'async acknowledgement admitted an effect';
  PERFORM set_config('synchronous_commit','on',true);
  bad:=jsonb_set(ng,'{projection}',(ng->'projection')||'{"tax_amount":0.23,"subtotal":0.77}'::jsonb);
  result:=pg_temp.import_native_effect(bad);
  ASSERT (SELECT is_called FROM pg_temp.native_effect_tax_recomputes),'fixture did not reach actual VAT recomputation';
  ASSERT result IS NULL,'rewritten provider tax still minted a native OAuth effect';
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.work_import WHERE window_id=w)
    AND NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_order_effect WHERE window_id=w)
    AND NOT EXISTS(SELECT FROM public.orders WHERE external_id=ng->>'orderId')
    AND NOT EXISTS(SELECT FROM public.order_items WHERE fulfillment_data->>'jumia_order_item_id'='NG-item-1')
    AND NOT EXISTS(SELECT FROM public.jumia_orders WHERE jumia_order_id=ng->>'orderId'),
    'tax discrepancy leaked an order, line, cache row or receipt before the matching control';
  PERFORM set_config('app.jumia_test_corrupt_cache','on',true);
  ASSERT pg_temp.import_native_effect(ng) IS NULL,'substituted stored cache still minted a receipt';
  ASSERT (SELECT is_called FROM pg_temp.native_effect_cache_entries),'fixture did not reach actual cache write';
  PERFORM set_config('app.jumia_test_corrupt_cache','off',true);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.work_import WHERE window_id=w)
    AND NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_order_effect WHERE window_id=w)
    AND NOT EXISTS(SELECT FROM public.orders WHERE external_id IN (ng->>'orderId',ke->>'orderId'))
    AND NOT EXISTS(SELECT FROM public.jumia_orders WHERE jumia_order_id IN (ng->>'orderId',ke->>'orderId'))
    AND NOT EXISTS(SELECT FROM public.order_items
      WHERE fulfillment_data->>'jumia_order_item_id' IN ('NG-item-1','KE-item-1','KE-item-2'));

  -- Real global cache uniqueness; a cache row with a legacy lane remains untouched.
  SELECT merchant_id INTO STRICT legacy_merchant FROM jumia_order_private.lease WHERE id=(other->>'leaseId')::uuid;
  INSERT INTO public.jumia_orders(merchant_id,jumia_order_id,jumia_shop_id,marketplace_key,status,items,currency)
    VALUES(legacy_merchant,ng->>'orderId','legacy-shop','legacy-market','legacy-pending','[]','NGN')
    RETURNING id,ctid INTO xy;
  ASSERT pg_temp.import_native_effect(ng) IS NULL,'legacy global ID collision admitted a second origin';
  ASSERT (SELECT ctid=xy.ctid AND status='legacy-pending' AND marketplace_key='legacy-market'
    FROM public.jumia_orders WHERE id=xy.id);
  ASSERT NOT EXISTS(SELECT FROM public.orders WHERE external_id=ng->>'orderId');
  DELETE FROM public.jumia_orders WHERE id=xy.id;

  FOREACH bad IN ARRAY ARRAY[ng,ke] LOOP
    result:=pg_temp.import_native_effect(bad);
    ASSERT result=jsonb_build_object('canonicalId',result->'canonicalId','jumiaOrderId',bad->'orderId')
      AND jsonb_typeof(result->'canonicalId')='string','genuine country did not write all three effects';
    n_canonical:=(result->>'canonicalId')::uuid;
    IF bad=ke THEN k_canonical:=n_canonical; END IF;
    ASSERT jumia_order_private.lock_native_oauth_order_effect(w,bad->>'orderId',n_canonical);
    SELECT jsonb_build_array(o.ctid,j.ctid,e.ctid) INTO STRICT stamps
      FROM public.orders o JOIN public.jumia_orders j ON j.baci_order_id=o.id
      JOIN jumia_order_private.native_oauth_order_effect e ON e.canonical_id=o.id
      WHERE o.id=n_canonical AND e.lease_id=w AND e.country_code=bad#>>'{effectScope,countryCode}'
        AND e.shop_id::text=bad#>>'{effectScope,shopId}' AND j.marketplace_key='oauth'
        AND o.import_metadata->>'workOAuthFamilyId'=e.family_id::text
        AND o.import_metadata->>'workCountryCode'=e.country_code AND o.tax_amount=0 AND NOT j.notification_sent;
    ASSERT pg_temp.import_native_effect(bad)=result;
    ASSERT (SELECT jsonb_build_array(o.ctid,j.ctid,e.ctid)=stamps
      FROM public.orders o JOIN public.jumia_orders j ON j.baci_order_id=o.id
      JOIN jumia_order_private.native_oauth_order_effect e ON e.canonical_id=o.id WHERE o.id=n_canonical);
    ASSERT pg_temp.import_native_effect(jsonb_set(bad,'{projection,notes}','"changed"')) IS NULL;
    ASSERT NOT jumia_order_private.lock_native_oauth_order_effect(gen_random_uuid(),bad->>'orderId',n_canonical);
    ASSERT NOT jumia_order_private.lock_native_oauth_order_effect(w,bad->>'orderId',gen_random_uuid());
  END LOOP;
  ASSERT (SELECT COUNT(*)=2 FROM jumia_order_private.work_import WHERE window_id=w) AND
    (SELECT COUNT(*)=3 FROM public.order_items WHERE order_id IN
      (SELECT canonical_id FROM jumia_order_private.native_oauth_order_effect WHERE window_id=w)
        AND price=1.01 AND line_extension_amount=1.01);
  ASSERT NOT jumia_order_private.lock_native_oauth_order_effect(w,ng->>'orderId',k_canonical);
  BEGIN
    UPDATE jumia_order_private.native_oauth_order_effect SET lease_id=lease_id WHERE canonical_id=k_canonical;
    RAISE EXCEPTION 'immutable receipt allowed a physical update';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  ASSERT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='jumia_order_private.native_oauth_order_effect'::regclass
    AND tgname='jumia_no_truncate_native_oauth_order_effect' AND tgfoid='jumia_order_private.guard_native_coverage()'::regprocedure
    AND tgenabled='O' AND NOT tgisinternal AND tgtype=34), 'missing enabled BEFORE TRUNCATE statement guard';
  BEGIN
    TRUNCATE jumia_order_private.native_oauth_order_effect;
    RAISE EXCEPTION 'immutable receipts allowed truncate';
  EXCEPTION WHEN check_violation THEN NULL;
    WHEN feature_not_supported THEN
      -- The full schema's two carry receipts restrict truncate before the guard fires.
      ASSERT (SELECT count(*)=2 AND bool_and((
        (c.conrelid,c.conname) IN (
          (to_regclass('jumia_order_private.native_oauth_order_carry'),'native_oauth_order_carry_origin_window_id_order_id_fkey'),
          (to_regclass('jumia_order_private.native_oauth_order_expo_carry'),'native_oauth_order_expo_carry_origin_window_id_order_id_fkey'))
        AND c.convalidated AND c.confdeltype='a' AND c.confupdtype='a'
        AND ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(attnum,n)
          JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.attnum ORDER BY k.n)=ARRAY['origin_window_id','order_id']
        AND ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k(attnum,n)
          JOIN pg_attribute a ON a.attrelid=c.confrelid AND a.attnum=k.attnum ORDER BY k.n)=ARRAY['window_id','order_id']
      ) IS TRUE) FROM pg_constraint c
        WHERE c.contype='f' AND c.confrelid='jumia_order_private.native_oauth_order_effect'::regclass), 'unexpected TRUNCATE blocker';
  END;
  ASSERT jumia_order_private.import_work_member_with_cache(w,ke->>'orderId',ke->>'listingFingerprint',
    ke->'projection',ke->'items',ke->'cacheFrame') IS NULL;

  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler'] LOOP
    ASSERT NOT has_function_privilege(r,'jumia_order_private.import_native_oauth_order_member_with_cache(uuid,text,text,jsonb,jsonb,jsonb,jsonb)','EXECUTE');
    ASSERT NOT has_function_privilege(r,'jumia_order_private.lock_native_oauth_order_effect(uuid,text,uuid)','EXECUTE');
    ASSERT NOT has_function_privilege(r,'jumia_order_private.native_oauth_effect_items(uuid,boolean)','EXECUTE');
    ASSERT NOT has_table_privilege(r,'jumia_order_private.native_oauth_order_effect','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
  END LOOP;
END $effect$;
ROLLBACK;
\endif
