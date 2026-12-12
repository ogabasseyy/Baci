-- Disposable synthetic database: this suite deliberately crosses real commit boundaries.
SET TIME ZONE 'UTC';
SET plpgsql.check_asserts=on;
SET request.method='POST';

DO $test$
DECLARE
  u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); i uuid:=gen_random_uuid(); a uuid:=gen_random_uuid();
  l uuid; sibling uuid; canon uuid; order_key text:='bound-'||i; claims jsonb; result jsonb;
  upper_bound timestamptz:=date_trunc('second',clock_timestamp())-interval '2 minutes';
  prior timestamptz:=upper_bound-interval '1 hour';
  created text:=to_char(upper_bound-interval '10 minutes','YYYY-MM-DD"T"HH24:MI:SS"Z"');
  seen text:=to_char(upper_bound-interval '1 minute','YYYY-MM-DD"T"HH24:MI:SS"Z"');
  listing text:='v1:sha256:'||repeat('a',64);
  request jsonb; project jsonb; lines jsonb; frame jsonb; payload jsonb; issued numeric;
  changed jsonb; role_name text; attempt uuid; cache_id uuid; row_versions text; previous jsonb;
  limit_frame jsonb; limit_lines jsonb; padding integer; suffix integer;
BEGIN
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',u||'@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,false);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,u||'@example.test','Cache proof fixture',u::text,'pro','[]');
  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
    VALUES(a,m,repeat('c',64),repeat('s',64),clock_timestamp()+interval '1 hour',1);
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,
    connection_method,jumia_authorization_id,last_sync_at,sync_config)
    VALUES(i,m,'jumia','bound-shop','bound-market','NG',true,'self_authorization',a,prior,'{"orders":true}');
  l:=jumia_order_private.open_work_window(i,'staging',upper_bound,clock_timestamp()+interval '4 minutes');
  request:=jsonb_build_object('leaseId',l,'credentialVersion','1','priorCursor',prior,
    'updatedAfter',to_char(prior-interval '10 minutes','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'updatedBefore',to_char(upper_bound,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'scope',jsonb_build_object('merchantId',m,'integrationId',i,'authorizationId',a,'environment','staging',
      'shopId','bound-shop','marketplaceKey','bound-market','countryCode','NG'),
    'members',jsonb_build_array(jsonb_build_object('orderId',order_key,'updatedAt',seen,'listingFingerprint',listing,'totalItems',1)));
  ASSERT jumia_order_private.attest_work_window(request)->>'status'='ready';

  project:=jsonb_build_object('order_number','JUMIA-'||i,'customer_name','Fixture Buyer','customer_email',i||'@example.test',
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
    result:=jumia_order_private.import_work_member(l,order_key,listing,project,lines);
    canon:=(result->>'canonicalId')::uuid;
    ASSERT canon IS NOT NULL,'baseline legitimate import did not succeed';
    payload:=frame||jsonb_build_object('merchant_id',m,'jumia_order_id',order_key,'jumia_shop_id','bound-shop',
      'marketplace_key','bound-market','baci_order_id',canon,'notification_sent',false)
      ||'{"status":"forged","items":[{"id":"forged"}],"total_amount":999,"notification_sent":true}';
    issued:=floor(extract(epoch FROM clock_timestamp()));
    claims:=jsonb_build_object('role','jumia_order_scheduler','aud','jumia-order-storage','lease',l,'environment','staging',
      'order_id',order_key,'canonical_id',canon,'iat',issued,'exp',issued+15,'operation','cache');
    PERFORM set_config('request.jwt.claims',claims::text,true);
    SET LOCAL SESSION AUTHORIZATION authenticator;
    SET LOCAL ROLE jumia_order_scheduler;
    ASSERT NOT public.write_jumia_order_scheduler_cache(l,payload),'signed same-order forged payload bypassed native binding';
    SET LOCAL ROLE NONE;
    SET LOCAL SESSION AUTHORIZATION DEFAULT;
    ASSERT NOT EXISTS(SELECT FROM public.jumia_orders WHERE jumia_order_id=order_key);
    RAISE SQLSTATE 'Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler'] LOOP
    ASSERT NOT has_function_privilege(role_name,
      'jumia_order_private.import_work_member_with_cache(uuid,text,text,jsonb,jsonb,jsonb)','EXECUTE');
    ASSERT NOT has_table_privilege(role_name,'jumia_order_private.work_cache_frame','SELECT');
    ASSERT NOT has_table_privilege(role_name,'jumia_order_private.work_cache_frame','INSERT');
  END LOOP;
  FOR changed IN SELECT x FROM unnest(ARRAY[
    frame||'{"status":"forged"}',frame||'{"total_amount":999}',frame||'{"notification_sent":true}',
    jsonb_set(frame,'{items,0,product,name}','"Forged item"'),
    jsonb_set(frame,'{items,0,paidPrice}','99'),
    jsonb_set(frame,'{shipping_address,city}','"Forged city"')
  ]) x LOOP
    ASSERT jumia_order_private.import_work_member_with_cache(l,order_key,listing,project,lines,changed) IS NULL;
  END LOOP;
  ASSERT NOT EXISTS(SELECT FROM public.orders WHERE external_id=order_key)
    AND NOT EXISTS(SELECT FROM public.jumia_orders WHERE jumia_order_id=order_key);

  -- A valid standalone frame can exceed the readback cap once scoped IDs are
  -- attached. Preserve the allowed edge, but hold an extra byte atomically.
  limit_frame:=jsonb_set(frame,'{items,0,product,imageUrl}','"https://example.test/"');
  payload:=jsonb_build_object('merchant_id',m,'jumia_order_id',order_key,'jumia_shop_id','bound-shop',
    'marketplace_key','bound-market','baci_order_id',gen_random_uuid(),'notification_sent',false);
  padding:=524288-octet_length((limit_frame||payload)::text);
  FOR suffix IN REVERSE 1..0 LOOP
    changed:=to_jsonb('https://example.test/'||repeat('a',padding+suffix));
    limit_frame:=jsonb_set(limit_frame,'{items,0,product,imageUrl}',changed);
    limit_lines:=jsonb_set(lines,'{0,image_url}',changed);
    ASSERT octet_length(limit_frame::text)<524288 AND octet_length(limit_lines::text)<524288;
    ASSERT octet_length((limit_frame||payload)::text)=524288+suffix;
    BEGIN
      result:=jumia_order_private.import_work_member_with_cache(l,order_key,listing,project,limit_lines,limit_frame);
      IF suffix=1 THEN
        ASSERT result IS NULL,'native import accepted a frame that exceeds the signed cache readback cap';
        ASSERT NOT EXISTS(SELECT FROM public.orders WHERE external_id=order_key)
          AND NOT EXISTS(SELECT FROM public.jumia_orders WHERE jumia_order_id=order_key)
          AND NOT EXISTS(SELECT FROM jumia_order_private.work_import WHERE order_id=order_key);
      ELSE
        canon:=(result->>'canonicalId')::uuid;
        ASSERT canon IS NOT NULL,'native import rejected the exact cache readback cap';
        issued:=floor(extract(epoch FROM clock_timestamp()));
        claims:=jsonb_build_object('role','jumia_order_scheduler','aud','jumia-order-storage','lease',l,
          'environment','staging','order_id',order_key,'canonical_id',canon,'iat',issued,'exp',issued+15,'operation','cache');
        PERFORM set_config('request.jwt.claims',claims::text,true);
        SET LOCAL SESSION AUTHORIZATION authenticator;
        SET LOCAL ROLE jumia_order_scheduler;
        ASSERT public.write_jumia_order_scheduler_cache(l,limit_frame||payload||jsonb_build_object('baci_order_id',canon)),
          'signed readback rejected the exact cache readback cap';
      END IF;
      RAISE SQLSTATE 'Z0001';
    EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
    END;
  END LOOP;

  -- Force a downstream cache conflict after the actual canonical insert. Its
  -- error must unwind the canonical, items and private receipts as one unit.
  BEGIN
    CREATE FUNCTION pg_temp.force_cache_failure() RETURNS trigger LANGUAGE plpgsql AS $f$
      BEGIN NEW.status:='mutated cache row'; RETURN NEW; END $f$;
    CREATE TRIGGER test_rewritten_cache BEFORE INSERT ON public.jumia_orders
      FOR EACH ROW EXECUTE FUNCTION pg_temp.force_cache_failure();
    ASSERT jumia_order_private.import_work_member_with_cache(l,order_key,listing,project,lines,frame) IS NULL;
    ASSERT NOT EXISTS(SELECT FROM public.orders WHERE external_id=order_key)
      AND NOT EXISTS(SELECT FROM jumia_order_private.work_import WHERE order_id=order_key);
    RAISE SQLSTATE 'Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;

  result:=jumia_order_private.import_work_member_with_cache(l,order_key,listing,project,lines,frame);
  canon:=(result->>'canonicalId')::uuid;
  ASSERT canon IS NOT NULL AND result->>'jumiaOrderId'=order_key,'bound native import failed';
  SELECT id INTO cache_id FROM public.jumia_orders WHERE jumia_order_id=order_key;
  ASSERT EXISTS(SELECT FROM public.jumia_orders WHERE id=cache_id AND status='pending' AND total_amount=1.01
    AND notification_sent IS FALSE AND items#>>'{0,itemPrice}'='2');
  ASSERT EXISTS(SELECT FROM public.orders WHERE id=canon AND total=1.00);
  SELECT concat(o.xmin,o.ctid,c.xmin,c.ctid,j.xmin,j.ctid) INTO row_versions
    FROM public.orders o JOIN public.order_items c ON c.order_id=o.id JOIN public.jumia_orders j ON j.baci_order_id=o.id
    WHERE o.id=canon;
  COMMIT;

  ASSERT jumia_order_private.import_work_member_with_cache(l,order_key,listing,project,lines,frame)=result,
    'exact lost native ACK could not read its committed receipt';
  ASSERT jumia_order_private.import_work_member_with_cache(l,order_key,listing,project,lines,
    jsonb_set(frame,'{items,0,itemPrice}','3')) IS NULL,'a provider-only full frame field evaded exact retry digest';
  ASSERT jumia_order_private.import_work_member_with_cache(l,order_key,listing,project,lines,
    frame||'{"total_amount":1.004}') IS NULL,'a different raw amount with equal canonical cents evaded exact retry digest';
  ASSERT (SELECT concat(o.xmin,o.ctid,c.xmin,c.ctid,j.xmin,j.ctid)=row_versions
    FROM public.orders o JOIN public.order_items c ON c.order_id=o.id JOIN public.jumia_orders j ON j.baci_order_id=o.id
    WHERE o.id=canon), 'receipt recovery rewrote order, item or cache';

  UPDATE jumia_order_private.lease SET state='failed' WHERE id=l;
  sibling:=jumia_order_private.renew_work_window(l,l,clock_timestamp()+interval '4 minutes');
  ASSERT sibling IS NOT NULL AND jumia_order_private.attest_work_window(request||jsonb_build_object('leaseId',sibling))->>'status'='ready';
  ASSERT jumia_order_private.import_work_member_with_cache(l,order_key,listing,project,lines,frame) IS NULL,'stale sibling acquired cache authority';
  ASSERT jumia_order_private.import_work_member_with_cache(sibling,order_key,listing,project,lines,frame)=result;

  issued:=floor(extract(epoch FROM clock_timestamp()));
  claims:=jsonb_build_object('role','jumia_order_scheduler','aud','jumia-order-storage','lease',sibling,'environment','staging',
    'order_id',order_key,'canonical_id',canon,'iat',issued,'exp',issued+15);
  payload:=frame||jsonb_build_object('merchant_id',m,'jumia_order_id',order_key,'jumia_shop_id','bound-shop',
    'marketplace_key','bound-market','baci_order_id',canon,'notification_sent',false);
  PERFORM set_config('request.jwt.claims',(claims||'{"operation":"cache"}')::text,true);
  BEGIN
    SET LOCAL SESSION AUTHORIZATION authenticator;
    SET LOCAL ROLE jumia_order_scheduler;
    ASSERT NOT public.write_jumia_order_scheduler_cache(sibling,payload||'{"status":"still forged"}');
    RAISE SQLSTATE 'Z0001';
  EXCEPTION WHEN SQLSTATE 'Z0001' THEN NULL;
  END;
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_order_scheduler;
  ASSERT public.write_jumia_order_scheduler_cache(sibling,payload),'exact signed native ACK should be read-only';
  PERFORM set_config('request.jwt.claims',(claims||'{"operation":"notification_claim"}')::text,true);
  attempt:=(public.write_jumia_order_scheduler_notification(sibling,order_key,canon,NULL)->>'attemptId')::uuid;
  ASSERT attempt IS NOT NULL;
  PERFORM set_config('request.jwt.claims',(claims||'{"operation":"notification_confirm"}')::text,true);
  ASSERT public.write_jumia_order_scheduler_notification(sibling,order_key,canon,attempt)='{"status":"delivered"}'::jsonb;
  SET LOCAL ROLE NONE;
  SET LOCAL SESSION AUTHORIZATION DEFAULT;
  IF to_regprocedure('jumia_order_private.verify_completed_work_member_sample(uuid,text,text,jsonb,jsonb,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'missing native completed-member sample verification';
  END IF;
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler'] LOOP
    ASSERT NOT has_function_privilege(role_name,
      'jumia_order_private.verify_completed_work_member_sample(uuid,text,text,jsonb,jsonb,jsonb)','EXECUTE');
  END LOOP;
  SELECT concat(o.xmin,o.ctid,c.xmin,c.ctid,j.xmin,j.ctid) INTO row_versions
    FROM public.orders o JOIN public.order_items c ON c.order_id=o.id JOIN public.jumia_orders j ON j.baci_order_id=o.id
    WHERE o.id=canon;
  ASSERT jumia_order_private.verify_completed_work_member_sample(sibling,order_key,listing,project,lines,frame);
  ASSERT NOT jumia_order_private.verify_completed_work_member_sample(l,order_key,listing,project,lines,frame);
  ASSERT NOT jumia_order_private.verify_completed_work_member_sample(sibling,'absent-order',listing,project,lines,frame);
  ASSERT NOT jumia_order_private.verify_completed_work_member_sample(sibling,order_key,'v1:sha256:'||repeat('b',64),project,lines,frame);
  ASSERT NOT jumia_order_private.verify_completed_work_member_sample(sibling,order_key,listing,project,lines,
    jsonb_set(frame,'{items,0,itemPrice}','3')), 'changed fresh provider item price bypassed the completed receipt';
  ASSERT NOT jumia_order_private.verify_completed_work_member_sample(sibling,order_key,listing,project,lines,
    jsonb_set(frame,'{items,0,status}','"shipped"')), 'changed fresh provider item status bypassed the completed receipt';
  ASSERT (SELECT concat(o.xmin,o.ctid,c.xmin,c.ctid,j.xmin,j.ctid)
    FROM public.orders o JOIN public.order_items c ON c.order_id=o.id JOIN public.jumia_orders j ON j.baci_order_id=o.id
    WHERE o.id=canon)=row_versions,'completed item comparison rewrote an order, child, or cache row';
  ASSERT jumia_order_private.finish_work_window(sibling,upper_bound);
  COMMIT;

  previous:=frame;
  prior:=upper_bound;
  upper_bound:=upper_bound+interval '1 minute';
  l:=jumia_order_private.open_work_window(i,'staging',upper_bound,clock_timestamp()+interval '4 minutes');
  listing:='v1:sha256:'||repeat('b',64);
  request:=request||jsonb_build_object('leaseId',l,'priorCursor',prior,
    'updatedAfter',to_char(prior-interval '10 minutes','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'updatedBefore',to_char(upper_bound,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'members',jsonb_set(request->'members','{0,listingFingerprint}',to_jsonb(listing)));
  ASSERT jumia_order_private.attest_work_window(request)#>>'{members,0,status}'='pending';
  project:=project||'{"jumia_status":"shipped","shipping_status":"shipped","total":4,"subtotal":4,"original_total":4}';
  lines:=jsonb_set(jsonb_set(lines,'{0,name}','"Fresh item"'),'{0,item_description}','"Fresh item"');
  frame:=jsonb_set(frame||'{"status":"shipped","total_amount":4}','{items,0,product,name}','"Fresh item"');
  ASSERT jumia_order_private.import_work_member_with_cache(l,order_key,listing,project,lines,previous) IS NULL;
  ASSERT EXISTS(SELECT FROM public.jumia_orders WHERE id=cache_id AND status='pending');
  ASSERT jumia_order_private.import_work_member_with_cache(l,order_key,listing,project,lines,frame)=result,
    'valid fresh overlap did not retain canonical identity and prior delivery';
  ASSERT EXISTS(SELECT FROM public.jumia_orders WHERE id=cache_id AND status='shipped' AND total_amount=4 AND notification_sent
    AND items#>>'{0,product,name}'='Fresh item');
  ASSERT EXISTS(SELECT FROM public.orders WHERE id=canon AND total=1 AND shipping_status='pending');
  ASSERT EXISTS(SELECT FROM jumia_order_private.notification_receipt WHERE order_id=order_key AND attempt_id=attempt AND delivered_at IS NOT NULL);
  ASSERT jumia_order_private.attest_work_window(request)#>>'{members,0,status}'='completed';
  COMMIT;

  -- An identical row rewrite is still a different physical receipt.
  UPDATE public.jumia_orders SET status=status WHERE id=cache_id;
  ASSERT jumia_order_private.import_work_member_with_cache(l,order_key,listing,project,lines,frame) IS NULL;
  ASSERT NOT jumia_order_private.finish_work_window(l,upper_bound);
END
$test$;
\echo Jumia native cache: substitution, atomicity, commit reread, sibling fencing, and overlap checks passed
