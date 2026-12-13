-- Synthetic native generations. Replay assertions are always rolled back.
BEGIN;
SET LOCAL timezone='UTC';
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL request.method='POST';

CREATE FUNCTION pg_temp.hint_observation(scope jsonb) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE permit jsonb:=jumia_operational_private.open_observation(scope);
  id uuid:=(permit->>'leaseId')::uuid; sampled bigint:=jumia_operational_private.now_ms();
BEGIN
  ASSERT id IS NOT NULL;
  ASSERT jumia_operational_private.record_observation(jsonb_build_object('leaseId',id,'scope',scope,
    'shopId',scope->'shopId','orderCountries','["NG"]'::jsonb,'stockMarketplace',NULL,
    'observedAt',sampled,'expiresAt',least((permit->>'expiresAt')::bigint,sampled+10000)));
  RETURN id;
END $$;

CREATE FUNCTION pg_temp.hint_seed(p_floor timestamptz) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); a uuid:=gen_random_uuid();
  i uuid:=gen_random_uuid(); shop uuid:=gen_random_uuid(); scope jsonb;
BEGIN
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',u||'@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,u||'@example.test','Native order hint fixture',u::text,'pro','[]');
  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
    VALUES(a,m,repeat('e',64),repeat('s',64),clock_timestamp()+interval '1 hour',3);
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,
    connection_method,jumia_authorization_id,last_sync_at,sync_error,sync_config)
  VALUES(i,m,'jumia',shop::text,'market-ng','NG',true,'self_authorization',a,'2005-06-07T08:09:10Z','unchanged',
    '{"orders":true,"stock":false,"not_projected":true}');
  scope:=jsonb_build_object('merchantId',m,'integrationId',i,'shopId',shop,'environment','staging',
    'connectionType','self_authorization','authorizationId',a,'grantRevision','3','countryCode','NG','marketplaceKey','market-ng');
  ASSERT jumia_order_private.enroll_native_order_checkpoint(scope,pg_temp.hint_observation(scope),p_floor);
  RETURN scope;
END $$;

CREATE FUNCTION pg_temp.hint_attest(scope jsonb,p_lease uuid,p_count integer,p_items integer) RETURNS jsonb
LANGUAGE sql VOLATILE AS $$
  SELECT jumia_order_private.attest_work_window(jsonb_build_object('leaseId',l.id,'credentialVersion','3',
    'priorCursor',l.prior_cursor,'updatedAfter',to_char(w.lower_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'updatedBefore',to_char(l.upper_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'scope',scope-ARRAY['connectionType','grantRevision'],'members',
    (SELECT coalesce(jsonb_agg(jsonb_build_object('orderId','fixture-'||n,
      'updatedAt',to_char(w.lower_cursor,'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'listingFingerprint','v1:sha256:'||repeat('a',64),'totalItems',p_items) ORDER BY n),'[]')
      FROM generate_series(1,p_count) s(n))))
  FROM jumia_order_private.lease l JOIN jumia_order_private.work_window w ON w.id=l.work_window_id WHERE l.id=p_lease;
$$;

DO $test$
DECLARE floor_at constant timestamptz:='2004-05-06T07:00:09Z';
  scope jsonb:=pg_temp.hint_seed(floor_at); i uuid:=(scope->>'integrationId')::uuid;
  first_lease uuid; retained uuid; successor uuid; legacy uuid; hint jsonb; sampled timestamptz;
  recent_scope jsonb; recent_floor timestamptz; proc oid;
BEGIN
  proc:=to_regprocedure('jumia_order_private.read_native_order_work_hint(uuid)');
  ASSERT proc IS NOT NULL,'missing read-only native order work hint';
  ASSERT jumia_order_private.read_native_order_work_hint(gen_random_uuid()) IS NULL;
  ASSERT jumia_order_private.read_native_order_work_hint(NULL) IS NULL;

  PERFORM set_config('timezone','Pacific/Kiritimati',true);
  ASSERT jumia_order_private.read_native_order_work_hint(i)='{"kind":"open","checkpoint":"2004-05-07T07:00:09Z"}',
    'first hint did not cap at the enrolled floor plus one UTC day';
  PERFORM set_config('timezone','UTC',true);
  recent_floor:=date_trunc('second',clock_timestamp())-interval '2 seconds';
  recent_scope:=pg_temp.hint_seed(recent_floor);
  sampled:=date_trunc('second',clock_timestamp());
  hint:=jumia_order_private.read_native_order_work_hint((recent_scope->>'integrationId')::uuid);
  ASSERT hint IS NOT NULL AND hint->>'kind'='open' AND hint->>'checkpoint' ~ 'T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$'
    AND (hint->>'checkpoint')::timestamptz BETWEEN sampled AND date_trunc('second',clock_timestamp()),
    'fresh floor must use a server-sampled UTC second, not a caller or transaction timestamp';

  first_lease:=jumia_order_private.open_native_order_window(i,pg_temp.hint_observation(scope),'2004-05-06T07:20:09Z');
  ASSERT first_lease IS NOT NULL;
  ASSERT jumia_order_private.read_native_order_work_hint(i) IS NULL,'live native lease must hold';
  ASSERT pg_temp.hint_attest(scope,first_lease,0,1)->>'status'='ready';
  ASSERT jumia_order_private.finish_work_window(first_lease,'2004-05-06T07:20:09Z');
  ASSERT (SELECT last_sync_at='2005-06-07T08:09:10Z' AND sync_error='unchanged'
    FROM public.marketplace_integrations WHERE id=i);
  ASSERT jumia_order_private.read_native_order_work_hint(i)='{"kind":"open","checkpoint":"2004-05-07T07:20:09Z"}',
    'post-finish hint did not use the independent completed cursor';
  BEGIN
    UPDATE jumia_order_private.native_checkpoint SET completed_cursor='2004-05-06T07:20:10Z' WHERE integration_id=i;
    ASSERT jumia_order_private.read_native_order_work_hint(i) IS NULL,'mismatched terminal pointer permitted a new window';
    RAISE SQLSTATE 'PZ696';
  EXCEPTION WHEN SQLSTATE 'PZ696' THEN NULL;
  END;
  BEGIN
    legacy:=gen_random_uuid();
    INSERT INTO jumia_order_private.work_window(id,integration_id,active_lease_id,lower_cursor)
      VALUES(legacy,i,legacy,'2004-05-06T07:10:09Z');
    INSERT INTO jumia_order_private.lease(id,merchant_id,integration_id,authorization_id,environment,shop_id,marketplace_key,
      country_code,revision,integration_xmin,grant_xmin,prior_cursor,prior_config,upper_cursor,opened_at,expires_at,state,work_window_id)
      SELECT legacy,merchant_id,integration_id,authorization_id,environment,shop_id,marketplace_key,
        country_code,revision,integration_xmin,grant_xmin,'2004-05-06T07:20:09Z',prior_config,'2004-05-06T08:00:10Z',
        opened_at,expires_at,'failed',legacy FROM jumia_order_private.lease WHERE id=first_lease;
    ASSERT jumia_order_private.read_native_order_work_hint(i) IS NULL,'a retained window without a native use was adopted or ignored';
    RAISE SQLSTATE 'PZ696';
  EXCEPTION WHEN SQLSTATE 'PZ696' THEN NULL;
  END;

  retained:=jumia_order_private.open_native_order_window(i,pg_temp.hint_observation(scope),'2004-05-06T08:00:10Z');
  ASSERT pg_temp.hint_attest(scope,retained,48,1)->>'status'='ready';
  UPDATE jumia_order_private.lease SET expires_at=clock_timestamp()+interval '6 seconds' WHERE id=retained;
  ASSERT jumia_order_private.record_native_order_read_pressure(retained) IS TRUE,'fixture needs real verified pressure';
  ASSERT jumia_order_private.read_native_order_work_hint(i)
    =jsonb_build_object('kind','contract','windowId',retained,'leaseId',retained),'live verified pressure must take precedence';
  UPDATE jumia_order_private.lease SET state='failed' WHERE id=retained;
  ASSERT jumia_order_private.read_native_order_work_hint(i)
    =jsonb_build_object('kind','contract','windowId',retained,'leaseId',retained),'verified pressure must precede renewal';
  BEGIN
    UPDATE jumia_order_private.work_window SET lower_cursor='2004-05-06T07:10:10Z' WHERE id=retained;
    ASSERT jumia_order_private.read_native_order_work_hint(i) IS NULL,'a mismatched native lower fell through to renewal';
    RAISE SQLSTATE 'PZ696';
  EXCEPTION WHEN SQLSTATE 'PZ696' THEN NULL;
  END;
  BEGIN
    UPDATE jumia_order_private.lease SET prior_cursor='2004-05-06T07:20:10Z' WHERE id=retained;
    ASSERT jumia_order_private.read_native_order_work_hint(i) IS NULL,'a mismatched native prior fell through to renewal';
    RAISE SQLSTATE 'PZ696';
  EXCEPTION WHEN SQLSTATE 'PZ696' THEN NULL;
  END;
  BEGIN
    UPDATE jumia_order_private.lease SET opened_at=clock_timestamp()+interval '1 second',
      expires_at=clock_timestamp()+interval '2 seconds' WHERE id=retained;
    ASSERT jumia_order_private.read_native_order_work_hint(i) IS NULL,'future-opened failed lease was treated as renewable';
    RAISE SQLSTATE 'PZ696';
  EXCEPTION WHEN SQLSTATE 'PZ696' THEN NULL;
  END;
  BEGIN
    UPDATE jumia_order_private.work_window SET verified_lease_id=NULL WHERE id=retained;
    ASSERT jumia_order_private.read_native_order_work_hint(i)
      =jsonb_build_object('kind','renew','windowId',retained,'leaseId',retained),'old pressure was not tied to the verification latch';
    RAISE SQLSTATE 'PZ696';
  EXCEPTION WHEN SQLSTATE 'PZ696' THEN NULL;
  END;
  BEGIN
    DELETE FROM jumia_order_private.work_member WHERE window_id=retained AND order_id='fixture-1';
    ASSERT jumia_order_private.read_native_order_work_hint(i)
      =jsonb_build_object('kind','renew','windowId',retained,'leaseId',retained),'stale pressure member count was not rejected';
    RAISE SQLSTATE 'PZ696';
  EXCEPTION WHEN SQLSTATE 'PZ696' THEN NULL;
  END;
  BEGIN
    INSERT INTO jumia_order_private.lease(id,merchant_id,integration_id,authorization_id,environment,shop_id,marketplace_key,
      country_code,revision,integration_xmin,grant_xmin,prior_cursor,prior_config,upper_cursor,opened_at,expires_at)
      SELECT gen_random_uuid(),merchant_id,integration_id,authorization_id,environment,shop_id,marketplace_key,
        country_code,revision,integration_xmin,grant_xmin,prior_cursor,prior_config,upper_cursor,opened_at,expires_at
      FROM jumia_order_private.lease WHERE id=retained;
    ASSERT jumia_order_private.read_native_order_work_hint(i) IS NULL,'a detached legacy lease did not block native inference';
    RAISE SQLSTATE 'PZ696';
  EXCEPTION WHEN SQLSTATE 'PZ696' THEN NULL;
  END;
  BEGIN
    successor:=jumia_order_private.contract_native_order_window(retained,retained,pg_temp.hint_observation(scope));
    ASSERT successor IS NOT NULL;
    UPDATE jumia_order_private.lease SET state='failed',upper_cursor=upper_cursor+interval '1 second' WHERE id=successor;
    ASSERT jumia_order_private.read_native_order_work_hint(i) IS NULL,'an illegal successor was treated as renewable';
    RAISE SQLSTATE 'PZ696';
  EXCEPTION WHEN SQLSTATE 'PZ696' THEN NULL;
  END;

  recent_scope:=pg_temp.hint_seed(floor_at);
  i:=(recent_scope->>'integrationId')::uuid;
  retained:=jumia_order_private.open_native_order_window(i,pg_temp.hint_observation(recent_scope),floor_at+interval '1 second');
  ASSERT pg_temp.hint_attest(recent_scope,retained,79,128)->>'reason'='item_budget';
  UPDATE jumia_order_private.lease SET state='failed' WHERE id=retained;
  ASSERT jumia_order_private.read_native_order_work_hint(i) IS NULL,'irreducible overflow fell through to renewal';
  -- A non-native active window can be present even without a usable active lease.
  BEGIN
    UPDATE jumia_order_private.work_window SET active_lease_id=gen_random_uuid() WHERE id=retained;
    ASSERT jumia_order_private.read_native_order_work_hint(i) IS NULL,'dangling active window became open work';
    RAISE SQLSTATE 'PZ696';
  EXCEPTION WHEN SQLSTATE 'PZ696' THEN NULL;
  END;

  ASSERT (SELECT NOT p.prosecdef AND NOT EXISTS(SELECT FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
    WHERE acl.grantee<>p.proowner AND acl.privilege_type='EXECUTE') FROM pg_proc p WHERE p.oid=proc),
    'advisory hint has an external execute grant or escalates its invoker';
END $test$;
ROLLBACK;
SELECT 'Native order hint: independent cursor, timing, pressure, native binding and owner-only projection';
