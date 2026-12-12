-- Native SA windows with real storage operations and synthetic Expo evidence.
\if :{?sa_expo_commit}
SET fixture.sa_expo_commit='on';
\else
BEGIN;
SET LOCAL fixture.sa_expo_commit='off';
\endif
\if :{?sa_expo_carry_only}
SET fixture.sa_expo_carry_only='on';
\else
SET fixture.sa_expo_carry_only='off';
\endif
SET TIME ZONE 'UTC';
SET plpgsql.check_asserts=on;
SET synchronous_commit=on;
SET request.method='POST';
\ir jumia_order_expo_receipts_fixture.inc.sql

CREATE FUNCTION pg_temp.sa_expo_observe(s jsonb,p_ttl integer DEFAULT 9000) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE proof jsonb:=jumia_operational_private.open_observation(s);
  at_ms bigint:=jumia_operational_private.now_ms(); id uuid:=(proof->>'leaseId')::uuid;
BEGIN
  ASSERT id IS NOT NULL AND jumia_operational_private.record_observation(jsonb_build_object('leaseId',id,'scope',s,
    'shopId',s->'shopId','orderCountries','["NG"]'::jsonb,'stockMarketplace',NULL,
    'observedAt',at_ms,'expiresAt',least((proof->>'expiresAt')::bigint,at_ms+p_ttl)));
  RETURN id;
END $$;

CREATE FUNCTION pg_temp.sa_expo_attest(s jsonb,p_lease uuid,p_order text,p_seen text,p_listing text)
RETURNS jsonb LANGUAGE sql VOLATILE AS $$
  SELECT jumia_order_private.attest_work_window(jsonb_build_object('leaseId',l.id,'credentialVersion','1',
    'priorCursor',l.prior_cursor,'updatedAfter',to_char(w.lower_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'updatedBefore',to_char(l.upper_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'scope',s-ARRAY['connectionType','grantRevision'],'members',jsonb_build_array(jsonb_build_object('orderId',p_order,
      'updatedAt',p_seen,'listingFingerprint',p_listing,'totalItems',1))))
  FROM jumia_order_private.lease l JOIN jumia_order_private.work_window w ON w.id=l.work_window_id WHERE l.id=p_lease;
$$;

CREATE FUNCTION pg_temp.sa_expo_signed(p_lease uuid,p_order text,p_canonical uuid,p_attempt uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE issued numeric:=floor(extract(epoch FROM clock_timestamp())); result jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims',jsonb_build_object('role','jumia_order_scheduler','aud','jumia-order-storage',
    'lease',p_lease,'environment','staging','order_id',p_order,'canonical_id',p_canonical,'iat',issued,'exp',issued+12,
    'operation',CASE WHEN p_attempt IS NULL THEN 'notification_claim' ELSE 'notification_confirm' END)::text,true);
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_order_scheduler;
  result:=public.write_jumia_order_scheduler_notification(p_lease,p_order,p_canonical,p_attempt);
  SET LOCAL ROLE NONE;
  SET LOCAL SESSION AUTHORIZATION DEFAULT;
  RETURN result;
END $$;

DO $test$
DECLARE
  scenario text; u uuid; m uuid; i uuid; a uuid; shop uuid; token_id uuid; s jsonb;
  floor_at timestamptz:=date_trunc('second',clock_timestamp())-interval '1 hour';
  first_upper timestamptz:=floor_at+interval '25 minutes'; next_upper timestamptz:=first_upper+interval '1 minute';
  last_upper timestamptz:=first_upper+interval '2 minutes'; drift_upper timestamptz:=first_upper+interval '3 minutes';
  seen text; created text; ord text; listing text;
  first_lease uuid; next_lease uuid; renewed uuid; last_lease uuid; canonical uuid; child uuid; cache uuid;
  permit jsonb; attempt uuid; projection jsonb; items jsonb; frame jsonb; obs jsonb; expo_frame jsonb;
  ref jsonb; history jsonb; prior_cache jsonb; typed_carry jsonb; v text; negative boolean; denied_role text; other_lease uuid;
  commit_enabled constant boolean:=current_setting('fixture.sa_expo_commit')='on';
  carry_only constant boolean:=current_setting('fixture.sa_expo_carry_only')='on';
BEGIN
  FOREACH scenario IN ARRAY ARRAY['negative','delivered','receipt-delivered','child-drift'] LOOP
    negative:=scenario NOT IN ('delivered','receipt-delivered');
    u:=gen_random_uuid(); m:=gen_random_uuid(); i:=gen_random_uuid(); a:=gen_random_uuid(); shop:=gen_random_uuid();
    token_id:=gen_random_uuid(); ord:=i||'-order'; listing:='v1:sha256:'||repeat('a',64);
    seen:=to_char(first_upper-interval '1 minute','YYYY-MM-DD"T"HH24:MI:SS"Z"');
    created:=to_char(first_upper-interval '15 minutes','YYYY-MM-DD"T"HH24:MI:SS"Z"');
    INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
      VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',u||'@example.test',now(),now(),'{}','{}');
    PERFORM set_config('app.audit_actor_user_id',u::text,false);
    INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
      VALUES(m,u,u||'@example.test','SA Expo fixture',u::text,'pro','[]');
    INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
      VALUES(a,m,repeat('c',64),repeat('s',64),clock_timestamp()+interval '1 hour',1);
    INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,
      connection_method,jumia_authorization_id,sync_config)
      VALUES(i,m,'jumia',shop::text,'market-ng','NG',true,'self_authorization',a,'{"orders":true}');
    s:=jsonb_build_object('merchantId',m,'integrationId',i,'shopId',shop,'authorizationId',a,'environment','staging',
      'connectionType','self_authorization','grantRevision','1','countryCode','NG','marketplaceKey','market-ng');
    ASSERT jumia_order_private.enroll_native_order_checkpoint(s,pg_temp.sa_expo_observe(s),floor_at);
    first_lease:=jumia_order_private.open_native_order_window(i,
      pg_temp.sa_expo_observe(s,CASE WHEN scenario='child-drift' THEN 1200 ELSE 9000 END),first_upper);
    ASSERT pg_temp.sa_expo_attest(s,first_lease,ord,seen,listing)#>>'{members,0,status}'='pending';

    projection:=jsonb_build_object('order_number','JUMIA-'||i,'customer_name','Fixture Buyer','customer_email',i||'@example.test',
      'customer_phone','','shipping_status','pending','payment_status','unpaid','total',100,'subtotal',100,'shipping_fee',0,
      'tax_amount',0,'discount_amount',0,'currency','NGN','original_currency','NGN','original_total',100,
      'notes','Synthetic import','shipping_address','{"address":"Road","address_line1":"Road","city":"Lagos","state":"Lagos","postal_code":"","country":"Nigeria"}'::jsonb,
      'created_at',created,'updated_at',seen,'jumia_order_number','provider-number','jumia_status','pending','expected_item_count',1);
    items:='[{"name":"Original Item","price":100,"quantity":1,"line_id":1,"line_extension_amount":100,"product_id":null,"image_url":null,
      "item_description":"Original Item","sellers_item_id":"SKU","fulfillment_data":{"source_platform":"jumia","jumia_order_item_id":"line-1","seller_sku":"SKU","status":"pending"}}]'::jsonb;
    frame:=jsonb_build_object('jumia_order_number','provider-number','status','pending','customer_name','Fixture Buyer','customer_phone','',
      'shipping_address','{"firstName":"Fixture","lastName":"Buyer","address":"Road","city":"Lagos","postalCode":"","ward":"","region":"Lagos","countryName":"Nigeria"}'::jsonb,
      'items','[{"id":"line-1","product":{"name":"Original Item","sellerSku":"SKU","imageUrl":null},"status":"pending","itemPrice":200,"paidPrice":100}]'::jsonb,
      'total_amount',100,'currency','NGN','created_at_jumia',created);
    canonical:=(jumia_order_private.import_work_member_with_cache(first_lease,ord,listing,projection,items,frame)->>'canonicalId')::uuid;
    ASSERT canonical IS NOT NULL,'origin import/cache did not return canonical';
    SELECT id INTO STRICT child FROM public.order_items WHERE order_id=canonical;
    SELECT id INTO STRICT cache FROM public.jumia_orders WHERE baci_order_id=canonical;
    permit:=pg_temp.sa_expo_signed(first_lease,ord,canonical);
    attempt:=(permit->>'attemptId')::uuid;
    ASSERT attempt IS NOT NULL,'origin did not receive the one signed permit';
    ref:=jsonb_build_object('leaseId',first_lease,'jumiaOrderId',ord,'canonicalId',canonical);
    IF negative THEN
      INSERT INTO public.push_tokens(id,merchant_id,token,app_type,is_active,platform)
        VALUES(token_id,m,'ExpoPushToken['||token_id||']','admin',true,'ios');
      expo_frame:=jsonb_build_object('claim',ref||jsonb_build_object('attemptId',attempt,'expiresAt',permit->'expiresAt',
        'environment','staging','merchantId',m,'shopId',shop,'marketplaceKey','market-ng'),'nonce',gen_random_uuid(),
        'payloadSha256',repeat('e',64),'recipients',jsonb_build_array(jsonb_build_object('id',token_id,
        'tokenSha256',encode(sha256(convert_to('ExpoPushToken['||token_id||']','UTF8')),'hex'))));
      ASSERT jumia_order_private.order_expo_terminal('bind',expo_frame)->>'status'='bound';
      ASSERT jumia_order_private.order_expo_terminal('read',ref) IS NULL,'an unknown frame was terminal';
      ASSERT NOT jumia_order_private.finish_work_window(first_lease,first_upper),'unknown frame advanced cursor';
      PERFORM jumia_order_private.order_expo_terminal('settle',expo_frame||jsonb_build_object('rejectedRegistrationIds',jsonb_build_array(token_id)));
      IF commit_enabled THEN COMMIT; END IF;
      ASSERT jumia_order_private.order_expo_terminal('read',ref)=ref||'{"status":"no-reachable-devices"}',
        'lost settlement ACK was not observable after commit';
      IF NOT carry_only THEN
        SELECT jsonb_build_array(to_jsonb(f),f.xmin::text,f.ctid::text,to_jsonb(d),d.xmin::text,d.ctid::text) INTO typed_carry
          FROM jumia_order_private.expo_notification_frame f JOIN jumia_order_private.expo_no_reachable_devices d USING(attempt_id)
          WHERE f.attempt_id=attempt;
        SET LOCAL synchronous_commit=off;
        ASSERT NOT jumia_order_private.finish_work_window(first_lease,first_upper),
          'non-durable session advanced the current negative checkpoint';
        ASSERT (SELECT completed_cursor IS NULL AND completed_lease_id IS NULL
          FROM jumia_order_private.native_checkpoint WHERE integration_id=i);
        ASSERT (SELECT state='open' FROM jumia_order_private.lease WHERE id=first_lease);
        ASSERT NOT EXISTS(SELECT FROM jumia_order_private.notification_receipt WHERE attempt_id=attempt AND delivered_at IS NOT NULL);
        ASSERT (SELECT jsonb_build_array(to_jsonb(f),f.xmin::text,f.ctid::text,to_jsonb(d),d.xmin::text,d.ctid::text)=typed_carry
          FROM jumia_order_private.expo_notification_frame f JOIN jumia_order_private.expo_no_reachable_devices d USING(attempt_id)
          WHERE f.attempt_id=attempt);
        SET LOCAL synchronous_commit=on;
      END IF;
      IF scenario='child-drift' THEN
        PERFORM pg_sleep_until((SELECT expires_at FROM jumia_order_private.lease WHERE id=first_lease));
        first_lease:=jumia_order_private.renew_native_order_window(first_lease,first_lease,pg_temp.sa_expo_observe(s));
        ASSERT pg_temp.sa_expo_attest(s,first_lease,ord,seen,listing)#>>'{members,0,status}'='completed';
        ASSERT jumia_order_private.verify_completed_work_member_sample(first_lease,ord,listing,projection,items,frame);
        ref:=ref||jsonb_build_object('leaseId',first_lease);
        ASSERT jumia_order_private.order_expo_terminal('read',ref)=ref||'{"status":"no-reachable-devices"}';
      END IF;
    ELSIF scenario='receipt-delivered' THEN
      expo_frame:=pg_temp.expo_pending(ref,permit);
      IF commit_enabled THEN COMMIT; END IF;
      ASSERT jumia_order_private.order_expo_terminal('pending',ref) IS NOT DISTINCT FROM
        (expo_frame-'outcomes'||jsonb_build_object('status','pending','expiresAt',permit->'expiresAt'));
      ASSERT pg_temp.sa_expo_signed(first_lease,ord,canonical) IS NULL,'pending ticket allowed another claim';
      ASSERT pg_temp.sa_expo_signed(first_lease,ord,canonical,attempt) IS NULL,'synthetic confirmation bypassed receipts';
      ASSERT NOT jumia_order_private.finish_work_window(first_lease,first_upper);
      PERFORM jumia_order_private.order_expo_terminal('confirm',expo_frame);
      IF commit_enabled THEN COMMIT; END IF;
      ASSERT pg_temp.sa_expo_signed(first_lease,ord,canonical)='{"status":"delivered"}',
        'lost positive receipt ACK did not recover delivery';
      ASSERT jumia_order_private.order_expo_terminal('pending',ref) IS NULL;
    ELSE
      ASSERT pg_temp.sa_expo_signed(first_lease,ord,canonical,attempt)='{"status":"delivered"}'::jsonb;
    END IF;
    ASSERT jumia_order_private.finish_work_window(first_lease,first_upper),'terminal origin did not finish';
    IF commit_enabled THEN COMMIT; END IF;
    ASSERT (SELECT completed_cursor=first_upper AND completed_lease_id=first_lease
      FROM jumia_order_private.native_checkpoint WHERE integration_id=i);
    SELECT to_jsonb(n)||jsonb_build_array(n.xmin::text,n.ctid::text) INTO STRICT history
      FROM jumia_order_private.notification_receipt n WHERE n.attempt_id=attempt;

    next_lease:=jumia_order_private.open_native_order_window(i,pg_temp.sa_expo_observe(s,1200),next_upper);
    ASSERT (SELECT lower_cursor=first_upper-interval '10 minutes' FROM jumia_order_private.work_window WHERE id=next_lease);
    ASSERT pg_temp.sa_expo_attest(s,next_lease,ord,seen,listing)#>>'{members,0,status}'='pending';
    ASSERT NOT jumia_order_private.finish_work_window(next_lease,next_upper),'prior receipt skipped the fresh item read';
    IF negative THEN
      ASSERT (SELECT jumia_order_private.native_order_window_has_effects(l) FROM jumia_order_private.lease l WHERE id=next_lease),
        'negative history unexpectedly relaxed the contraction fence';
      ASSERT jumia_order_private.order_expo_terminal('read',ref||jsonb_build_object('leaseId',next_lease)) IS NULL,
        'prior negative receipt was used without current import and cache';
    END IF;
    items:=jsonb_set(jsonb_set(items,'{0,name}','"Refreshed Item"'),'{0,item_description}','"Refreshed Item"');
    frame:=jsonb_set(frame,'{items,0,product,name}','"Refreshed Item"');
    ASSERT jumia_order_private.work_cache_frame_matches(projection,items,frame),'fixture fresh item and cache do not match';
    IF negative THEN
      SELECT jsonb_build_array(to_jsonb(j),j.xmin::text,j.ctid::text) INTO prior_cache FROM public.jumia_orders j WHERE j.id=cache;
      SET LOCAL synchronous_commit=off;
      ASSERT jumia_order_private.import_work_member_with_cache(next_lease,ord,listing,projection,items,frame) IS NULL,
        'non-durable session admitted historical negative carry';
      ASSERT (SELECT jsonb_build_array(to_jsonb(j),j.xmin::text,j.ctid::text)=prior_cache FROM public.jumia_orders j WHERE j.id=cache);
      ASSERT NOT EXISTS (SELECT FROM jumia_order_private.work_overlap h WHERE h.window_id=next_lease AND h.order_id=ord);
      SET LOCAL synchronous_commit=on;
    END IF;
    ASSERT jumia_order_private.import_work_member_with_cache(next_lease,ord,listing,projection,items,frame)->>'canonicalId'=canonical::text,
      'ordinary SA overlap did not carry the exact finished '||scenario||' receipt';
    ASSERT (SELECT notification_sent=NOT negative FROM public.jumia_orders WHERE id=cache),
      'negative overlap was promoted to delivery or delivery was lost';
    ASSERT EXISTS(SELECT FROM public.order_items WHERE id=child AND order_id=canonical AND name='Refreshed Item' AND price=100);
    IF negative THEN
      ref:=ref||jsonb_build_object('leaseId',next_lease);
      ASSERT pg_temp.sa_expo_signed(next_lease,ord,canonical) IS NULL,'successor obtained a second signed claim';
      ASSERT jumia_order_private.order_expo_terminal('read',ref)=ref||'{"status":"no-reachable-devices"}';
      SELECT jsonb_build_array(to_jsonb(h),h.xmin::text,h.ctid::text) INTO STRICT typed_carry
        FROM jumia_order_private.work_overlap h WHERE h.window_id=next_lease AND h.order_id=ord;
      SET LOCAL synchronous_commit=off;
      ASSERT NOT jumia_order_private.finish_work_window(next_lease,next_upper),
        'non-durable session advanced a carried negative checkpoint';
      ASSERT (SELECT completed_cursor=first_upper AND completed_lease_id=first_lease
        FROM jumia_order_private.native_checkpoint WHERE integration_id=i);
      ASSERT (SELECT jsonb_build_array(to_jsonb(h),h.xmin::text,h.ctid::text)=typed_carry
        FROM jumia_order_private.work_overlap h WHERE h.window_id=next_lease AND h.order_id=ord);
      SET LOCAL synchronous_commit=on;
      ASSERT jumia_order_private.order_expo_terminal('read',ref||jsonb_build_object('canonicalId',gen_random_uuid())) IS NULL;
      IF other_lease IS NOT NULL THEN
        ASSERT jumia_order_private.order_expo_terminal('read',ref||jsonb_build_object('leaseId',other_lease)) IS NULL,
          'another merchant lease read this terminal proof';
      END IF;
      BEGIN
        UPDATE jumia_order_private.work_overlap SET delivery_attempt_id=gen_random_uuid()
          WHERE window_id=next_lease AND order_id=ord;
        ASSERT jumia_order_private.order_expo_terminal('read',ref) IS NULL,'crossed attempt acquired terminal status';
        ASSERT NOT jumia_order_private.finish_work_window(next_lease,next_upper),'crossed attempt advanced cursor';
        RAISE SQLSTATE 'P9213';
      EXCEPTION WHEN SQLSTATE 'P9213' THEN NULL;
      END;
      ASSERT jumia_order_private.order_expo_terminal('bind',jsonb_set(expo_frame,'{claim,leaseId}',to_jsonb(next_lease))) IS NULL;
      ASSERT jumia_order_private.order_expo_terminal('settle',jsonb_set(expo_frame,'{claim,leaseId}',to_jsonb(next_lease))
        ||jsonb_build_object('rejectedRegistrationIds',jsonb_build_array(token_id))) IS NULL;
      v:=jumia_order_private.import_work_member_with_cache(next_lease,ord,listing,projection,items,frame)->>'canonicalId';
      ASSERT v=canonical::text,'lost overlap import ACK did not read the same receipt';
      IF commit_enabled THEN COMMIT; END IF;
      PERFORM pg_sleep_until((SELECT expires_at FROM jumia_order_private.lease WHERE id=next_lease));
      ASSERT jumia_order_private.order_expo_terminal('read',ref) IS NULL,'expired successor was made live again';
      renewed:=jumia_order_private.renew_native_order_window(next_lease,next_lease,pg_temp.sa_expo_observe(s));
      ASSERT pg_temp.sa_expo_attest(s,renewed,ord,seen,listing)#>>'{members,0,status}'='completed';
      ASSERT jumia_order_private.verify_completed_work_member_sample(renewed,ord,listing,projection,items,frame);
      ASSERT jumia_order_private.finish_work_window(renewed,next_upper),'renewed successor could not finish';
      next_lease:=renewed;
    ELSE
      ASSERT pg_temp.sa_expo_signed(next_lease,ord,canonical)='{"status":"delivered"}';
      SET LOCAL synchronous_commit=off;
      ASSERT jumia_order_private.finish_work_window(next_lease,next_upper),'genuine delivery completion changed';
      SET LOCAL synchronous_commit=on;
    END IF;
    IF commit_enabled THEN COMMIT; END IF;
    ASSERT jumia_order_private.finish_work_window(next_lease,next_upper),'lost successor finish ACK did not recover';

    last_lease:=jumia_order_private.open_native_order_window(i,pg_temp.sa_expo_observe(s),last_upper);
    ASSERT pg_temp.sa_expo_attest(s,last_lease,ord,seen,listing)#>>'{members,0,status}'='pending';
    ASSERT jumia_order_private.import_work_member_with_cache(last_lease,ord,listing,projection,items,frame)->>'canonicalId'=canonical::text,
      'repeat ordinary overlap did not use the newest exact carried proof';
    ASSERT (SELECT h.predecessor_window_id=l.work_window_id AND h.delivery_attempt_id=attempt
      FROM jumia_order_private.work_overlap h CROSS JOIN jumia_order_private.lease l WHERE h.window_id=last_lease AND l.id=next_lease);
    ASSERT jumia_order_private.finish_work_window(last_lease,last_upper);
    IF commit_enabled THEN COMMIT; END IF;
    ASSERT (SELECT completed_cursor=last_upper AND completed_lease_id=last_lease FROM jumia_order_private.native_checkpoint WHERE integration_id=i);
    ASSERT (SELECT count(*)=1 FROM jumia_order_private.notification_receipt n WHERE n.merchant_id=m AND n.order_id=ord);
    ASSERT (SELECT to_jsonb(n)||jsonb_build_array(n.xmin::text,n.ctid::text)=history
      FROM jumia_order_private.notification_receipt n WHERE n.attempt_id=attempt),'carry rewrote origin receipt';
    ASSERT (SELECT notification_sent=NOT negative FROM public.jumia_orders WHERE id=cache);
    IF negative THEN
      ASSERT EXISTS(SELECT FROM public.push_tokens WHERE id=token_id AND is_active);
      ASSERT (SELECT count(*)=1 FROM jumia_order_private.expo_notification_frame WHERE attempt_id=attempt);
      ASSERT (SELECT count(*)=1 FROM jumia_order_private.expo_no_reachable_devices WHERE attempt_id=attempt);
      renewed:=jumia_order_private.open_native_order_window(i,pg_temp.sa_expo_observe(s),drift_upper);
      ASSERT pg_temp.sa_expo_attest(s,renewed,ord,seen,listing)#>>'{members,0,status}'='pending';
      IF scenario='child-drift' THEN
        UPDATE public.order_items SET name=name WHERE id=child;
      ELSE
        UPDATE public.jumia_orders SET notification_sent=notification_sent WHERE id=cache;
      END IF;
      ASSERT jumia_order_private.import_work_member_with_cache(renewed,ord,listing,projection,items,frame) IS NULL,
        'changed latest physical predecessor did not hold: '||scenario;
      ASSERT NOT jumia_order_private.finish_work_window(renewed,drift_upper),'drift advanced the checkpoint: '||scenario;
    ELSE
      other_lease:=jumia_order_private.open_native_order_window(i,pg_temp.sa_expo_observe(s),drift_upper);
      ASSERT pg_temp.sa_expo_attest(s,other_lease,ord,seen,listing)#>>'{members,0,status}'='pending';
    END IF;
  END LOOP;
  FOREACH denied_role IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler'] LOOP
    ASSERT NOT has_type_privilege(denied_role,'jumia_order_private.sa_notification_outcome','USAGE');
    ASSERT NOT has_function_privilege(denied_role,'jumia_order_private.read_sa_expo_negative(jsonb)','EXECUTE');
  END LOOP;
END $test$;
\if :{?sa_expo_commit}
\else
ROLLBACK;
\endif
SELECT 'SA Expo: exact committed negative and delivery carry, renewed successor, stale proof holds and no repeated attempt';
