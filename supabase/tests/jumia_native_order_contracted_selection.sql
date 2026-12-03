-- Disposable synthetic scopes. Replay runs the assertions and rolls them back.
BEGIN;
SET LOCAL timezone='UTC';
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL request.method='POST';

CREATE FUNCTION pg_temp.contract_observation(p_scope jsonb) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE permit jsonb:=jumia_operational_private.open_observation(p_scope);
  id uuid:=(permit->>'leaseId')::uuid; sampled bigint:=jumia_operational_private.now_ms();
BEGIN
  ASSERT id IS NOT NULL;
  ASSERT jumia_operational_private.record_observation(jsonb_build_object('leaseId',id,'scope',p_scope,
    'shopId',p_scope->'shopId','orderCountries','["NG"]'::jsonb,'stockMarketplace',NULL,
    'observedAt',sampled,'expiresAt',least((permit->>'expiresAt')::bigint,sampled+10000)));
  RETURN id;
END $$;

CREATE FUNCTION pg_temp.contract_attest(p_scope jsonb,p_lease uuid,p_members jsonb) RETURNS jsonb
LANGUAGE sql VOLATILE AS $$
  SELECT jumia_order_private.attest_work_window(jsonb_build_object('leaseId',l.id,'credentialVersion','3',
    'priorCursor',l.prior_cursor,'updatedAfter',to_char(w.lower_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'updatedBefore',to_char(l.upper_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'scope',p_scope-ARRAY['connectionType','grantRevision'],'members',p_members))
  FROM jumia_order_private.lease l JOIN jumia_order_private.work_window w ON w.id=l.work_window_id WHERE l.id=p_lease;
$$;

CREATE FUNCTION pg_temp.contract_seed() RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); a uuid:=gen_random_uuid();
  i uuid:=gen_random_uuid(); shop uuid:=gen_random_uuid(); scope jsonb; members jsonb;
  first_lease uuid; old_window uuid; old_lease uuid;
BEGIN
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',u||'@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,u||'@example.test','Contracted selection fixture',u::text,'pro','[]');
  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
    VALUES(a,m,repeat('e',64),repeat('s',64),clock_timestamp()+interval '1 hour',3);
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,
    connection_method,jumia_authorization_id,last_sync_at,sync_error,sync_config)
  VALUES(i,m,'jumia',shop::text,'market-ng','NG',true,'self_authorization',a,NULL,'unchanged',
    '{"orders":true,"stock":false,"not_projected":true}');
  scope:=jsonb_build_object('merchantId',m,'integrationId',i,'shopId',shop,'environment','staging',
    'connectionType','self_authorization','authorizationId',a,'grantRevision','3','countryCode','NG','marketplaceKey','market-ng');
  ASSERT jumia_order_private.enroll_native_order_checkpoint(scope,pg_temp.contract_observation(scope),'2004-05-06T07:00:09Z');
  first_lease:=jumia_order_private.open_native_order_window(i,pg_temp.contract_observation(scope),'2004-05-06T07:20:09Z');
  ASSERT pg_temp.contract_attest(scope,first_lease,'[]')->>'status'='ready';
  ASSERT jumia_order_private.finish_work_window(first_lease,'2004-05-06T07:20:09Z');
  old_window:=jumia_order_private.open_native_order_window(i,pg_temp.contract_observation(scope),'2004-05-06T08:00:10Z');
  UPDATE jumia_order_private.lease SET state='failed' WHERE id=old_window;
  old_lease:=jumia_order_private.renew_native_order_window(old_window,old_window,pg_temp.contract_observation(scope));
  ASSERT old_lease<>old_window,'fixture needs two distinct predecessor IDs';
  SELECT jsonb_agg(jsonb_build_object('orderId','fixture-'||n,'updatedAt','2004-05-06T07:50:09Z',
    'listingFingerprint','v1:sha256:'||repeat('a',64),'totalItems',128) ORDER BY n)
    INTO members FROM generate_series(1,79) s(n);
  ASSERT pg_temp.contract_attest(scope,old_lease,members)->>'reason'='item_budget';
  RETURN jsonb_build_object('scope',scope,'window',old_window,'lease',old_lease,'first',first_lease,
    'observation',pg_temp.contract_observation(scope),'unused',pg_temp.contract_observation(scope));
END $$;

\if :{?contract_prepare_sessions}
SELECT pg_temp.contract_seed();
COMMIT;
\else
DO $test$
DECLARE seeded jsonb:=pg_temp.contract_seed(); scope jsonb:=seeded->'scope';
  target uuid:=(seeded->>'window')::uuid; predecessor uuid:=(seeded->>'lease')::uuid;
  proof uuid:=(seeded->>'observation')::uuid; integration uuid:=(scope->>'integrationId')::uuid;
  contracted jsonb; successor uuid; proc oid;
BEGIN
  proc:=to_regprocedure('jumia_order_private.contract_native_order_selection(uuid,uuid,uuid)');
  ASSERT proc IS NOT NULL,'native contraction cannot issue an atomic, bounded traversal selection';
  -- A nonequivalent session timezone must not change the rendered bounds.
  PERFORM set_config('timezone','Pacific/Kiritimati',true);
  contracted:=jumia_order_private.contract_native_order_selection(target,predecessor,proof);
  successor:=(contracted->>'leaseId')::uuid;
  ASSERT successor IS NOT NULL AND successor NOT IN (target,predecessor);
  ASSERT contracted=jsonb_build_object('windowId',successor,'leaseId',successor,'credentialVersion','3',
    'priorCursor','2004-05-06T07:20:09Z','updatedAfter','2004-05-06T07:10:09Z','checkpoint','2004-05-06T07:40:09Z',
    'expiresAt',(SELECT o.evidence->'expiresAt' FROM jumia_operational_private.observation o WHERE id=proof),
    'environment','staging','row',jsonb_build_object('id',integration,'merchant_id',scope->>'merchantId',
      'shop_id',scope->>'shopId','country_code','NG','marketplace_key','market-ng',
      'connection_method','self_authorization','jumia_authorization_id',scope->>'authorizationId',
      'sync_config','{"orders":true,"stock":false}'::jsonb,'platform','jumia','is_active',true)),
    'contract did not issue the exact shorter bounded selection';
  ASSERT (SELECT w.active_lease_id=predecessor AND w.superseded_by=successor AND l.state='failed'
    FROM jumia_order_private.work_window w JOIN jumia_order_private.lease l ON l.id=w.active_lease_id WHERE w.id=target);
  ASSERT (SELECT u.lease_id=successor FROM jumia_order_private.native_observation_use u WHERE u.observation_id=proof);
  ASSERT (SELECT completed_cursor='2004-05-06T07:20:09Z' AND completed_lease_id=(seeded->>'first')::uuid
    FROM jumia_order_private.native_checkpoint WHERE integration_id=integration), 'contract advanced without a finish';
  ASSERT jumia_order_private.contract_native_order_selection(target,predecessor,pg_temp.contract_observation(scope)) IS NULL;
  ASSERT NOT jumia_order_private.finish_work_window(successor,'2004-05-06T07:40:09Z'), 'inherited terminal proof';
  PERFORM set_config('timezone','UTC',true);
  ASSERT pg_temp.contract_attest(scope,successor,'[]')->>'status'='ready';
  ASSERT NOT jumia_order_private.finish_work_window(successor,'2004-05-06T08:00:10Z');
  ASSERT jumia_order_private.finish_work_window(successor,'2004-05-06T07:40:09Z');
  ASSERT (SELECT completed_cursor='2004-05-06T07:40:09Z' AND completed_lease_id=successor
    FROM jumia_order_private.native_checkpoint WHERE integration_id=integration);
  ASSERT (SELECT last_sync_at IS NULL AND sync_error='unchanged' FROM public.marketplace_integrations WHERE id=integration);
  ASSERT (SELECT NOT p.prosecdef AND NOT EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
    WHERE acl.grantee<>p.proowner AND acl.privilege_type='EXECUTE') FROM pg_proc p WHERE p.oid=proc),
    'receipt acquired a grant or escalates the invoker';
END $test$;
ROLLBACK;
\endif
