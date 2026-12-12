-- Owner-only synthetic OAuth selection from a real 195000/198000 enrollment.
BEGIN;
SET LOCAL timezone='Pacific/Kiritimati';
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL request.method='POST';

CREATE FUNCTION pg_temp.oauth_selection_proof(p_scope jsonb,p_countries jsonb DEFAULT '["KE","NG"]',
  p_ttl bigint DEFAULT 10000) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE permit jsonb:=jumia_operational_private.open_observation(p_scope);
  pid uuid:=(permit->>'leaseId')::uuid; sampled bigint;
BEGIN
  ASSERT pid IS NOT NULL,'fixture did not get a real 183000 permit';
  PERFORM pg_sleep_for(interval '2 milliseconds');
  sampled:=jumia_operational_private.now_ms();
  ASSERT jumia_operational_private.record_observation(jsonb_build_object(
    'leaseId',pid,'scope',p_scope,'shopId',p_scope->'shopId','orderCountries',p_countries,
    'stockMarketplace',NULL,'observedAt',sampled,'expiresAt',least((permit->>'expiresAt')::bigint,sampled+p_ttl))),
    'fixture did not seal an exact 183000 observation';
  RETURN pid;
END $$;

CREATE FUNCTION pg_temp.oauth_selection_source(p_config jsonb DEFAULT '{"orders":true,"stock":false,"privateFixture":true}',
  p_key text DEFAULT 'oauth')
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); i uuid:=gen_random_uuid();
  s uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); e uuid:=gen_random_uuid();
  binding bytea:=sha256('synthetic selection binding'::bytea);
  envelope bytea:=sha256('synthetic selection envelope'::bytea); sampled timestamptz;
  scope jsonb; history uuid; floor_proof uuid;
BEGIN
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',u||'@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,u||'@example.test','OAuth selection fixture',u::text,'pro','[]');
  -- The local scalar country and legacy time do not confer order authority.
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
    is_active,connection_method,jumia_authorization_id,last_sync_at,sync_error,sync_config)
    VALUES(i,m,'jumia',s::text,p_key,'GH',true,'oauth',NULL,'2099-01-01Z','preserve legacy marker',p_config);
  sampled:=clock_timestamp();
  INSERT INTO jumia_oauth_private.verified_exchange(id,family_id,merchant_id,environment,client_binding,shop_count,
    sealed_sha256,verified_at,expires_at,token_expires_at)
    VALUES(e,f,m,'production',binding,1,sha256(envelope),sampled,sampled+interval '20 seconds',sampled+interval '1 hour');
  INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id) VALUES(e,i,s);
  ASSERT jumia_oauth_private.enroll_family(e,m,'production',binding,envelope)=f;
  scope:=jsonb_build_object('merchantId',m,'integrationId',i,'shopId',s,'environment','production',
    'connectionType','oauth','familyId',f,'grantRevision','1');
  history:=pg_temp.oauth_selection_proof(scope);
  floor_proof:=pg_temp.oauth_selection_proof(scope);
  ASSERT jumia_order_private.record_native_oauth_order_authority(history,scope);
  ASSERT jumia_order_private.enroll_native_oauth_order_checkpoint(scope,floor_proof,'2004-01-01T12:34:56Z');
  RETURN jsonb_build_object('scope',scope,'history',history,'floorProof',floor_proof);
END $$;

\if :{?oauth_selection_session_setup}
SELECT pg_temp.oauth_selection_source()->'scope' AS scope \gset
SELECT jsonb_build_object('integration',:'scope'::jsonb->'integrationId',
  'first',pg_temp.oauth_selection_proof(:'scope'::jsonb),'second',pg_temp.oauth_selection_proof(:'scope'::jsonb));
COMMIT;
\else
-- Observe the first signed check itself: an unknown lease also returns false
-- at the writer's later row lookup, which would hide a fail-open entry check.
CREATE FUNCTION pg_temp.legacy_finish_gate(p_lease uuid,p_env text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  SELECT jumia_order_private.allowed('finish',p_lease,p_env,NULL)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.legacy_finish_gate(uuid,text) TO jumia_order_scheduler;

DO $receipt$
DECLARE scope jsonb:=pg_temp.oauth_selection_source()->'scope'; proof uuid:=pg_temp.oauth_selection_proof(scope);
  i uuid:=(scope->>'integrationId')::uuid; m uuid:=(scope->>'merchantId')::uuid;
  receipt jsonb; evidence jsonb; lease_id uuid; l jumia_order_private.lease; previous_source jsonb;
  p timestamptz:='2004-01-01T12:34:56Z'; upper_at timestamptz:='2004-01-01T12:40:00Z';
  old_request jsonb; role_name text; op text; claims jsonb; at_s bigint; proc oid;
  legacy_payload jsonb; canon uuid:=gen_random_uuid(); bad_countries jsonb;
  sa_auth uuid:=gen_random_uuid(); sa_integration uuid:=gen_random_uuid(); sa_lease uuid; sa_before jsonb;
  absent_lease uuid:=gen_random_uuid();
BEGIN
  evidence:=jumia_operational_private.read_observation(proof,scope);
  ASSERT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(proof,scope) o
    WHERE o.order_countries='["KE","NG"]'::jsonb),
    'fixture never reached a real current 198000 proof on its independent checkpoint';
  IF to_regprocedure('jumia_order_private.open_native_oauth_order_selection(uuid,uuid,timestamptz)') IS NULL THEN
    RAISE EXCEPTION 'a real current two-country OAuth proof and enrolled native checkpoint cannot issue a selection';
  END IF;
  SELECT to_jsonb(src) INTO STRICT previous_source FROM public.marketplace_integrations src WHERE src.id=i;
  receipt:=jumia_order_private.open_native_oauth_order_selection(i,proof,upper_at);
  lease_id:=(receipt->>'leaseId')::uuid;
  ASSERT lease_id IS NOT NULL,'selection did not issue';
  ASSERT receipt=jsonb_build_object('windowId',lease_id,'leaseId',lease_id,
    'priorCursor','2004-01-01T12:34:56Z','updatedAfter','2004-01-01T12:34:56Z','checkpoint','2004-01-01T12:40:00Z',
    'environment','production','expiresAt',evidence->'expiresAt','credentialVersion','1',
    'row',jsonb_build_object('id',i,'merchant_id',m,'shop_id',scope->'shopId','country_code',NULL,
      'marketplace_key','oauth','connection_method','oauth','jumia_authorization_id',NULL,
      'sync_config','{"orders":true,"stock":false}'::jsonb,'platform','jumia','is_active',true),
    'oauthAuthority',jsonb_build_object('connectionType','oauth','shopId',scope->'shopId','familyId',scope->'familyId',
      'credentialVersion','1','orderCountries','["KE","NG"]'::jsonb)), 'descriptor differs from the Task 16 contract';
  SELECT * INTO STRICT l FROM jumia_order_private.lease x WHERE x.id=lease_id;
  ASSERT EXISTS(SELECT FROM jumia_order_private.work_window w WHERE w.id=lease_id AND w.integration_id=i
    AND w.active_lease_id=lease_id AND w.lower_cursor=p AND NOT w.manifest_attested AND w.verified_lease_id IS NULL
    AND w.finished_at IS NULL AND w.superseded_by IS NULL);
  ASSERT l.id=lease_id AND l.work_window_id=lease_id AND l.integration_id=i AND l.merchant_id=m
    AND l.state='open' AND NOT l.page_complete AND l.authorization_id IS NULL AND l.country_code IS NULL
    AND l.marketplace_key='oauth' AND l.shop_id=scope->>'shopId' AND l.environment='production'
    AND l.oauth_family_id=(scope->>'familyId')::uuid AND l.order_countries='["KE","NG"]'
    AND l.prior_cursor=p AND l.upper_cursor=upper_at
    AND l.expires_at=to_timestamp((evidence->>'expiresAt')::double precision/1000);
  ASSERT EXISTS(SELECT FROM public.marketplace_integrations src, jumia_oauth_private.family f
    WHERE src.id=i AND f.id=l.oauth_family_id AND l.integration_xmin=src.xmin AND l.grant_xmin=f.xmin);
  ASSERT EXISTS(SELECT FROM jumia_order_private.native_observation_use u
    JOIN jumia_operational_private.observation o ON o.id=u.observation_id WHERE o.id=proof AND u.lease_id=l.id
      AND u.integration_stamp=o.integration_stamp AND u.grant_stamp=o.grant_stamp AND u.prior_completed_lease_id IS NULL);
  ASSERT EXISTS(SELECT FROM jumia_order_private.native_checkpoint c WHERE c.integration_id=i
    AND c.first_floor=p AND c.completed_cursor IS NULL AND c.completed_lease_id IS NULL);
  ASSERT jumia_order_private.open_native_oauth_order_selection(i,proof,upper_at) IS NULL;
  ASSERT jumia_order_private.read_native_order_work_hint(i) IS NULL;
  ASSERT jumia_order_private.open_native_order_selection(i,proof,upper_at) IS NULL;
  ASSERT jumia_order_private.open_work_window(i,'production',upper_at,clock_timestamp()+interval '20 seconds') IS NULL;
  ASSERT jumia_order_private.native_order_selection(lease_id,lease_id,proof) IS NULL;
  ASSERT jumia_order_private.lock_scope(l) IS NULL;
  ASSERT (jumia_order_private.lock_work_lease(lease_id)).id IS NULL;
  old_request:=jsonb_build_object('leaseId',lease_id,'credentialVersion','1',
    'scope',jsonb_build_object('merchantId',m,'integrationId',i,'shopId',l.shop_id,
      'countryCode',NULL,'marketplaceKey','oauth','authorizationId',NULL,'environment','production'),
    'priorCursor',receipt->'priorCursor','updatedAfter',receipt->'updatedAfter',
    'updatedBefore',receipt->'checkpoint','members','[]'::jsonb);
  ASSERT jumia_order_private.attest_work_window(old_request) IS NULL;
  ASSERT jumia_order_private.finish_work_window(lease_id,upper_at) IS FALSE;

  proc:='jumia_order_private.open_native_oauth_order_selection(uuid,uuid,timestamptz)'::regprocedure::oid;
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler',
    'jumia_quota_reserver','jumia_credential_loader','jumia_preflight_worker','jumia_preflight_proof_writer',
    'jumia_preflight_credential_reader'] LOOP
    ASSERT NOT has_function_privilege(role_name,proc,'EXECUTE') AND NOT has_schema_privilege(role_name,'jumia_order_private','USAGE');
    ASSERT NOT has_any_column_privilege(role_name,'jumia_order_private.lease','SELECT,UPDATE,INSERT,REFERENCES');
    ASSERT has_function_privilege(role_name,'public.finish_jumia_order_scheduler_cursor(uuid,timestamptz)','EXECUTE')
      =(role_name='jumia_order_scheduler');
    ASSERT has_function_privilege(role_name,'public.write_jumia_order_scheduler_cache(uuid,jsonb)','EXECUTE')
      =(role_name='jumia_order_scheduler');
    ASSERT has_function_privilege(role_name,'public.write_jumia_order_scheduler_notification(uuid,text,uuid,uuid)','EXECUTE')
      =(role_name='jumia_order_scheduler');
  END LOOP;
  ASSERT (SELECT NOT p.prosecdef FROM pg_proc p WHERE p.oid=proc);
  ASSERT NOT EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
    WHERE p.oid=proc AND acl.grantee=0 AND acl.privilege_type='EXECUTE');

  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
    VALUES(sa_auth,m,repeat('c',64),repeat('s',64),clock_timestamp()+interval '1 hour',1);
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,
    connection_method,jumia_authorization_id,last_sync_at,sync_config)
    VALUES(sa_integration,m,'jumia',gen_random_uuid()::text,'fixture-sa','NG',true,'self_authorization',sa_auth,p,'{"orders":true}');
  sa_lease:=jumia_order_private.open_work_window(sa_integration,'production',upper_at,clock_timestamp()+interval '20 seconds');
  SELECT to_jsonb(x) INTO STRICT sa_before FROM jumia_order_private.lease x WHERE x.id=sa_lease;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.lease WHERE id=absent_lease);

  -- Simulate the already-authorized old operation context, exclusively in a
  -- disposable DB: no new signer or live proof. The held finish must not
  -- burn the active lease; checking only the false return would miss it.
  legacy_payload:=jsonb_build_object('merchant_id',m,'jumia_order_id','synthetic','jumia_order_number','synthetic',
    'jumia_shop_id',l.shop_id,'marketplace_key','oauth','status','shipped','customer_name','Fixture',
    'customer_phone','','shipping_address','{}'::jsonb,'items','[]'::jsonb,'total_amount',1,'currency','NGN',
    'created_at_jumia',upper_at,'baci_order_id',canon,'notification_sent',false);
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_order_scheduler;
  at_s:=floor(extract(epoch FROM clock_timestamp()));
  claims:=jsonb_build_object('role','jumia_order_scheduler','aud','jumia-order-storage','operation','finish',
    'lease',absent_lease,'environment','production','iat',at_s,'exp',at_s+15);
  PERFORM set_config('request.jwt.claims',claims::text,true);
  ASSERT pg_temp.legacy_finish_gate(absent_lease,'production') IS FALSE,'signed gate admitted an absent lease';
  PERFORM set_config('request.jwt.claims',(claims||jsonb_build_object('lease',lease_id))::text,true);
  ASSERT pg_temp.legacy_finish_gate(lease_id,'production') IS FALSE,'signed gate admitted the OAuth lane';
  PERFORM set_config('request.jwt.claims',(claims||jsonb_build_object('lease',sa_lease))::text,true);
  ASSERT pg_temp.legacy_finish_gate(sa_lease,'production') IS TRUE,'signed gate denied the existing SA lane';
  PERFORM set_config('request.jwt.claims',(claims||jsonb_build_object('lease',sa_lease,'environment','staging'))::text,true);
  ASSERT pg_temp.legacy_finish_gate(sa_lease,'staging') IS FALSE,'signed gate admitted the wrong SA environment';
  FOREACH op IN ARRAY ARRAY['finish','cache','notification_claim','notification_confirm'] LOOP
    at_s:=floor(extract(epoch FROM clock_timestamp()));
    claims:=jsonb_build_object('role','jumia_order_scheduler','aud','jumia-order-storage','operation',op,
      'lease',lease_id,'environment','production','iat',at_s,'exp',at_s+15,'canonical_id',canon);
    IF op<>'finish' THEN claims:=claims||'{"order_id":"synthetic"}'::jsonb; END IF;
    PERFORM set_config('request.jwt.claims',claims::text,true);
    CASE op
      WHEN 'finish' THEN ASSERT public.finish_jumia_order_scheduler_cursor(lease_id,upper_at) IS FALSE;
      WHEN 'cache' THEN ASSERT public.write_jumia_order_scheduler_cache(lease_id,legacy_payload) IS FALSE;
      WHEN 'notification_claim' THEN ASSERT public.write_jumia_order_scheduler_notification(lease_id,'synthetic',canon,NULL) IS NULL;
      WHEN 'notification_confirm' THEN ASSERT public.write_jumia_order_scheduler_notification(lease_id,'synthetic',canon,gen_random_uuid()) IS NULL;
    END CASE;
  END LOOP;
  RESET ROLE;
  RESET SESSION AUTHORIZATION;
  ASSERT (SELECT x=l FROM jumia_order_private.lease x WHERE x.id=lease_id),'legacy denial changed the OAuth lease';
  ASSERT (SELECT to_jsonb(x)=sa_before FROM jumia_order_private.lease x WHERE x.id=sa_lease),'gate check changed the SA lease';
  ASSERT (SELECT to_jsonb(src)=previous_source FROM public.marketplace_integrations src WHERE src.id=i);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.work_member WHERE window_id=lease_id);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.work_import WHERE window_id=lease_id);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.notification_receipt WHERE attempt_lease_id=lease_id);
  ASSERT NOT EXISTS(SELECT FROM public.jumia_orders WHERE merchant_id=m);

  FOREACH bad_countries IN ARRAY ARRAY['["NG","KE"]'::jsonb,'["KE","KE"]','[]','["US"]','null','[1]'] LOOP
    BEGIN
      UPDATE jumia_order_private.lease SET order_countries=bad_countries WHERE id=lease_id;
      RAISE EXCEPTION 'lease accepted invalid country array %',bad_countries;
    EXCEPTION WHEN check_violation THEN NULL; END;
  END LOOP;
  BEGIN
    UPDATE jumia_order_private.lease SET authorization_id=gen_random_uuid(),country_code='NG' WHERE id=lease_id;
    RAISE EXCEPTION 'lease accepted a mixed SA/OAuth descriptor';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE jumia_order_private.lease SET oauth_family_id=gen_random_uuid() WHERE id=lease_id;
    RAISE EXCEPTION 'lease accepted a fabricated family fence';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    UPDATE jumia_order_private.lease SET shop_id='00000000-0000-0000-0000-000000000000' WHERE id=lease_id;
    RAISE EXCEPTION 'OAuth lease accepted a sentinel shop ID';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE jumia_order_private.lease SET marketplace_key='oauth-alias' WHERE id=lease_id;
    RAISE EXCEPTION 'OAuth lease accepted a different namespace';
  EXCEPTION WHEN check_violation THEN NULL; END;
END $receipt$;

\ir jumia_native_oauth_order_selection_holds.inc.sql
ROLLBACK;
\endif
