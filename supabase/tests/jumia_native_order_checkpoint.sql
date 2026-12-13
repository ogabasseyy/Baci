-- Owner-side synthetic selected-shop receipts only; all setup rolls back.
BEGIN;
SET LOCAL timezone='UTC';
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL request.method='POST';
CREATE FUNCTION pg_temp.native_observation(p_scope jsonb,p_ttl integer DEFAULT 8000) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE permit jsonb:=jumia_operational_private.open_observation(p_scope); n bigint; id uuid;
BEGIN
  ASSERT permit IS NOT NULL,'fixture could not open exact scope observation';
  n:=jumia_operational_private.now_ms();
  id:=(permit->>'leaseId')::uuid;
  ASSERT jumia_operational_private.record_observation(jsonb_build_object(
    'leaseId',id,'scope',p_scope,'shopId',p_scope->'shopId','orderCountries',jsonb_build_array(coalesce(p_scope->>'countryCode','NG')),
    'stockMarketplace',NULL,'observedAt',n,'expiresAt',least((permit->>'expiresAt')::bigint,n+p_ttl))),
    'fixture could not record exact scope observation';
  RETURN id;
END $$;

DO $test$
<<fixture>>
DECLARE
  u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); s uuid:=gen_random_uuid();
  i uuid:=gen_random_uuid(); ke uuid:=gen_random_uuid(); keshop uuid:=gen_random_uuid();
  oa uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); e uuid:=gen_random_uuid(); oauth_shop uuid:=gen_random_uuid();
  binding bytea:=sha256('synthetic OAuth binding'::bytea); envelope bytea:=sha256('synthetic OAuth envelope'::bytea);
  scope jsonb; other jsonb; oauth_scope jsonb; evidence uuid; new_evidence uuid; wrong uuid; expired uuid; nonce uuid;
  l uuid; retry uuid; second uuid; canon uuid; attempt uuid; ord text:='native-'||i;
  role_name text; obj oid;
  upper_at timestamptz:=date_trunc('second',clock_timestamp())-interval '30 minutes';
  floor_at timestamptz:=upper_at-interval '1 hour';
  second_upper timestamptz:=upper_at+interval '15 minutes';
  legacy_at timestamptz:=upper_at+interval '20 days';
  sampled timestamptz;
  legacy jsonb; legacy_stamp text; closed_stamp text;
  req jsonb; one_member jsonb; result jsonb; claims jsonb; issued numeric; projection jsonb; lines jsonb; frame jsonb;
  listing text:='v1:sha256:'||repeat('c',64);
  created text:=to_char(upper_at-interval '10 minutes','YYYY-MM-DD"T"HH24:MI:SS"Z"');
  seen text:=to_char(second_upper-interval '1 minute','YYYY-MM-DD"T"HH24:MI:SS"Z"');
BEGIN
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',u||'@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,u||'@example.test','Native coverage fixture',u::text,'pro','[]');
  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
    VALUES(a,m,repeat('e',64),repeat('s',64),clock_timestamp()+interval '1 hour',3);
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,
      connection_method,jumia_authorization_id,last_sync_at,sync_error,sync_config)
    VALUES(i,m,'jumia',s::text,'market-ng','NG',true,'self_authorization',a,NULL,'keep this legacy error',
        '{"orders":true,"jumia_full_failure":{"synthetic":true},"extra":[1,2]}'),
      (ke,m,'jumia',keshop::text,'market-ke','KE',true,'self_authorization',a,legacy_at,NULL,'{"orders":true}'),
      (oa,m,'jumia',oauth_shop::text,'oauth','NG',true,'oauth',NULL,NULL,NULL,'{"orders":true}');
  scope:=jsonb_build_object('merchantId',m,'integrationId',i,'shopId',s,'environment','staging',
    'connectionType','self_authorization','authorizationId',a,'grantRevision','3','countryCode','NG','marketplaceKey','market-ng');
  other:=scope||jsonb_build_object('integrationId',ke,'shopId',keshop,'countryCode','KE','marketplaceKey','market-ke');
  evidence:=pg_temp.native_observation(scope);
  IF to_regprocedure('jumia_order_private.enroll_native_order_checkpoint(jsonb,uuid,timestamptz)') IS NULL THEN
    RAISE EXCEPTION 'native bootstrap cannot persist an explicit coverage floor while the legacy cursor is NULL';
  END IF;
  wrong:=pg_temp.native_observation(scope||'{"environment":"production"}');
  nonce:=(jumia_operational_private.open_observation(scope)->>'leaseId')::uuid;
  ASSERT NOT jumia_order_private.enroll_native_order_checkpoint(scope,wrong,floor_at),'other host conferred enrollment';
  ASSERT NOT jumia_order_private.enroll_native_order_checkpoint(scope,nonce,floor_at),'unsealed nonce conferred enrollment';
  ASSERT NOT jumia_order_private.enroll_native_order_checkpoint(other,pg_temp.native_observation(other),floor_at),
    'unsupported country conferred enrollment';
  sampled:=clock_timestamp();
  INSERT INTO jumia_oauth_private.verified_exchange(
    id,family_id,merchant_id,environment,client_binding,shop_count,sealed_sha256,verified_at,expires_at,token_expires_at
  ) VALUES(e,f,m,'staging',binding,1,sha256(envelope),sampled,sampled+interval '20 seconds',sampled+interval '1 hour');
  INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id) VALUES(e,oa,oauth_shop);
  ASSERT jumia_oauth_private.enroll_family(e,m,'staging',binding,envelope)=f;
  oauth_scope:=jsonb_build_object('merchantId',m,'integrationId',oa,'shopId',oauth_shop,'familyId',f,
    'environment','staging','connectionType','oauth','grantRevision','1');
  ASSERT NOT jumia_order_private.enroll_native_order_checkpoint(oauth_scope,pg_temp.native_observation(oauth_scope),floor_at),
    'valid observed OAuth family acquired SA-native authority';
  ASSERT NOT jumia_order_private.enroll_native_order_checkpoint(scope,evidence,floor_at+interval '1 ms');
  ASSERT jumia_order_private.enroll_native_order_checkpoint(scope,evidence,floor_at),
    'exact observed explicit bootstrap refused because legacy cursor is null';
  ASSERT (SELECT first_floor=floor_at AND completed_cursor IS NULL AND completed_lease_id IS NULL
    FROM jumia_order_private.native_checkpoint WHERE integration_id=i);
  ASSERT NOT jumia_order_private.enroll_native_order_checkpoint(scope,pg_temp.native_observation(scope),floor_at-interval '1 day'),
    'an enrolled floor could be rewritten';
  BEGIN
    UPDATE jumia_order_private.native_checkpoint SET first_floor=floor_at-interval '1 day' WHERE integration_id=i;
    RAISE EXCEPTION 'owner accidentally changed an immutable enrolled floor';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  ASSERT NOT jumia_order_private.enroll_native_order_checkpoint(scope||'{"environment":"production"}',wrong,floor_at),
    'enrolled environment could be rewritten';
  ASSERT jumia_order_private.open_native_order_window(i,evidence,upper_at) IS NULL,'enrollment proof replay issued a lease';
  ASSERT jumia_order_private.open_native_order_window(i,wrong,upper_at) IS NULL,'wrong-host proof issued a lease';
  ASSERT jumia_order_private.open_native_order_window(i,nonce,upper_at) IS NULL,'unsealed observation issued a lease';
  ASSERT jumia_order_private.open_native_order_window(i,gen_random_uuid(),upper_at) IS NULL,'missing observation issued a lease';
  expired:=pg_temp.native_observation(scope,500);
  PERFORM pg_sleep_until((SELECT to_timestamp((o.evidence->>'expiresAt')::double precision/1000)
    FROM jumia_operational_private.observation o WHERE id=expired));
  ASSERT jumia_order_private.open_native_order_window(i,expired,upper_at) IS NULL,'expired observation issued a lease';

  SELECT to_jsonb(x),concat(x.xmin,x.ctid) INTO legacy,legacy_stamp FROM public.marketplace_integrations x WHERE id=i;
  evidence:=pg_temp.native_observation(scope);
  ASSERT jumia_order_private.open_native_order_window(i,evidence,floor_at) IS NULL;
  ASSERT jumia_order_private.open_native_order_window(i,evidence,floor_at+interval '1 day 1 second') IS NULL;
  l:=jumia_order_private.open_native_order_window(i,evidence,upper_at);
  ASSERT l IS NOT NULL;
  ASSERT (SELECT p.prior_cursor=floor_at AND w.lower_cursor=floor_at AND p.upper_cursor=upper_at
    AND p.expires_at='epoch'::timestamptz+(o.evidence->>'expiresAt')::bigint*interval '1 ms'
    FROM jumia_order_private.lease p JOIN jumia_order_private.work_window w ON w.id=p.work_window_id
    JOIN jumia_operational_private.observation o ON o.id=fixture.evidence WHERE p.id=l),
    'first bounds adopted legacy or allowed work before the explicit floor';
  req:=jsonb_build_object('leaseId',l,'credentialVersion','3','priorCursor',floor_at,
    'updatedAfter',to_char(floor_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'updatedBefore',to_char(upper_at,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'scope',scope-ARRAY['connectionType','grantRevision'],'members','[]'::jsonb);
  ASSERT NOT jumia_order_private.finish_work_window(l,upper_at),'unattested empty window closed';
  ASSERT jumia_order_private.attest_work_window(req)->>'status'='ready';
  ASSERT (SELECT completed_cursor IS NULL FROM jumia_order_private.native_checkpoint WHERE integration_id=i);

  new_evidence:=pg_temp.native_observation(scope);
  ASSERT jumia_order_private.renew_native_order_window(l,l,new_evidence) IS NULL,'unexpired generation renewed';
  -- Marking a generation failed is the existing private abandoned state.
  UPDATE jumia_order_private.lease SET state='failed' WHERE id=l;
  ASSERT jumia_order_private.renew_work_window(l,l,clock_timestamp()+interval '5 seconds') IS NULL,
    'legacy renewal issued authority without an observation';
  ASSERT jumia_order_private.renew_native_order_window(l,l,evidence) IS NULL,'consumed proof replay renewed';
  ASSERT jumia_order_private.renew_native_order_window(l,l,expired) IS NULL,'expired proof renewed';
  ASSERT jumia_order_private.renew_native_order_window(l,l,wrong) IS NULL,'wrong-host proof renewed';
  retry:=jumia_order_private.renew_native_order_window(l,l,new_evidence);
  ASSERT retry IS NOT NULL AND retry<>l;
  ASSERT (SELECT w.active_lease_id=retry AND w.lower_cursor=floor_at AND p.prior_cursor=floor_at AND p.upper_cursor=upper_at
    AND p.expires_at='epoch'::timestamptz+(o.evidence->>'expiresAt')::bigint*interval '1 ms'
    FROM jumia_order_private.lease p JOIN jumia_order_private.work_window w ON w.id=p.work_window_id
    JOIN jumia_operational_private.observation o ON o.id=new_evidence WHERE p.id=retry),
    'renewal rebuilt native bounds or outlived its specific evidence';
  ASSERT jumia_order_private.renew_native_order_window(l,l,pg_temp.native_observation(scope)) IS NULL;
  ASSERT NOT jumia_order_private.finish_work_window(l,upper_at),'superseded generation finished';
  ASSERT NOT jumia_order_private.finish_work_window(retry,upper_at),'renewal inherited manifest authority';
  ASSERT jumia_order_private.attest_work_window(req||jsonb_build_object('leaseId',retry))->>'status'='ready';
  ASSERT NOT jumia_order_private.finish_work_window(retry,upper_at+interval '1 second'),'wrong upper advanced checkpoint';
  ASSERT jumia_order_private.finish_work_window(retry,upper_at),'exact explicitly empty terminal window did not finish';
  ASSERT (SELECT completed_cursor=upper_at AND completed_lease_id=retry FROM jumia_order_private.native_checkpoint WHERE integration_id=i);
  SELECT concat(c.xmin,c.ctid,w.xmin,w.ctid,p.xmin,p.ctid) INTO closed_stamp
    FROM jumia_order_private.native_checkpoint c JOIN jumia_order_private.lease p ON p.id=c.completed_lease_id
    JOIN jumia_order_private.work_window w ON w.id=p.work_window_id WHERE c.integration_id=i;
  ASSERT jumia_order_private.finish_work_window(retry,upper_at),'exact native finish acknowledgement could not be recovered';
  ASSERT (SELECT concat(c.xmin,c.ctid,w.xmin,w.ctid,p.xmin,p.ctid)=closed_stamp
    FROM jumia_order_private.native_checkpoint c JOIN jumia_order_private.lease p ON p.id=c.completed_lease_id
    JOIN jumia_order_private.work_window w ON w.id=p.work_window_id WHERE c.integration_id=i),'finish replay rewrote rows';
  ASSERT (SELECT to_jsonb(x)=legacy AND concat(x.xmin,x.ctid)=legacy_stamp FROM public.marketplace_integrations x WHERE id=i),
    'first finish changed physical legacy cursor/error/config row';

  -- A real legacy write destroys an older physical observation, not progress.
  evidence:=pg_temp.native_observation(scope);
  UPDATE public.marketplace_integrations SET last_sync_at=legacy_at WHERE id=i;
  SELECT to_jsonb(x),concat(x.xmin,x.ctid) INTO legacy,legacy_stamp FROM public.marketplace_integrations x WHERE id=i;
  ASSERT jumia_order_private.open_native_order_window(i,evidence,second_upper) IS NULL,'stale observed integration tuple accepted';
  ASSERT jumia_order_private.open_work_window(i,'staging',legacy_at+interval '1 hour',clock_timestamp()+interval '5 seconds') IS NULL;
  -- An actually admissible legacy call must still be held for enrolled scope.
  BEGIN
    UPDATE public.marketplace_integrations SET last_sync_at=upper_at WHERE id=i;
    ASSERT jumia_order_private.open_work_window(i,'staging',second_upper,clock_timestamp()+interval '5 seconds') IS NULL,
      'legacy issuer bypassed observed issuance';
    RAISE SQLSTATE 'P9811';
  EXCEPTION WHEN SQLSTATE 'P9811' THEN NULL;
  END;
  evidence:=pg_temp.native_observation(scope);
  second:=jumia_order_private.open_native_order_window(i,evidence,second_upper);
  ASSERT second IS NOT NULL;
  ASSERT (SELECT l2.prior_cursor=upper_at AND l2.upper_cursor=second_upper AND w.lower_cursor=upper_at-interval '10 minutes'
    FROM jumia_order_private.lease l2 JOIN jumia_order_private.work_window w ON w.id=l2.work_window_id WHERE l2.id=second),
    'next bounds adopted the advanced legacy cursor instead of completed native overlap';
  one_member:=jsonb_build_array(jsonb_build_object('orderId',ord,'updatedAt',seen,'listingFingerprint',listing,'totalItems',1));
  req:=req||jsonb_build_object('leaseId',second,'priorCursor',upper_at,'members',one_member,
    'updatedAfter',to_char(upper_at-interval '10 minutes','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'updatedBefore',to_char(second_upper,'YYYY-MM-DD"T"HH24:MI:SS"Z"'));
  ASSERT jumia_order_private.attest_work_window(req)#>>'{members,0,status}'='pending';
  ASSERT NOT jumia_order_private.finish_work_window(second,second_upper),'missing member advanced native checkpoint';

  projection:=jsonb_build_object('order_number','JUMIA-'||i,'customer_name','Fixture Buyer','customer_email',i||'@example.test',
    'customer_phone','','shipping_status','pending','payment_status','unpaid','total',1.00,'subtotal',1.00,'shipping_fee',0,
    'tax_amount',0,'discount_amount',0,'currency','NGN','original_currency','NGN','original_total',1.00,
    'notes','Synthetic import','shipping_address','{"address":"Road","address_line1":"Road","city":"Lagos","state":"Lagos","postal_code":"","country":"Nigeria"}'::jsonb,
    'created_at',created,'updated_at',seen,'jumia_order_number','provider-number','jumia_status','pending','expected_item_count',1);
  lines:='[{"name":"Item","price":1,"quantity":1,"line_id":1,"line_extension_amount":1,"product_id":null,"image_url":null,
    "item_description":"Item","sellers_item_id":"SKU","fulfillment_data":{"source_platform":"jumia","jumia_order_item_id":"line-1","seller_sku":"SKU","status":"pending"}}]'::jsonb;
  frame:=jsonb_build_object('jumia_order_number','provider-number','status','pending','customer_name','Fixture Buyer','customer_phone','',
    'shipping_address','{"firstName":"Fixture","lastName":"Buyer","address":"Road","city":"Lagos","postalCode":"","ward":"","region":"Lagos","countryName":"Nigeria"}'::jsonb,
    'items','[{"id":"line-1","product":{"name":"Item","sellerSku":"SKU","imageUrl":null},"status":"pending","itemPrice":2,"paidPrice":1}]'::jsonb,
    'total_amount',1.005,'currency','NGN','created_at_jumia',created);
  BEGIN
    result:=jumia_order_private.import_work_member(second,ord,listing,projection,lines);
    ASSERT result->>'canonicalId' IS NOT NULL;
    ASSERT NOT jumia_order_private.finish_work_window(second,second_upper),'canonical member without cache advanced checkpoint';
    RAISE SQLSTATE 'P9811';
  EXCEPTION WHEN SQLSTATE 'P9811' THEN NULL;
  END;
  result:=jumia_order_private.import_work_member_with_cache(second,ord,listing,projection,lines,frame);
  canon:=(result->>'canonicalId')::uuid;
  ASSERT canon IS NOT NULL AND EXISTS(SELECT FROM public.jumia_orders WHERE baci_order_id=canon AND NOT notification_sent);
  ASSERT NOT jumia_order_private.finish_work_window(second,second_upper),'member/cache without delivery advanced checkpoint';
  ASSERT (SELECT completed_cursor=upper_at AND completed_lease_id=retry FROM jumia_order_private.native_checkpoint WHERE integration_id=i);
  issued:=floor(extract(epoch FROM clock_timestamp()));
  claims:=jsonb_build_object('role','jumia_order_scheduler','aud','jumia-order-storage','lease',second,'environment','staging',
    'order_id',ord,'canonical_id',canon,'iat',issued,'exp',issued+15);
  PERFORM set_config('request.jwt.claims',(claims||'{"operation":"notification_claim"}')::text,true);
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_order_scheduler;
  attempt:=(public.write_jumia_order_scheduler_notification(second,ord,canon,NULL)->>'attemptId')::uuid;
  SET LOCAL ROLE NONE;
  SET LOCAL SESSION AUTHORIZATION DEFAULT;
  ASSERT attempt IS NOT NULL;
  ASSERT NOT jumia_order_private.finish_work_window(second,second_upper),'pending attempt advanced checkpoint';
  PERFORM set_config('request.jwt.claims',(claims||'{"operation":"notification_confirm"}')::text,true);
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_order_scheduler;
  ASSERT public.write_jumia_order_scheduler_notification(second,ord,canon,attempt)='{"status":"delivered"}'::jsonb;
  SET LOCAL ROLE NONE;
  SET LOCAL SESSION AUTHORIZATION DEFAULT;
  ASSERT jumia_order_private.finish_work_window(second,second_upper),'complete exact member/cache/delivery did not advance';
  ASSERT (SELECT completed_cursor=second_upper AND completed_lease_id=second FROM jumia_order_private.native_checkpoint WHERE integration_id=i);
  ASSERT NOT jumia_order_private.finish_work_window(retry,upper_at),'older successful checkpoint replay acknowledged current progress';
  ASSERT (SELECT to_jsonb(x)=legacy AND concat(x.xmin,x.ctid)=legacy_stamp FROM public.marketplace_integrations x WHERE id=i),
    'native completion changed physical legacy cursor/error/config row';

  evidence:=pg_temp.native_observation(scope,500);
  l:=jumia_order_private.open_native_order_window(i,evidence,second_upper+interval '10 minutes');
  ASSERT l IS NOT NULL;
  req:=req||jsonb_build_object('leaseId',l,'priorCursor',second_upper,
    'updatedAfter',to_char(second_upper-interval '10 minutes','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'updatedBefore',to_char(second_upper+interval '10 minutes','YYYY-MM-DD"T"HH24:MI:SS"Z"'));
  SELECT jsonb_agg(jsonb_build_object('orderId',k::text,'updatedAt',seen,'listingFingerprint',listing,'totalItems',128))
    INTO one_member FROM generate_series(1,79) k;
  ASSERT jumia_order_private.attest_work_window(req||jsonb_build_object('members',one_member))
    = '{"status":"held","reason":"item_budget"}'::jsonb;
  ASSERT jumia_order_private.contract_work_window(l,second_upper+interval '5 minutes',clock_timestamp()+interval '5 seconds') IS NULL,
    'legacy contraction minted an unobserved native successor';
  ASSERT (SELECT active_lease_id=l AND superseded_by IS NULL AND overflow_reason='item_budget'
    FROM jumia_order_private.work_window WHERE id=l);
  PERFORM pg_sleep_until((SELECT p.expires_at FROM jumia_order_private.lease p WHERE id=l));
  ASSERT jumia_order_private.attest_work_window(req) IS NULL,'expired generation retained attestation authority';
  retry:=jumia_order_private.renew_native_order_window(l,l,pg_temp.native_observation(scope));
  ASSERT retry IS NOT NULL,'exact expired generation could not renew';
  req:=req||jsonb_build_object('leaseId',retry,'members','[]'::jsonb);
  ASSERT jumia_order_private.attest_work_window(req)->>'status'='ready';
  BEGIN
    UPDATE jumia_order_private.native_checkpoint SET completed_cursor=completed_cursor+interval '1 second' WHERE integration_id=i;
    ASSERT NOT jumia_order_private.finish_work_window(retry,second_upper+interval '10 minutes'),
      'divergent native checkpoint advanced without exact compare-and-swap';
    ASSERT NOT jumia_order_private.finish_work_window(second,second_upper),'divergent completed receipt was acknowledged';
    RAISE SQLSTATE 'P9811';
  EXCEPTION WHEN SQLSTATE 'P9811' THEN NULL;
  END;
  ASSERT (SELECT completed_cursor=second_upper FROM jumia_order_private.native_checkpoint WHERE integration_id=i),
    'renewal or attestation advanced the native checkpoint';
  BEGIN
    UPDATE jumia_order_private.lease SET state='failed' WHERE id=retry;
    UPDATE public.marketplace_integrations SET last_sync_at=NULL WHERE id=i;
    ASSERT jumia_order_private.renew_native_order_window(l,retry,pg_temp.native_observation(scope)) IS NULL,
      'physical same-scope integration write did not fence in-flight renewal';
    RAISE SQLSTATE 'P9811';
  EXCEPTION WHEN SQLSTATE 'P9811' THEN NULL;
  END;
  BEGIN
    UPDATE jumia_order_private.lease SET state='failed' WHERE id=retry;
    UPDATE public.jumia_authorizations SET rotation_version=4 WHERE id=a;
    new_evidence:=pg_temp.native_observation(scope||'{"grantRevision":"4"}');
    ASSERT jumia_order_private.renew_native_order_window(l,retry,new_evidence) IS NULL,'rotated grant revived native lease';
    ASSERT NOT jumia_order_private.enroll_native_order_checkpoint(scope||'{"grantRevision":"4"}',new_evidence,floor_at),
      'rotated grant silently replaced immutable enrollment';
    RAISE SQLSTATE 'P9811';
  EXCEPTION WHEN SQLSTATE 'P9811' THEN NULL;
  END;

  -- A different NG integration already has a far-future legacy cursor.
  -- Its own explicit first coverage still starts at the trusted floor.
  UPDATE public.marketplace_integrations SET country_code='NG',marketplace_key='other-ng-market' WHERE id=ke;
  other:=other||'{"countryCode":"NG","marketplaceKey":"other-ng-market"}';
  ASSERT jumia_order_private.enroll_native_order_checkpoint(other,pg_temp.native_observation(other),floor_at);
  l:=jumia_order_private.open_native_order_window(ke,pg_temp.native_observation(other),upper_at);
  ASSERT l IS NOT NULL AND (SELECT p.prior_cursor=floor_at AND w.lower_cursor=floor_at AND p.upper_cursor=upper_at
    FROM jumia_order_private.lease p JOIN jumia_order_private.work_window w ON w.id=p.work_window_id WHERE p.id=l),
    'advanced legacy cursor displaced the explicit first coverage floor';
  ASSERT (SELECT last_sync_at=legacy_at FROM public.marketplace_integrations WHERE id=ke);

  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler',
    'jumia_quota_reserver','jumia_credential_loader','jumia_preflight_worker','jumia_preflight_proof_writer','jumia_preflight_credential_reader'] LOOP
    ASSERT NOT has_schema_privilege(role_name,'jumia_order_private','USAGE');
    FOR obj IN SELECT p.oid FROM pg_proc p WHERE p.pronamespace='jumia_order_private'::regnamespace
      AND (p.proname LIKE '%native%' OR p.proname='lock_order_source_rows') LOOP
      ASSERT NOT has_function_privilege(role_name,obj,'EXECUTE');
    END LOOP;
    FOR obj IN SELECT c.oid FROM pg_class c WHERE c.relnamespace='jumia_order_private'::regnamespace
      AND c.relname LIKE 'native_%' AND c.relkind='r' LOOP
      ASSERT NOT has_table_privilege(role_name,obj,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER');
      ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid=obj);
    END LOOP;
  END LOOP;
END $test$;
ROLLBACK;
SELECT 'Native checkpoint: observed bootstrap and renewal, terminal empty and covered windows, no legacy row writes';
