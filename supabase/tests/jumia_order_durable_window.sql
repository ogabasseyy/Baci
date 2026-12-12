-- Owner-only synthetic bridge checks. No network, real accounts, or committed fixture data.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL request.method='POST';

DO $test$
DECLARE
  u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); i uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); oauth uuid:=gen_random_uuid();
  l uuid; renewed uuid; final_lease uuid; canonical uuid; result jsonb; request jsonb; items jsonb; projection jsonb;
  old_lease uuid; too_many_orders jsonb; too_many_items jsonb; at_item_limit jsonb;
  payload jsonb; cache_frame jsonb; claims jsonb; attempt uuid; issued numeric;
  bound_schema boolean:=to_regprocedure('jumia_order_private.import_work_member_with_cache(uuid,text,text,jsonb,jsonb,jsonb)') IS NOT NULL;
  parent_xmin xid; child_id uuid; child_xmin xid;
  upper_cursor timestamptz:=date_trunc('second',clock_timestamp())-interval '1 second';
  prior timestamptz:=upper_cursor-interval '1 hour';
  seen_at text:=to_char(upper_cursor-interval '1 minute','YYYY-MM-DD"T"HH24:MI:SS"Z"');
  external_key text:='durable-'||i;
  fingerprint text:='v1:sha256:'||repeat('a',64);
  routine regprocedure; grantee text;
BEGIN
  ASSERT to_regprocedure('jumia_order_private.open_work_window(uuid,text,timestamp with time zone,timestamp with time zone)') IS NOT NULL,
    'scheduler cannot durably open/renew an immutable window';
  ASSERT to_regprocedure('jumia_order_private.contract_work_window(uuid,timestamptz,timestamptz)') IS NOT NULL,
    'an oversized immutable window can never narrow without losing work or moving the cursor';
  FOREACH routine IN ARRAY ARRAY[
    'jumia_order_private.open_work_window(uuid,text,timestamptz,timestamptz)'::regprocedure,
    'jumia_order_private.renew_work_window(uuid,uuid,timestamptz)'::regprocedure,
    'jumia_order_private.contract_work_window(uuid,timestamptz,timestamptz)'::regprocedure,
    'jumia_order_private.attest_work_window(jsonb)'::regprocedure,
    'jumia_order_private.import_work_member(uuid,text,text,jsonb,jsonb)'::regprocedure,
    'jumia_order_private.finish_work_window(uuid,timestamptz)'::regprocedure
  ] LOOP
    FOREACH grantee IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler'] LOOP
      ASSERT NOT has_function_privilege(grantee,routine,'EXECUTE');
    END LOOP;
  END LOOP;

  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',u||'@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,u||'@example.test','Durable work fixture',u::text,'pro','[]');
  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
    VALUES(a,m,repeat('c',64),repeat('s',64),clock_timestamp()+interval '1 hour',1);
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,
    connection_method,jumia_authorization_id,last_sync_at,sync_config)
    VALUES(i,m,'jumia','work-shop','work-market','NG',true,'self_authorization',a,prior,'{"orders":true}');
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,
    connection_method,last_sync_at,sync_config)
    VALUES(oauth,m,'jumia',gen_random_uuid()::text,'oauth','NG',true,'oauth',prior,'{"orders":true}');
  ASSERT jumia_order_private.open_work_window(oauth,'staging',upper_cursor,clock_timestamp()+interval '4 minutes') IS NULL,
    'row marker alone conferred operational OAuth order authority';

  l:=jumia_order_private.open_work_window(i,'staging',upper_cursor,clock_timestamp()+interval '4 minutes');
  ASSERT l IS NOT NULL;
  ASSERT NOT jumia_order_private.finish_work_window(l,upper_cursor), 'unattested empty window advanced';
  request:=jsonb_build_object('leaseId',l,'credentialVersion','1','priorCursor',prior,
    'updatedAfter',to_char(prior-interval '10 minutes','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'updatedBefore',to_char(upper_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'scope',jsonb_build_object('merchantId',m,'integrationId',i,'authorizationId',a,'environment','staging',
      'shopId','work-shop','marketplaceKey','work-market','countryCode','NG'),
    'members',jsonb_build_array(jsonb_build_object('orderId',external_key,'updatedAt',seen_at,'listingFingerprint',fingerprint,'totalItems',1)));
  ASSERT jumia_order_private.attest_work_window(request || '{"credentialVersion":"2"}'::jsonb) IS NULL;
  ASSERT jumia_order_private.contract_work_window(l,upper_cursor-interval '30 seconds',clock_timestamp()+interval '4 minutes') IS NULL,
    'generic attestation failure authorized contraction';
  SELECT jsonb_agg(jsonb_build_object('orderId','overflow-'||n,'updatedAt',seen_at,'listingFingerprint',fingerprint,'totalItems',1))
    INTO too_many_orders FROM generate_series(1,1001) n;
  ASSERT jumia_order_private.attest_work_window(request||jsonb_build_object('members',
    jsonb_set(too_many_orders,'{1000,orderId}',too_many_orders#>'{0,orderId}'))) IS NULL,
    'a repeated ID was counted as overflow evidence';
  ASSERT jumia_order_private.contract_work_window(l,upper_cursor-interval '30 seconds',clock_timestamp()+interval '4 minutes') IS NULL;
  ASSERT jumia_order_private.attest_work_window(request||jsonb_build_object('members',too_many_orders))
    ='{"status":"held","reason":"manifest_limit"}'::jsonb;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.work_member WHERE window_id=l),'overflow prefix became an attested manifest';
  ASSERT jumia_order_private.contract_work_window(l,prior,clock_timestamp()+interval '4 minutes') IS NULL;
  ASSERT jumia_order_private.contract_work_window(l,upper_cursor,clock_timestamp()+interval '4 minutes') IS NULL;
  old_lease:=l;
  l:=jumia_order_private.contract_work_window(old_lease,upper_cursor-interval '30 seconds',clock_timestamp()+interval '4 minutes');
  ASSERT l IS NOT NULL AND l<>old_lease;
  ASSERT jumia_order_private.renew_work_window(old_lease,old_lease,clock_timestamp()+interval '4 minutes') IS NULL,'superseded lease reanimated';
  ASSERT jumia_order_private.attest_work_window(request) IS NULL AND NOT jumia_order_private.finish_work_window(old_lease,upper_cursor);
  ASSERT (SELECT o.lower_cursor=n.lower_cursor FROM jumia_order_private.work_window o,jumia_order_private.work_window n
    WHERE o.id=old_lease AND n.id=l),'contraction changed the persisted lower bound';
  ASSERT (SELECT last_sync_at=prior FROM public.marketplace_integrations WHERE id=i),'contraction moved the real cursor';
  upper_cursor:=upper_cursor-interval '30 seconds';
  request:=request||jsonb_build_object('leaseId',l,'updatedBefore',to_char(upper_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'));

  SELECT jsonb_agg(jsonb_build_object('orderId','heavy-'||n,'updatedAt',seen_at,'listingFingerprint',fingerprint,'totalItems',128))
    INTO too_many_items FROM generate_series(1,79) n;
  ASSERT jumia_order_private.attest_work_window(request||jsonb_build_object('members',too_many_items))
    ='{"status":"held","reason":"item_budget"}'::jsonb;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.work_member WHERE window_id=l),'oversized item tally staged members';
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.work_import WHERE window_id=l),'oversized item tally staged effects';
  old_lease:=l;
  UPDATE jumia_order_private.lease SET state='failed' WHERE id=old_lease;
  l:=jumia_order_private.renew_work_window(old_lease,old_lease,clock_timestamp()+interval '4 minutes');
  ASSERT l IS NOT NULL;
  ASSERT jumia_order_private.contract_work_window(l,upper_cursor-interval '5 seconds',clock_timestamp()+interval '4 minutes') IS NULL,
    'new lease inherited another lease''s overflow evidence';
  request:=request||jsonb_build_object('leaseId',l);
  ASSERT jumia_order_private.attest_work_window(request||jsonb_build_object('members',too_many_items))
    ='{"status":"held","reason":"item_budget"}'::jsonb;
  old_lease:=l;
  upper_cursor:=upper_cursor-interval '5 seconds';
  l:=jumia_order_private.contract_work_window(old_lease,upper_cursor,clock_timestamp()+interval '4 minutes');
  ASSERT l IS NOT NULL;
  request:=request||jsonb_build_object('leaseId',l,'updatedBefore',to_char(upper_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'));
  ASSERT jumia_order_private.attest_work_window(jsonb_set(request,'{members,0,totalItems}','129'))
    ='{"status":"held","reason":"member_item_limit"}'::jsonb;
  ASSERT jumia_order_private.contract_work_window(l,upper_cursor-interval '1 second',clock_timestamp()+interval '4 minutes') IS NULL,
    'an irreducible single member was treated as a splittable window budget';
  ASSERT jumia_order_private.attest_work_window(request)#>>'{members,0,status}'='pending';

  projection:=jsonb_build_object('order_number','JUMIA-'||i,'customer_name','Fixture','customer_email',i||'@example.test',
    'customer_phone','','shipping_status','pending','payment_status','unpaid','total',1,'subtotal',1,'shipping_fee',0,
    'tax_amount',0,'discount_amount',0,'currency','NGN','original_currency','NGN','original_total',1,
    'notes','Synthetic import','shipping_address','{"address":"","address_line1":"","city":"","state":"","postal_code":"","country":""}'::jsonb,
    'created_at',seen_at,'updated_at',seen_at,
    'jumia_order_number','1','jumia_status','pending','expected_item_count',1);
  items:='[{"name":"Synthetic item","price":1,"quantity":1,"line_id":1,"line_extension_amount":1,
    "image_url":null,"item_description":"Synthetic item","sellers_item_id":"SKU",
    "fulfillment_data":{"source_platform":"jumia","jumia_order_item_id":"line-1","seller_sku":"SKU","status":"pending"}}]'::jsonb;
  ASSERT jumia_order_private.attest_work_window(jsonb_set(request,'{members,0,totalItems}','2')) IS NULL,
    'same digest hid a changed exact planned item count';
  ASSERT jumia_order_private.attest_work_window(request)#>>'{members,0,status}'='pending';
  ASSERT jumia_order_private.import_work_member(l,external_key,fingerprint,jsonb_set(projection,'{expected_item_count}','2'),
    items||jsonb_build_array(jsonb_set(jsonb_set(items->0,'{line_id}','2'),'{fulfillment_data,jumia_order_item_id}','"line-2"'))) IS NULL,
    'unattested child count was imported';
  ASSERT jumia_order_private.import_work_member(l,external_key,fingerprint,projection,
    jsonb_set(items,'{0,name}','""')) IS NULL;
  ASSERT NOT EXISTS(SELECT FROM public.orders WHERE merchant_id=m AND external_id=external_key),
    'item failure left a partially imported parent';
  result:=jumia_order_private.import_work_member(l,external_key,fingerprint,projection,items);
  canonical:=(result->>'canonicalId')::uuid;
  ASSERT canonical IS NOT NULL AND result->>'jumiaOrderId'=external_key;
  SELECT xmin INTO parent_xmin FROM public.orders WHERE id=canonical;
  SELECT id,xmin INTO child_id,child_xmin FROM public.order_items WHERE order_id=canonical;
  ASSERT jumia_order_private.import_work_member(l,external_key,fingerprint,projection,items)=result,
    'lost acknowledgement was not recoverable through the exact import receipt';
  ASSERT EXISTS(SELECT FROM public.orders WHERE id=canonical AND xmin=parent_xmin)
    AND EXISTS(SELECT FROM public.order_items WHERE id=child_id AND xmin=child_xmin), 'recovery rewrote order or item';
  ASSERT NOT jumia_order_private.finish_work_window(l,upper_cursor), 'missing delivery/cache advanced';
  ASSERT jumia_order_private.attest_work_window(request||jsonb_build_object('members',too_many_items))
    ='{"status":"held","reason":"item_budget"}'::jsonb;
  ASSERT jumia_order_private.contract_work_window(l,upper_cursor-interval '1 second',clock_timestamp()+interval '4 minutes') IS NULL,
    'contraction dropped durable partial effects';
  ASSERT EXISTS(SELECT FROM jumia_order_private.work_import WHERE canonical_id=canonical);

  UPDATE jumia_order_private.lease SET state='failed' WHERE id=l;
  renewed:=jumia_order_private.renew_work_window(l,l,clock_timestamp()+interval '4 minutes');
  ASSERT renewed IS NOT NULL AND renewed<>l;
  ASSERT jumia_order_private.renew_work_window(l,l,clock_timestamp()+interval '4 minutes') IS NULL;
  ASSERT jumia_order_private.attest_work_window(request) IS NULL;
  request:=request || jsonb_build_object('leaseId',renewed);
  ASSERT jumia_order_private.attest_work_window(jsonb_set(request,'{members,0,listingFingerprint}',
    to_jsonb('v1:sha256:'||repeat('b',64)))) IS NULL;
  ASSERT jumia_order_private.attest_work_window(request)#>>'{members,0,status}'='pending';
  ASSERT jumia_order_private.import_work_member(renewed,external_key,fingerprint,projection,items)=result;

  cache_frame:=jsonb_build_object('jumia_order_number','1','status','pending','customer_name','Fixture','customer_phone','',
    'shipping_address','{"firstName":"Fixture","lastName":"","address":"","city":"","postalCode":"","ward":"","region":"","countryName":""}'::jsonb,
    'items','[{"id":"line-1","product":{"name":"Synthetic item","sellerSku":"SKU","imageUrl":null},
      "status":"pending","itemPrice":1,"paidPrice":1}]'::jsonb,'total_amount',1,'currency','NGN','created_at_jumia',seen_at);
  payload:=cache_frame||jsonb_build_object('merchant_id',m,'jumia_order_id',external_key,'jumia_shop_id','work-shop',
    'marketplace_key','work-market','baci_order_id',canonical,'notification_sent',false);
  issued:=floor(extract(epoch FROM clock_timestamp()));
  claims:=jsonb_build_object('role','jumia_order_scheduler','aud','jumia-order-storage','lease',renewed,'environment','staging',
    'order_id',external_key,'canonical_id',canonical,'iat',issued,'exp',issued+15);
  PERFORM set_config('request.jwt.claims',(claims||'{"operation":"cache"}'::jsonb)::text,true);
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_order_scheduler;
  IF bound_schema THEN
    ASSERT NOT public.write_jumia_order_scheduler_cache(renewed,payload),'unbound native cache was independently writable';
    SET LOCAL ROLE NONE;
    SET LOCAL SESSION AUTHORIZATION DEFAULT;
    ASSERT jumia_order_private.import_work_member_with_cache(renewed,external_key,fingerprint,projection,items,cache_frame)=result;
    SET LOCAL SESSION AUTHORIZATION authenticator;
    SET LOCAL ROLE jumia_order_scheduler;
  END IF;
  ASSERT public.write_jumia_order_scheduler_cache(renewed,payload),'exact scoped cache could not be acknowledged';
  SET LOCAL ROLE NONE;
  SET LOCAL SESSION AUTHORIZATION DEFAULT;

  BEGIN
    INSERT INTO public.order_items(order_id,name,price,quantity) VALUES(canonical,'Unattested child',1,1);
    PERFORM set_config('request.jwt.claims',(claims||'{"operation":"notification_claim"}'::jsonb)::text,true);
    SET LOCAL SESSION AUTHORIZATION authenticator;
    SET LOCAL ROLE jumia_order_scheduler;
    ASSERT public.write_jumia_order_scheduler_notification(renewed,external_key,canonical,NULL) IS NULL,
      'a changed physical child set earned a send permit';
    SET LOCAL ROLE NONE;
    SET LOCAL SESSION AUTHORIZATION DEFAULT;
    ASSERT jumia_order_private.attest_work_window(request) IS NULL, 'extra FK child did not hold the window';
    ASSERT jumia_order_private.import_work_member(renewed,external_key,fingerprint,projection,items) IS NULL;
    ASSERT NOT jumia_order_private.finish_work_window(renewed,upper_cursor);
    ASSERT (SELECT last_sync_at=prior FROM public.marketplace_integrations WHERE id=i);
    -- Roll back the entire probe. A compensating DELETE can produce a new
    -- parent tuple via the production tax trigger and is not the old receipt.
    RAISE SQLSTATE 'U1001';
  EXCEPTION WHEN SQLSTATE 'U1001' THEN NULL;
  END;
  ASSERT jumia_order_private.attest_work_window(request)#>>'{members,0,status}'='pending';
  PERFORM set_config('request.jwt.claims',(claims||'{"operation":"notification_claim"}'::jsonb)::text,true);
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_order_scheduler;
  attempt:=(public.write_jumia_order_scheduler_notification(renewed,external_key,canonical,NULL)->>'attemptId')::uuid;
  ASSERT attempt IS NOT NULL;
  ASSERT public.write_jumia_order_scheduler_notification(renewed,external_key,canonical,NULL) IS NULL,'unknown send could replace a claim';
  SET LOCAL ROLE NONE;
  SET LOCAL SESSION AUTHORIZATION DEFAULT;
  ASSERT jumia_order_private.attest_work_window(request) IS NULL,'unsettled delivery was retryable';
  ASSERT NOT jumia_order_private.finish_work_window(renewed,upper_cursor),'unsettled delivery advanced';

  PERFORM set_config('request.jwt.claims',(claims||'{"operation":"notification_confirm"}'::jsonb)::text,true);
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_order_scheduler;
  ASSERT public.write_jumia_order_scheduler_notification(renewed,external_key,canonical,attempt)='{"status":"delivered"}'::jsonb;
  PERFORM set_config('request.jwt.claims',((claims-'order_id')||'{"operation":"finish"}'::jsonb)::text,true);
  ASSERT NOT public.finish_jumia_order_scheduler_cursor(renewed,upper_cursor),'legacy finish bypassed physical proof';
  SET LOCAL ROLE NONE;
  SET LOCAL SESSION AUTHORIZATION DEFAULT;
  UPDATE jumia_order_private.lease SET state='failed' WHERE id=renewed;
  final_lease:=jumia_order_private.renew_work_window(l,renewed,clock_timestamp()+interval '4 minutes');
  ASSERT final_lease IS NOT NULL;
  ASSERT jumia_order_private.attest_work_window(request||jsonb_build_object('leaseId',final_lease))#>>'{members,0,status}'='completed';
  ASSERT jumia_order_private.finish_work_window(final_lease,upper_cursor),'confirmed exact work did not finish under renewed lease';
  ASSERT NOT jumia_order_private.finish_work_window(final_lease,upper_cursor),'finished cursor was replayed';
  ASSERT (SELECT last_sync_at=upper_cursor FROM public.marketplace_integrations WHERE id=i);

  prior:=upper_cursor;
  upper_cursor:=upper_cursor+interval '1 second';
  l:=jumia_order_private.open_work_window(i,'staging',upper_cursor,clock_timestamp()+interval '4 minutes');
  ASSERT l IS NOT NULL;
  ASSERT NOT jumia_order_private.finish_work_window(l,upper_cursor);
  request:=request||jsonb_build_object('leaseId',l,'priorCursor',prior,'members','[]'::jsonb,
    'updatedAfter',to_char(prior-interval '10 minutes','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'updatedBefore',to_char(upper_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'));
  SELECT jsonb_agg(jsonb_build_object('orderId','at-limit-'||n,'updatedAt',to_char(prior,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'listingFingerprint',fingerprint,'totalItems',100)) INTO at_item_limit FROM generate_series(1,100) n;
  BEGIN
    ASSERT jumia_order_private.attest_work_window(request||jsonb_build_object('members',at_item_limit))->>'status'='ready',
      'exactly 10,000 observed items did not fit the plan';
    RAISE SQLSTATE 'U1000'; -- Isolate this synthetic, alternate manifest from the empty-window case below.
  EXCEPTION WHEN SQLSTATE 'U1000' THEN NULL;
  END;
  ASSERT jumia_order_private.attest_work_window(request)->'members'='[]'::jsonb;
  ASSERT jumia_order_private.finish_work_window(l,upper_cursor),'explicit complete empty window was held';
END $test$;
ROLLBACK;
\echo Jumia durable window: atomic import, exact receipts, stale leases and physical membership passed
