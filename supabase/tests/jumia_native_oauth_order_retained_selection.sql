-- Disposable fixtures for a genuine native OAuth open and independent recovery.
BEGIN;
SET LOCAL timezone='Pacific/Kiritimati';
SET LOCAL plpgsql.check_asserts=on;

CREATE FUNCTION pg_temp.retained_oauth_proof(s jsonb,ttl bigint DEFAULT 10000)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE permit jsonb:=jumia_operational_private.open_observation(s);
  id uuid:=(permit->>'leaseId')::uuid; sampled bigint;
BEGIN
  ASSERT id IS NOT NULL;
  PERFORM pg_sleep_for(interval '2 milliseconds');
  sampled:=jumia_operational_private.now_ms();
  ASSERT jumia_operational_private.record_observation(jsonb_build_object('leaseId',id,'scope',s,
    'shopId',s->'shopId','orderCountries','["KE","NG"]'::jsonb,'stockMarketplace',NULL,
    'observedAt',sampled,'expiresAt',least((permit->>'expiresAt')::bigint,sampled+ttl)));
  RETURN id;
END $$;

CREATE FUNCTION pg_temp.retained_oauth_seed(ttl bigint DEFAULT 10000)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); i uuid:=gen_random_uuid();
  s uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); e uuid:=gen_random_uuid();
  binding bytea:=sha256('synthetic retained binding'::bytea);
  envelope bytea:=sha256('synthetic retained envelope'::bytea); sampled timestamptz;
  scope jsonb;
BEGIN
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',u||'@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,u||'@example.test','Retained selection fixture',u::text,'pro','[]');
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
    is_active,connection_method,jumia_authorization_id,last_sync_at,sync_config)
    VALUES(i,m,'jumia',s::text,'oauth','GH',true,'oauth',NULL,'2099-01-01Z',
      '{"orders":true,"stock":false,"privateFixture":"not in receipt"}');
  sampled:=clock_timestamp();
  INSERT INTO jumia_oauth_private.verified_exchange(id,family_id,merchant_id,environment,client_binding,shop_count,
    sealed_sha256,verified_at,expires_at,token_expires_at)
    VALUES(e,f,m,'production',binding,1,sha256(envelope),sampled,sampled+interval '20 seconds',sampled+interval '1 hour');
  INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id) VALUES(e,i,s);
  ASSERT jumia_oauth_private.enroll_family(e,m,'production',binding,envelope)=f;
  scope:=jsonb_build_object('merchantId',m,'integrationId',i,'shopId',s,'environment','production',
    'connectionType','oauth','familyId',f,'grantRevision','1');
  ASSERT jumia_order_private.record_native_oauth_order_authority(pg_temp.retained_oauth_proof(scope),scope);
  ASSERT jumia_order_private.enroll_native_oauth_order_checkpoint(scope,pg_temp.retained_oauth_proof(scope),'2004-01-01T12:34:56Z');
  RETURN jsonb_build_object('scope',scope,'proof',pg_temp.retained_oauth_proof(scope,ttl));
END $$;

CREATE FUNCTION pg_temp.retained_sa_scope(m uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE sa_auth uuid:=gen_random_uuid(); sa_integration uuid:=gen_random_uuid(); sa_shop uuid:=gen_random_uuid();
  sa_lease uuid;
BEGIN
  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
    VALUES(sa_auth,m,repeat('c',64),repeat('s',64),clock_timestamp()+interval '1 hour',1);
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,
    connection_method,jumia_authorization_id,last_sync_at,sync_config)
    VALUES(sa_integration,m,'jumia',sa_shop::text,'fixture-sa','NG',true,'self_authorization',sa_auth,
      '2004-01-01T12:34:56Z','{"orders":true}');
  sa_lease:=jumia_order_private.open_work_window(sa_integration,'production','2004-01-01T12:40:00Z',
    clock_timestamp()+interval '20 seconds');
  ASSERT sa_lease IS NOT NULL,'old SA opener stopped working';
  RETURN jsonb_build_object('merchantId',m,'integrationId',sa_integration,'shopId',sa_shop,'environment','production',
    'connectionType','self_authorization','authorizationId',sa_auth,'grantRevision','1',
    'countryCode','NG','marketplaceKey','fixture-sa');
END $$;

\if :{?oauth_retained_test_ttl}
SELECT pg_temp.retained_oauth_seed(:oauth_retained_test_ttl) AS seed \gset
SELECT :'seed'::jsonb||jsonb_build_object('saScope',pg_temp.retained_sa_scope((:'seed'::jsonb#>>'{scope,merchantId}')::uuid));
COMMIT;
\else
DO $fixture$
DECLARE seed jsonb:=pg_temp.retained_oauth_seed(); s jsonb:=seed->'scope';
  m uuid:=(s->>'merchantId')::uuid; receipt jsonb; proc oid; role_name text;
BEGIN
  receipt:=jumia_order_private.open_native_oauth_order_selection(
    (s->>'integrationId')::uuid,(seed->>'proof')::uuid,'2004-01-01T12:40:00Z');
  ASSERT receipt IS NOT NULL AND receipt#>'{oauthAuthority,orderCountries}'='["KE","NG"]'::jsonb;
  proc:=to_regprocedure('jumia_order_private.read_retained_native_oauth_order_selection(jsonb)');
  IF proc IS NULL THEN
    RAISE EXCEPTION 'genuine 200000 OAuth selection has no retained recovery reader';
  END IF;
  ASSERT jumia_order_private.read_retained_native_oauth_order_selection(s) IS NULL,
    'recovery exposed its own uncommitted issuance';

  ASSERT jumia_order_private.read_retained_native_oauth_order_selection(pg_temp.retained_sa_scope(m)) IS NULL;

  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler',
    'jumia_quota_reserver','jumia_credential_loader','jumia_preflight_worker','jumia_preflight_proof_writer',
    'jumia_preflight_credential_reader'] LOOP
    ASSERT NOT has_function_privilege(role_name,proc,'EXECUTE');
  END LOOP;
  ASSERT (SELECT NOT prosecdef AND proisstrict FROM pg_proc WHERE oid=proc);
  ASSERT NOT EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    WHERE p.oid=proc AND a.grantee=0 AND a.privilege_type='EXECUTE');
END $fixture$;
ROLLBACK;
\endif
