-- Owner-only disposable fixture for the real family, native floor and lease.
BEGIN;
SET LOCAL timezone='Pacific/Kiritimati';
SET LOCAL plpgsql.check_asserts=on;

CREATE FUNCTION pg_temp.oauth_manifest_proof(p_scope jsonb,p_ttl bigint DEFAULT 10000)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE permit jsonb:=jumia_operational_private.open_observation(p_scope);
  id uuid:=(permit->>'leaseId')::uuid; sampled bigint;
BEGIN
  ASSERT id IS NOT NULL;
  PERFORM pg_sleep_for(interval '2 milliseconds');
  sampled:=jumia_operational_private.now_ms();
  ASSERT jumia_operational_private.record_observation(jsonb_build_object('leaseId',id,'scope',p_scope,
    'shopId',p_scope->'shopId','orderCountries','["KE","NG"]'::jsonb,'stockMarketplace',NULL,
    'observedAt',sampled,'expiresAt',least((permit->>'expiresAt')::bigint,sampled+p_ttl)));
  RETURN id;
END $$;

CREATE FUNCTION pg_temp.oauth_manifest_lease(p_ttl bigint DEFAULT 10000) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); i uuid:=gen_random_uuid();
  s uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); e uuid:=gen_random_uuid();
  binding bytea:=sha256('synthetic manifest binding'::bytea);
  envelope bytea:=sha256('synthetic manifest envelope'::bytea); sampled timestamptz;
  scope jsonb; receipt jsonb;
BEGIN
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',u||'@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,u||'@example.test','OAuth manifest fixture',u::text,'pro','[]');
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
    is_active,connection_method,jumia_authorization_id,last_sync_at,sync_config)
    VALUES(i,m,'jumia',s::text,'oauth','GH',true,'oauth',NULL,'2099-01-01Z','{"orders":true}');
  sampled:=clock_timestamp();
  INSERT INTO jumia_oauth_private.verified_exchange(id,family_id,merchant_id,environment,client_binding,shop_count,
    sealed_sha256,verified_at,expires_at,token_expires_at)
    VALUES(e,f,m,'production',binding,1,sha256(envelope),sampled,sampled+interval '20 seconds',sampled+interval '1 hour');
  INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id) VALUES(e,i,s);
  ASSERT jumia_oauth_private.enroll_family(e,m,'production',binding,envelope)=f;
  scope:=jsonb_build_object('merchantId',m,'integrationId',i,'shopId',s,'environment','production',
    'connectionType','oauth','familyId',f,'grantRevision','1');
  ASSERT jumia_order_private.record_native_oauth_order_authority(pg_temp.oauth_manifest_proof(scope),scope);
  ASSERT jumia_order_private.enroll_native_oauth_order_checkpoint(scope,pg_temp.oauth_manifest_proof(scope),'2004-01-01T12:34:56Z');
  receipt:=jumia_order_private.open_native_oauth_order_selection(i,pg_temp.oauth_manifest_proof(scope,p_ttl),'2004-01-01T12:40:00Z');
  ASSERT receipt IS NOT NULL AND receipt#>'{oauthAuthority,orderCountries}'='["KE","NG"]'::jsonb;
  RETURN receipt;
END $$;

CREATE FUNCTION pg_temp.oauth_manifest_member(p_order text,p_country text,p_count integer DEFAULT 1)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('orderId',p_order,'updatedAt','2004-01-01T12:36:00.000001Z',
    'listingFingerprint','v1:sha256:'||repeat('b',64),'totalItems',p_count,'countryCode',p_country)
$$;

CREATE FUNCTION pg_temp.oauth_manifest_request(p_receipt jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('leaseId',p_receipt->'leaseId','credentialVersion',p_receipt->'credentialVersion',
    'scope',jsonb_build_object('merchantId',p_receipt#>'{row,merchant_id}','integrationId',p_receipt#>'{row,id}',
      'shopId',p_receipt#>'{row,shop_id}','environment',p_receipt->'environment','marketplaceKey','oauth',
      'countryCode',NULL,'authorizationId',NULL,'oauthAuthority',p_receipt->'oauthAuthority'),
    'priorCursor',p_receipt->'priorCursor','updatedAfter',p_receipt->'updatedAfter','updatedBefore',p_receipt->'checkpoint',
    'members',jsonb_build_array(pg_temp.oauth_manifest_member('sample-ng','NG'),pg_temp.oauth_manifest_member('sample-ke','KE',2)))
$$;

\if :{?oauth_manifest_session_setup}
SELECT pg_temp.oauth_manifest_request(pg_temp.oauth_manifest_lease());
COMMIT;
\else
DO $ready$
DECLARE receipt jsonb:=pg_temp.oauth_manifest_lease(); request jsonb:=pg_temp.oauth_manifest_request(receipt);
  other_request jsonb:=pg_temp.oauth_manifest_request(pg_temp.oauth_manifest_lease()); bad jsonb; result jsonb; reordered jsonb;
  w_id uuid:=(receipt->>'windowId')::uuid; integration uuid:=(receipt#>>'{row,id}')::uuid;
  merchant uuid:=(receipt#>>'{row,merchant_id}')::uuid;
  expected jsonb:=jsonb_build_array((request#>'{members,0}')||'{"status":"pending"}',
    (request#>'{members,1}')||'{"status":"pending"}'); saved jsonb;
  proc oid; role_name text; window_version tid;
BEGIN
  IF to_regprocedure('jumia_order_private.attest_native_oauth_order_window(jsonb)') IS NULL THEN
    RAISE EXCEPTION 'a genuine current 200000 lease cannot attest its exact two-country manifest';
  END IF;
  ASSERT (jumia_order_private.lock_native_oauth_order_lease(w_id)).id=w_id;
  ASSERT (jumia_order_private.lock_native_oauth_order_lease(gen_random_uuid())).id IS NULL;
  ASSERT (jumia_order_private.lock_work_lease(w_id)).id IS NULL;
  ASSERT jumia_order_private.attest_work_window(request) IS NULL;
  FOREACH bad IN ARRAY ARRAY[
    jsonb_set(request,'{leaseId}',other_request->'leaseId'),
    jsonb_set(request,'{scope}',other_request->'scope'),
    jsonb_set(request,'{scope,oauthAuthority,shopId}',other_request#>'{scope,shopId}'),
    jsonb_set(request,'{scope,oauthAuthority,familyId}',other_request#>'{scope,oauthAuthority,familyId}'),
    jsonb_set(request,'{scope,oauthAuthority,orderCountries}','["NG","KE"]'),
    jsonb_set(request,'{scope,oauthAuthority,orderCountries}','["NG"]'),
    jsonb_set(request,'{scope,oauthAuthority,credentialVersion}','"2"'),
    jsonb_set(request,'{scope,countryCode}','"NG"'),
    jsonb_set(request,'{scope,authorizationId}',to_jsonb(gen_random_uuid())),
    jsonb_set(request,'{scope,marketplaceKey}','"default"'),
    jsonb_set(request,'{credentialVersion}','1'),
    request #- '{scope,authorizationId}',
    jsonb_set(request,'{updatedAfter}','"2004-01-01T12:34:55Z"'),
    jsonb_set(request,'{priorCursor}','"2004-01-01T12:34:56+00:00"'),
    jsonb_set(request,'{updatedBefore}','"2004-01-01T12:40:01Z"'),
    jsonb_set(request,'{members,0,countryCode}','"GH"'),
    jsonb_set(request,'{members,0,countryCode}','"ng"'),
    request #- '{members,0,countryCode}',
    jsonb_set(request,'{members,0,orderId}','"sample-ke"'),
    jsonb_set(request,'{members,0,listingFingerprint}','"not-a-fingerprint"'),
    jsonb_set(request,'{members,0,updatedAt}','"2004-01-01T12:40:00.00000001Z"'),
    jsonb_set(request,'{members,0,updatedAt}','"2004-01-01T12:34:55.999999999Z"'),
    jsonb_set(request,'{members,0,updatedAt}','"2004-02-30T12:36:00Z"'),
    jsonb_set(request,'{members,0}',(request#>'{members,0}')||'{"status":"completed"}'),
    jsonb_set(request,'{members,0,totalItems}','9007199254740992')
  ] LOOP
    ASSERT jumia_order_private.attest_native_oauth_order_window(bad) IS NULL,'changed invalid evidence escaped its hold';
  END LOOP;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.work_member WHERE window_id=w_id);
  ASSERT (SELECT NOT w.manifest_attested AND w.verified_lease_id IS NULL AND w.overflow_reason IS NULL
      FROM jumia_order_private.work_window w WHERE w.id=w_id);
  result:=jumia_order_private.attest_native_oauth_order_window(request);
  ASSERT (result=request||jsonb_build_object('status','ready','members',expected)) IS TRUE,'ready echo changed evidence';
  ASSERT (SELECT w.manifest_attested AND w.verified_lease_id=w_id AND w.overflow_reason IS NULL
      FROM jumia_order_private.work_window w WHERE w.id=w_id);
  SELECT jsonb_agg(jsonb_build_array(m.order_id,m.updated_at_text,m.listing_fingerprint,m.total_items,m.country_code)
    ORDER BY m.order_id) INTO saved FROM jumia_order_private.work_member m WHERE m.window_id=w_id;
  ASSERT saved=jsonb_build_array(jsonb_build_array('sample-ke','2004-01-01T12:36:00.000001Z','v1:sha256:'||repeat('b',64),2,'KE'),
    jsonb_build_array('sample-ng','2004-01-01T12:36:00.000001Z','v1:sha256:'||repeat('b',64),1,'NG'));
  SELECT ctid INTO STRICT window_version FROM jumia_order_private.work_window WHERE id=w_id;
  reordered:=jsonb_set(request,'{members}',jsonb_build_array(request#>'{members,1}',request#>'{members,0}'));
  ASSERT jumia_order_private.attest_native_oauth_order_window(reordered)
    =reordered||jsonb_build_object('status','ready','members',jsonb_build_array(expected->1,expected->0));
  ASSERT (SELECT ctid=window_version FROM jumia_order_private.work_window WHERE id=w_id),'exact re-attestation rewrote its window';
  ASSERT jumia_order_private.attest_native_oauth_order_window(jsonb_set(request,'{scope,marketplaceKey}','"default"')) IS NULL;
  ASSERT (SELECT w.verified_lease_id=w_id FROM jumia_order_private.work_window w WHERE w.id=w_id),'crossed scope changed verified state';
  FOREACH bad IN ARRAY ARRAY[
    jsonb_set(request,'{members,0,countryCode}','"KE"'),
    jsonb_set(request,'{members,0,orderId}','"different-order"'),
    jsonb_set(request,'{members,0,updatedAt}','"2004-01-01T12:36:00Z"'),
    jsonb_set(request,'{members,0,listingFingerprint}',to_jsonb('v1:sha256:'||repeat('c',64))),
    jsonb_set(request,'{members,0,totalItems}','3'),
    jsonb_set(request,'{members}','[]')
  ] LOOP
    ASSERT jumia_order_private.attest_native_oauth_order_window(bad) IS NULL,'a different valid manifest was accepted';
    ASSERT (SELECT w.manifest_attested AND w.verified_lease_id IS NULL AND w.overflow_reason IS NULL
      FROM jumia_order_private.work_window w WHERE w.id=w_id);
    ASSERT (SELECT jsonb_agg(jsonb_build_array(m.order_id,m.updated_at_text,m.listing_fingerprint,m.total_items,m.country_code)
      ORDER BY m.order_id)=saved FROM jumia_order_private.work_member m WHERE m.window_id=w_id),'retained manifest was rewritten';
    ASSERT jumia_order_private.attest_native_oauth_order_window(request)=result;
  END LOOP;
  ASSERT jumia_order_private.finish_work_window(w_id,'2004-01-01T12:40:00Z') IS FALSE;
  ASSERT EXISTS(SELECT FROM jumia_order_private.native_checkpoint c WHERE c.integration_id=integration
    AND c.completed_cursor IS NULL AND c.completed_lease_id IS NULL);
  ASSERT (SELECT last_sync_at='2099-01-01Z'::timestamptz FROM public.marketplace_integrations WHERE id=integration);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.work_import WHERE window_id=w_id);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.work_cache_frame WHERE window_id=w_id);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.notification_receipt WHERE merchant_id=merchant);
  ASSERT NOT EXISTS(SELECT FROM public.jumia_orders WHERE merchant_id=merchant);
  ASSERT NOT EXISTS(SELECT FROM public.orders WHERE merchant_id=merchant);

  FOREACH proc IN ARRAY ARRAY['jumia_order_private.lock_native_oauth_order_lease(uuid)'::regprocedure::oid,
    'jumia_order_private.attest_native_oauth_order_window(jsonb)'::regprocedure::oid,
    'jumia_order_private.native_oauth_manifest_matches(uuid,jsonb)'::regprocedure::oid,
    'jumia_order_private.native_oauth_manifest_has_effects(jumia_order_private.lease,jsonb)'::regprocedure::oid] LOOP
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler',
      'jumia_quota_reserver','jumia_credential_loader','jumia_preflight_worker','jumia_preflight_proof_writer',
      'jumia_preflight_credential_reader'] LOOP
      ASSERT NOT has_function_privilege(role_name,proc,'EXECUTE');
      ASSERT NOT has_column_privilege(role_name,'jumia_order_private.work_member','country_code','SELECT,UPDATE,INSERT,REFERENCES');
    END LOOP;
    ASSERT (SELECT NOT prosecdef FROM pg_proc WHERE oid=proc);
    ASSERT NOT EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
      WHERE p.oid=proc AND acl.grantee=0 AND acl.privilege_type='EXECUTE');
  END LOOP;
END $ready$;

\ir jumia_native_oauth_order_manifest_holds.inc.sql
ROLLBACK;
\endif
