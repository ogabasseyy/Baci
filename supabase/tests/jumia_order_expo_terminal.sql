-- Real claim/finish operations for both dormant lanes; synthetic tokens, no network.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL request.method='POST';
SET LOCAL synchronous_commit=on;
SET LOCAL plpgsql.check_asserts=on;
\ir jumia_native_oauth_order_effect_fixture.inc.sql
\ir jumia_order_expo_receipts_fixture.inc.sql

CREATE FUNCTION pg_temp.assert_expo_terminal(p_lease uuid,p_order text,p_canonical uuid,p_permit jsonb)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE l jumia_order_private.lease; token_ids uuid[]:=ARRAY[gen_random_uuid(),gen_random_uuid()];
  scope jsonb; claim jsonb; frame jsonb; proof jsonb; visible jsonb; targets jsonb; nonce uuid:=gen_random_uuid();
  denial jsonb; invalid jsonb; attempt uuid:=(p_permit->>'attemptId')::uuid; row_role text;
BEGIN
  ASSERT attempt IS NOT NULL,'fixture did not receive an exclusive claim';
  ASSERT to_regprocedure('jumia_order_private.order_expo_terminal(text,jsonb)') IS NOT NULL,
    'genuine claimed notification has no distinct durable Expo disposition';
  SELECT * INTO STRICT l FROM jumia_order_private.lease WHERE id=p_lease;
  INSERT INTO public.push_tokens(id,merchant_id,token,app_type,is_active,platform)
    SELECT x,l.merchant_id,'ExpoPushToken['||x||']','admin',true,'ios' FROM unnest(token_ids) x;
  SELECT jsonb_agg(jsonb_build_object('id',t.id,'tokenSha256',encode(sha256(convert_to(t.token,'UTF8')),'hex'))
    ORDER BY k.n) INTO targets FROM unnest(token_ids) WITH ORDINALITY k(id,n) JOIN public.push_tokens t ON t.id=k.id;
  scope:=jsonb_build_object('leaseId',p_lease,'jumiaOrderId',p_order,'canonicalId',p_canonical);
  claim:=scope||jsonb_build_object('attemptId',attempt,'expiresAt',p_permit->'expiresAt','environment',l.environment,
    'merchantId',l.merchant_id,'shopId',l.shop_id,'marketplaceKey',l.marketplace_key);
  frame:=jsonb_build_object('claim',claim,'nonce',nonce,'payloadSha256',repeat('e',64),'recipients',targets);
  proof:=frame||jsonb_build_object('rejectedRegistrationIds',to_jsonb(token_ids));
  FOREACH row_role IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler'] LOOP
    ASSERT NOT has_function_privilege(row_role,'jumia_order_private.order_expo_terminal(text,jsonb)','execute');
    ASSERT NOT has_table_privilege(row_role,'jumia_order_private.expo_notification_frame','insert');
  END LOOP;
  ASSERT jumia_order_private.order_expo_terminal('settle',proof) IS NULL;
  ASSERT jumia_order_private.order_expo_terminal('tickets',frame||'{"ticketIds":["expo-a",null]}') IS NULL,
    'tickets without a bound frame must not be recoverable';
  ASSERT jumia_order_private.order_expo_terminal('read',scope) IS NULL;
  FOREACH invalid IN ARRAY ARRAY[frame||jsonb_build_object('recipients',targets-0),
    jsonb_set(frame,'{recipients,0,tokenSha256}',to_jsonb(repeat('c',64))),
    jsonb_set(frame,'{claim,merchantId}',to_jsonb(gen_random_uuid())),
    jsonb_set(frame,'{claim,attemptId}',to_jsonb(gen_random_uuid()))] LOOP
    ASSERT jumia_order_private.order_expo_terminal('bind',invalid) IS NULL,'unbound recipient or scope permitted send';
  END LOOP;
  ASSERT jumia_order_private.order_expo_terminal('bind',frame) IS NOT DISTINCT FROM jsonb_build_object('status','bound','nonce',nonce);
  ASSERT jumia_order_private.order_expo_terminal('bind',frame) IS NULL,'reissued consumed bind after lost ack';
  ASSERT jumia_order_private.order_expo_terminal('read',scope) IS NULL,'binding is not settlement';
  BEGIN
    PERFORM pg_temp.assert_expo_receipts(scope,frame,proof);
    RAISE SQLSTATE 'P9213';
  EXCEPTION WHEN SQLSTATE 'P9213' THEN NULL;
  END;
  FOREACH invalid IN ARRAY ARRAY[proof||jsonb_build_object('nonce',gen_random_uuid()),
    proof||jsonb_build_object('payloadSha256',repeat('a',64)),
    proof||jsonb_build_object('rejectedRegistrationIds',to_jsonb(ARRAY[token_ids[2],token_ids[1]])),
    proof||jsonb_build_object('rejectedRegistrationIds',to_jsonb(ARRAY[token_ids[1]])),
    jsonb_set(proof,'{claim,canonicalId}',to_jsonb(gen_random_uuid())),
    jsonb_set(proof,'{claim,leaseId}',to_jsonb(gen_random_uuid()))] LOOP
    ASSERT jumia_order_private.order_expo_terminal('settle',invalid) IS NULL,'mismatch became terminal';
  END LOOP;
  denial:=jumia_order_private.order_expo_terminal('settle',proof);
  ASSERT denial IS NOT DISTINCT FROM jsonb_build_object('status','no-reachable-devices','nonce',nonce),'missing exact terminal verdict';
  visible:=jumia_order_private.order_expo_terminal('read',scope);
  ASSERT visible IS NOT DISTINCT FROM (scope||'{"status":"no-reachable-devices"}'),'cannot recover a committed disposition';
  ASSERT jumia_order_private.order_expo_terminal('tickets',frame||'{"ticketIds":["expo-a",null]}') IS NULL,
    'cannot add accepted tickets after immediate rejection';
  ASSERT jumia_order_private.order_expo_terminal('read',scope||jsonb_build_object('canonicalId',gen_random_uuid())) IS NULL;
  ASSERT (SELECT count(*)=2 FROM public.push_tokens WHERE id=ANY(token_ids) AND is_active AND token='ExpoPushToken['||id||']');
  IF l.oauth_family_id IS NOT NULL THEN
    ASSERT jumia_order_private.claim_native_oauth_order_notification(l.id,p_order,p_canonical) IS NULL;
    ASSERT jumia_order_private.confirm_native_oauth_order_notification(l.id,p_order,p_canonical,attempt) IS NULL;
    ASSERT NOT jumia_order_private.native_oauth_order_notification_delivered(l.id,p_order,p_canonical);
    ASSERT jumia_order_private.finish_native_oauth_order_window(l.id,l.upper_cursor);
    ASSERT jumia_order_private.finish_native_oauth_order_window(l.id,l.upper_cursor),'lost finish ACK not recoverable';
  ELSE
    ASSERT (SELECT delivered_at IS NULL FROM jumia_order_private.notification_receipt WHERE attempt_id=attempt);
    ASSERT jumia_order_private.finish_work_window(l.id,l.upper_cursor),'SA checkpoint held despite exact negative receipt';
  END IF;
  ASSERT (SELECT NOT notification_sent FROM public.jumia_orders WHERE baci_order_id=p_canonical);
END $$;

DO $oa$
DECLARE sample jsonb:=pg_temp.native_oauth_effect_seed(10000,1)->0; l uuid:=(sample->>'leaseId')::uuid;
  key text:=sample->>'orderId'; canonical uuid; claim jsonb;
BEGIN
  canonical:=(jumia_order_private.import_native_oauth_order_member_with_cache(l,key,sample->>'listingFingerprint',
    sample->'projection',sample->'items',sample->'cacheFrame',sample->'effectScope')->>'canonicalId')::uuid;
  claim:=jumia_order_private.claim_native_oauth_order_notification(l,key,canonical);
  PERFORM pg_temp.assert_expo_terminal(l,key,canonical,claim);
END $oa$;

DO $sa$
DECLARE
  u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); i uuid:=gen_random_uuid(); a uuid:=gen_random_uuid();
  l uuid; canon uuid; order_key text:='bound-'||i; claims jsonb; result jsonb;
  upper_bound timestamptz:=date_trunc('second',clock_timestamp())-interval '2 minutes';
  prior timestamptz:=upper_bound-interval '1 hour';
  created text:=to_char(upper_bound-interval '10 minutes','YYYY-MM-DD"T"HH24:MI:SS"Z"');
  seen text:=to_char(upper_bound-interval '1 minute','YYYY-MM-DD"T"HH24:MI:SS"Z"');
  listing text:='v1:sha256:'||repeat('a',64);
  request jsonb; project jsonb; lines jsonb; frame jsonb; issued numeric;
  permit jsonb;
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
  result:=jumia_order_private.import_work_member_with_cache(l,order_key,listing,project,lines,frame);
  canon:=(result->>'canonicalId')::uuid;
  ASSERT canon IS NOT NULL;
  issued:=floor(extract(epoch FROM clock_timestamp()));
  claims:=jsonb_build_object('role','jumia_order_scheduler','aud','jumia-order-storage','lease',l,'environment','staging',
    'order_id',order_key,'canonical_id',canon,'iat',issued,'exp',issued+15,'operation','notification_claim');
  PERFORM set_config('request.jwt.claims',claims::text,true);
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_order_scheduler;
  permit:=public.write_jumia_order_scheduler_notification(l,order_key,canon,NULL);
  SET LOCAL ROLE NONE;
  SET LOCAL SESSION AUTHORIZATION DEFAULT;
  PERFORM pg_temp.assert_expo_terminal(l,order_key,canon,permit);
END $sa$;
ROLLBACK;
