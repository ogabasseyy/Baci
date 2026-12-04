-- Actual 172000 OAuth family, 183000 sealed proof, and 195000 enrollment.
BEGIN;
SET LOCAL timezone='UTC';
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL request.method='POST';

CREATE FUNCTION pg_temp.oauth_checkpoint_scope(p_config jsonb DEFAULT '{"orders":true}') RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); i uuid:=gen_random_uuid();
  s uuid:=gen_random_uuid(); f uuid:=gen_random_uuid(); e uuid:=gen_random_uuid(); sampled timestamptz;
  binding bytea:=sha256('synthetic checkpoint binding'::bytea);
  envelope bytea:=sha256('synthetic checkpoint envelope'::bytea);
BEGIN
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',u||'@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,u||'@example.test','OAuth checkpoint fixture',u::text,'pro','[]');
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,
    connection_method,jumia_authorization_id,last_sync_at,sync_error,sync_config)
    VALUES(i,m,'jumia',s::text,'oauth','NG',true,'oauth',NULL,'2099-01-01Z','keep legacy marker',p_config);
  sampled:=clock_timestamp();
  INSERT INTO jumia_oauth_private.verified_exchange(id,family_id,merchant_id,environment,client_binding,shop_count,
    sealed_sha256,verified_at,expires_at,token_expires_at)
    VALUES(e,f,m,'production',binding,1,sha256(envelope),sampled,sampled+interval '20 seconds',sampled+interval '1 hour');
  INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id) VALUES(e,i,s);
  ASSERT jumia_oauth_private.enroll_family(e,m,'production',binding,envelope)=f;
  RETURN jsonb_build_object('merchantId',m,'integrationId',i,'shopId',s,'environment','production',
    'connectionType','oauth','familyId',f,'grantRevision','1');
END $$;

CREATE FUNCTION pg_temp.oauth_checkpoint_proof(
  p_scope jsonb,p_countries jsonb DEFAULT '["KE","NG"]',p_ttl_ms bigint DEFAULT 10000
) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE permit jsonb:=jumia_operational_private.open_observation(p_scope);
  pid uuid:=(permit->>'leaseId')::uuid; sampled bigint;
BEGIN
  ASSERT pid IS NOT NULL,'fixture could not open an exact 183000 nonce';
  PERFORM pg_sleep_for(interval '2 milliseconds');
  sampled:=jumia_operational_private.now_ms();
  ASSERT jumia_operational_private.record_observation(jsonb_build_object(
    'leaseId',pid,'scope',p_scope,'shopId',p_scope->'shopId','orderCountries',p_countries,
    'stockMarketplace',NULL,'observedAt',sampled,'expiresAt',least((permit->>'expiresAt')::bigint,sampled+p_ttl_ms))),
    'fixture could not seal an exact 183000 proof';
  RETURN pid;
END $$;

\if :{?oauth_checkpoint_session_setup}
SELECT pg_temp.oauth_checkpoint_scope() AS scope \gset
SELECT pg_temp.oauth_checkpoint_proof(:'scope'::jsonb) AS history \gset
SELECT jumia_order_private.record_native_oauth_order_authority(:'history',:'scope'::jsonb) AS enrolled \gset
\if :enrolled
\else
DO $$ BEGIN RAISE EXCEPTION 'concurrency fixture did not enroll historical authority'; END $$;
\endif
SELECT jsonb_build_object('scope',:'scope'::jsonb,'history',:'history'::uuid,
  'first',pg_temp.oauth_checkpoint_proof(:'scope'::jsonb),'second',pg_temp.oauth_checkpoint_proof(:'scope'::jsonb));
COMMIT;
\else
DO $availability$
DECLARE scope jsonb:=pg_temp.oauth_checkpoint_scope();
  history uuid:=pg_temp.oauth_checkpoint_proof(scope); proof uuid:=pg_temp.oauth_checkpoint_proof(scope);
BEGIN
  ASSERT jumia_order_private.record_native_oauth_order_authority(history,scope);
  ASSERT jumia_operational_private.read_observation(proof,scope)->'orderCountries'='["KE","NG"]'::jsonb;
  IF to_regprocedure('jumia_order_private.read_native_oauth_order_observation(uuid,jsonb)') IS NULL
    OR to_regprocedure('jumia_order_private.enroll_native_oauth_order_checkpoint(jsonb,uuid,timestamptz)') IS NULL THEN
    RAISE EXCEPTION 'fresh exact two-country OAuth proof cannot bootstrap an independent native order checkpoint';
  END IF;
END $availability$;

CREATE TEMP SEQUENCE oauth_checkpoint_expiry_trigger_entries;
CREATE TEMP SEQUENCE oauth_checkpoint_plan_trigger_entries;
CREATE FUNCTION pg_temp.expire_during_oauth_checkpoint() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE m uuid; plan_deadline timestamptz; proof_deadline timestamptz;
BEGIN
  IF current_setting('app.test_expire_oauth_checkpoint',true)='on' THEN
    PERFORM nextval('pg_temp.oauth_checkpoint_expiry_trigger_entries');
    ASSERT EXISTS(SELECT FROM jumia_order_private.native_observation_use
      WHERE observation_id=NEW.enrollment_observation_id),'fixture did not reach checkpoint insert after nonce consumption';
    PERFORM pg_sleep_until(to_timestamp((o.evidence->>'expiresAt')::double precision/1000)+interval '5 milliseconds')
      FROM jumia_operational_private.observation o WHERE o.id=NEW.enrollment_observation_id;
  ELSIF current_setting('app.test_expire_oauth_checkpoint',true)='plan' THEN
    m:=(NEW.scope->>'merchantId')::uuid;
    SELECT x.plan_expires_at INTO STRICT plan_deadline FROM public.merchants x WHERE x.id=m;
    SELECT to_timestamp((o.evidence->>'expiresAt')::double precision/1000) INTO STRICT proof_deadline
      FROM jumia_operational_private.observation o WHERE o.id=NEW.enrollment_observation_id;
    ASSERT EXISTS(SELECT FROM jumia_order_private.native_observation_use
      WHERE observation_id=NEW.enrollment_observation_id),'fixture did not reach plan expiry after nonce insertion';
    ASSERT EXISTS(SELECT FROM jumia_order_private.native_checkpoint c WHERE c.integration_id=NEW.integration_id),
      'fixture did not reach plan expiry after checkpoint insertion';
    ASSERT private.merchant_has_marketplace_sync_v1(m,clock_timestamp()) AND plan_deadline<proof_deadline,
      'fixture plan was not live at checkpoint insert or did not expire before sealed proof';
    PERFORM nextval('pg_temp.oauth_checkpoint_plan_trigger_entries');
    PERFORM pg_sleep_until(plan_deadline+interval '5 milliseconds');
    ASSERT NOT private.merchant_has_marketplace_sync_v1(m,clock_timestamp()) AND clock_timestamp()<proof_deadline,
      'fixture did not cross only the entitlement deadline';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER z_test_expire_oauth_checkpoint AFTER INSERT ON jumia_order_private.native_checkpoint
  FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_during_oauth_checkpoint();

CREATE FUNCTION pg_temp.oauth_checkpoint_enrolled_scope() RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE scope jsonb:=pg_temp.oauth_checkpoint_scope();
BEGIN
  ASSERT jumia_order_private.record_native_oauth_order_authority(pg_temp.oauth_checkpoint_proof(scope),scope);
  RETURN scope;
END $$;

DO $plan_expiry$
DECLARE scope jsonb:=pg_temp.oauth_checkpoint_enrolled_scope();
  proof uuid:=pg_temp.oauth_checkpoint_proof(scope);
  m uuid:=(scope->>'merchantId')::uuid; i uuid:=(scope->>'integrationId')::uuid;
  floor_at constant timestamptz:='2004-01-01T12:34:56Z';
  enrolled boolean;
BEGIN
  UPDATE public.merchants SET plan_expires_at=clock_timestamp()+interval '1 second' WHERE id=m;
  ASSERT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(proof,scope));
  PERFORM set_config('app.test_expire_oauth_checkpoint','plan',true);
  enrolled:=jumia_order_private.enroll_native_oauth_order_checkpoint(scope,proof,floor_at);
  PERFORM set_config('app.test_expire_oauth_checkpoint','off',true);
  ASSERT (SELECT is_called AND last_value=1 FROM pg_temp.oauth_checkpoint_plan_trigger_entries),
    'checkpoint never reached its post-insert plan expiry trigger';
  ASSERT enrolled IS FALSE,'checkpoint consumed still-sealed proof after the merchant plan expired during insertion';
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_observation_use WHERE observation_id=proof);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_checkpoint WHERE integration_id=i);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(proof,scope));
  UPDATE public.merchants SET plan_expires_at=NULL WHERE id=m;
  ASSERT jumia_order_private.enroll_native_oauth_order_checkpoint(scope,proof,floor_at),
    'expiry rollback did not leave the exact nonce reusable after re-entitlement';
END $plan_expiry$;

DO $replacements$
DECLARE
  rewritten jsonb:=pg_temp.oauth_checkpoint_enrolled_scope();
  disabled jsonb:=pg_temp.oauth_checkpoint_enrolled_scope();
  restamped jsonb:=pg_temp.oauth_checkpoint_enrolled_scope();
  unconfirmed jsonb:=pg_temp.oauth_checkpoint_enrolled_scope()||'{"grantRevision":"2"}';
  rebound jsonb:=pg_temp.oauth_checkpoint_enrolled_scope();
  e uuid:=gen_random_uuid(); replacement uuid:=gen_random_uuid(); fresh uuid; sampled timestamptz;
  m uuid:=(rebound->>'merchantId')::uuid; i uuid:=(rebound->>'integrationId')::uuid; s uuid:=(rebound->>'shopId')::uuid;
  binding bytea:=sha256('synthetic checkpoint binding'::bytea);
  envelope bytea:=sha256('synthetic checkpoint envelope'::bytea);
BEGIN
  -- Use separate sources: even rolling back a write to a row created in this
  -- transaction can change its physical cmin stamp in the current session.
  UPDATE public.marketplace_integrations SET sync_error=sync_error WHERE id=(rewritten->>'integrationId')::uuid;
  fresh:=pg_temp.oauth_checkpoint_proof(rewritten);
  ASSERT jumia_operational_private.read_observation(fresh,rewritten) IS NOT NULL;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(fresh,rewritten));

  UPDATE public.marketplace_integrations SET sync_config='{"orders":false}' WHERE id=(disabled->>'integrationId')::uuid;
  fresh:=pg_temp.oauth_checkpoint_proof(disabled);
  ASSERT jumia_operational_private.read_observation(fresh,disabled) IS NOT NULL;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(fresh,disabled));

  UPDATE jumia_oauth_private.family SET revision=revision WHERE id=(restamped->>'familyId')::uuid;
  fresh:=pg_temp.oauth_checkpoint_proof(restamped);
  ASSERT jumia_operational_private.read_observation(fresh,restamped) IS NOT NULL;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(fresh,restamped));

  UPDATE jumia_oauth_private.family SET revision=2,revision_at=clock_timestamp() WHERE id=(unconfirmed->>'familyId')::uuid;
  fresh:=pg_temp.oauth_checkpoint_proof(unconfirmed);
  ASSERT jumia_operational_private.read_observation(fresh,unconfirmed) IS NOT NULL;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(fresh,unconfirmed)),
    'higher revision without 172000 confirmed refresh was trusted';

  -- Owner-only fixture handover, followed by a real 172000 enrollment with
  -- the same synthetic sealed bytes. Byte equality never preserves identity.
  DELETE FROM jumia_oauth_private.membership WHERE integration_id=i;
  sampled:=clock_timestamp();
  INSERT INTO jumia_oauth_private.verified_exchange(id,family_id,merchant_id,environment,client_binding,shop_count,
    sealed_sha256,verified_at,expires_at,token_expires_at)
    VALUES(e,replacement,m,'production',binding,1,sha256(envelope),sampled,sampled+interval '20 seconds',sampled+interval '1 hour');
  INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id) VALUES(e,i,s);
  ASSERT jumia_oauth_private.enroll_family(e,m,'production',binding,envelope)=replacement;
  rebound:=rebound||jsonb_build_object('familyId',replacement);
  fresh:=pg_temp.oauth_checkpoint_proof(rebound);
  ASSERT jumia_operational_private.read_observation(fresh,rebound) IS NOT NULL;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(fresh,rebound)),
    'new family with the same byte envelope incorrectly inherited native evidence';
END $replacements$;

DO $test$
DECLARE
  scope jsonb:=pg_temp.oauth_checkpoint_scope();
  other jsonb:=pg_temp.oauth_checkpoint_scope();
  m uuid:=(scope->>'merchantId')::uuid; i uuid:=(scope->>'integrationId')::uuid;
  s uuid:=(scope->>'shopId')::uuid; f uuid:=(scope->>'familyId')::uuid;
  history uuid:=pg_temp.oauth_checkpoint_proof(scope);
  proof uuid:=pg_temp.oauth_checkpoint_proof(scope);
  wrong_countries uuid:=pg_temp.oauth_checkpoint_proof(scope,'["NG"]');
  extra_country uuid:=pg_temp.oauth_checkpoint_proof(scope,'["GH","KE","NG"]');
  used uuid:=pg_temp.oauth_checkpoint_proof(scope);
  unsealed uuid:=(jumia_operational_private.open_observation(scope)->>'leaseId')::uuid;
  legacy_id uuid:=gen_random_uuid(); sibling uuid:=gen_random_uuid();
  floor_at constant timestamptz:='2004-01-01T12:34:56Z';
  late uuid; auth_row jsonb; source_row jsonb; proof_row jsonb; checkpoint_row jsonb; quota_row jsonb;
  fresh_scope jsonb; fresh uuid; claim record; observed record; proc oid; role_name text;
  binding bytea:=sha256('synthetic checkpoint binding'::bytea);
  refreshed bytea:=sha256('synthetic refreshed checkpoint envelope'::bytea);
BEGIN
  FOREACH proc IN ARRAY ARRAY[
    'jumia_order_private.read_native_oauth_order_observation(uuid,jsonb)'::regprocedure::oid,
    'jumia_order_private.enroll_native_oauth_order_checkpoint(jsonb,uuid,timestamptz)'::regprocedure::oid
  ] LOOP
    FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler',
      'jumia_quota_reserver','jumia_credential_loader','jumia_preflight_worker','jumia_preflight_proof_writer',
      'jumia_preflight_credential_reader'] LOOP
      ASSERT NOT has_function_privilege(role_name,proc,'EXECUTE'),'private operation exposed to '||role_name;
    END LOOP;
    ASSERT (SELECT NOT prosecdef FROM pg_proc WHERE oid=proc);
    ASSERT NOT EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
      WHERE p.oid=proc AND acl.grantee=0 AND acl.privilege_type='EXECUTE');
  END LOOP;

  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(proof,scope)),
    'current proof without historical enrollment was treated as native authority';
  ASSERT jumia_order_private.record_native_oauth_order_authority(history,scope);
  SELECT to_jsonb(a) INTO STRICT auth_row FROM jumia_order_private.native_oauth_order_authority a WHERE a.integration_id=i;
  SELECT to_jsonb(x) INTO STRICT source_row FROM public.marketplace_integrations x WHERE x.id=i;
  SELECT to_jsonb(o) INTO STRICT proof_row FROM jumia_operational_private.observation o WHERE o.id=proof;
  SELECT to_jsonb(q) INTO STRICT quota_row FROM jumia_quota_private.bucket q WHERE singleton;

  ASSERT jumia_operational_private.read_observation(history,scope) IS NOT NULL;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(history,scope)),
    'original historical evidence was resold as fresh';
  ASSERT NOT jumia_order_private.enroll_native_oauth_order_checkpoint(scope,history,floor_at);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(unsealed,scope));
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(wrong_countries,scope));
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(extra_country,scope));
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(proof,other));
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(proof,scope||'{"environment":"staging"}'));
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(proof,scope||'{"grantRevision":"01"}'));
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(proof,scope||'{"grantRevision":1}'));
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(proof,scope||'{"integrationId":"no"}'));
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(proof,scope||'{"merchantId":"bad"}'));
  ASSERT NOT jumia_order_private.enroll_native_oauth_order_checkpoint(scope,proof,'infinity');
  ASSERT NOT jumia_order_private.enroll_native_oauth_order_checkpoint(scope,proof,'1969-12-31T23:59:59Z');
  ASSERT NOT jumia_order_private.enroll_native_oauth_order_checkpoint(scope,proof,'2004-01-01T12:34:56.001Z');
  ASSERT NOT jumia_order_private.enroll_native_oauth_order_checkpoint(scope,proof,date_trunc('second',clock_timestamp())+interval '1 day');
  ASSERT jumia_order_private.enroll_native_oauth_order_checkpoint(scope,proof,NULL) IS NOT TRUE;

  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,
    connection_method,sync_config)
    VALUES(sibling,m,'jumia','  '||upper(s::text)||'  ','oauth-other','GH',true,'oauth','{"orders":false}');
  ASSERT jumia_operational_private.read_observation(proof,scope) IS NOT NULL;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(proof,scope)),
    'normalized same-shop sibling did not hold proof';
  ASSERT NOT jumia_order_private.enroll_native_oauth_order_checkpoint(scope,proof,floor_at);
  UPDATE public.marketplace_integrations SET is_active=false WHERE id=sibling;
  ASSERT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(proof,scope));

  -- An expired yet still-open detached legacy lease and a live legacy window
  -- without an open lease are independent holds. Do not adopt either row.
  INSERT INTO jumia_order_private.lease(id,merchant_id,integration_id,authorization_id,environment,shop_id,marketplace_key,
    country_code,revision,integration_xmin,grant_xmin,prior_cursor,prior_config,upper_cursor,opened_at,expires_at,state)
    VALUES(legacy_id,m,i,f,'production',s::text,'legacy-ng','NG',1,'1'::xid,'1'::xid,
      '2004-01-01Z','{}','2004-01-02Z','2004-01-03Z','2004-01-03T00:01:00Z','open');
  ASSERT NOT jumia_order_private.enroll_native_oauth_order_checkpoint(scope,proof,floor_at),
    'unresolved detached legacy lease was ignored';
  UPDATE jumia_order_private.lease SET state='failed' WHERE id=legacy_id;
  INSERT INTO jumia_order_private.work_window(id,integration_id,active_lease_id,lower_cursor)
    VALUES(legacy_id,i,legacy_id,'2004-01-01Z');
  UPDATE jumia_order_private.lease SET work_window_id=legacy_id WHERE id=legacy_id;
  ASSERT NOT jumia_order_private.enroll_native_oauth_order_checkpoint(scope,proof,floor_at),
    'unfinished legacy window was ignored';
  UPDATE jumia_order_private.work_window SET finished_at='2004-01-03Z' WHERE id=legacy_id;

  INSERT INTO jumia_order_private.native_observation_use(observation_id,integration_stamp,grant_stamp)
    SELECT o.id,o.integration_stamp,o.grant_stamp FROM jumia_operational_private.observation o WHERE o.id=used;
  ASSERT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(used,scope)),
    'read-only verification of an already associated exact proof was blocked';
  ASSERT NOT jumia_order_private.enroll_native_oauth_order_checkpoint(scope,used,floor_at),
    'previous native nonce use was overwritten';

  late:=pg_temp.oauth_checkpoint_proof(scope,'["KE","NG"]',850);
  PERFORM set_config('app.test_expire_oauth_checkpoint','on',true);
  ASSERT NOT jumia_order_private.enroll_native_oauth_order_checkpoint(scope,late,floor_at),'enrolled after expiry during INSERT';
  PERFORM set_config('app.test_expire_oauth_checkpoint','off',true);
  ASSERT (SELECT is_called AND last_value=1 FROM pg_temp.oauth_checkpoint_expiry_trigger_entries);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_observation_use WHERE observation_id=late);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_checkpoint WHERE integration_id=i);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(late,scope));

  SELECT * INTO STRICT observed FROM jumia_order_private.read_native_oauth_order_observation(proof,scope);
  ASSERT to_jsonb(observed)=jsonb_build_object('expires_at',to_timestamp((proof_row->'evidence'->>'expiresAt')::double precision/1000),
    'integration_stamp',proof_row->'integration_stamp','grant_stamp',proof_row->'grant_stamp','order_countries','["KE","NG"]'::jsonb),
    'reader exposed other fields or changed sealed evidence';
  ASSERT jumia_order_private.enroll_native_oauth_order_checkpoint(scope,proof,floor_at);
  SELECT to_jsonb(c) INTO STRICT checkpoint_row FROM jumia_order_private.native_checkpoint c WHERE c.integration_id=i;
  ASSERT checkpoint_row->'scope'=scope AND checkpoint_row->'enrollment_observation_id'=to_jsonb(proof)
    AND checkpoint_row->'first_floor'=to_jsonb(floor_at) AND checkpoint_row->'completed_cursor'='null'::jsonb
    AND checkpoint_row->'completed_lease_id'='null'::jsonb;
  ASSERT EXISTS(SELECT FROM jumia_order_private.native_observation_use WHERE observation_id=proof
    AND lease_id IS NULL AND prior_completed_lease_id IS NULL
    AND integration_stamp=observed.integration_stamp AND grant_stamp=observed.grant_stamp);
  ASSERT NOT jumia_order_private.enroll_native_oauth_order_checkpoint(scope,proof,floor_at);
  ASSERT NOT jumia_order_private.enroll_native_oauth_order_checkpoint(scope,pg_temp.oauth_checkpoint_proof(scope),floor_at);

  fresh_scope:=scope||'{"grantRevision":"2"}';

  SELECT * INTO STRICT claim FROM jumia_oauth_private.claim_refresh(
    f,m,'production',binding,i,s,1,clock_timestamp()+interval '15 seconds');
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(proof,scope));
  INSERT INTO jumia_oauth_private.verified_refresh(claim_id,sealed_sha256,verified_at,token_expires_at)
    VALUES(claim.claim_id,sha256(refreshed),clock_timestamp(),clock_timestamp()+interval '1 hour');
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(proof,scope)),
    'verified bytes without confirmed refresh unlocked evidence';
  ASSERT jumia_oauth_private.confirm_refresh(f,m,'production',binding,i,s,1,claim.claim_id,refreshed)=2;
  fresh:=pg_temp.oauth_checkpoint_proof(fresh_scope);
  ASSERT jumia_operational_private.read_observation(fresh,fresh_scope) IS NOT NULL,'183000 denied new proof after confirmed refresh';
  ASSERT EXISTS(SELECT FROM jumia_oauth_private.family ff JOIN jumia_oauth_private.refresh_attempt a
    ON a.family_id=ff.id AND a.revision=1 AND a.confirmed_at=ff.revision_at
    JOIN jumia_oauth_private.verified_refresh r ON r.claim_id=a.claim_id AND r.token_expires_at=ff.token_expires_at
    WHERE ff.id=f),'172000 refresh receipt did not match exact revision';
  ASSERT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(fresh,fresh_scope) o
    WHERE o.order_countries='["KE","NG"]'::jsonb AND o.grant_stamp<>observed.grant_stamp
      AND o.integration_stamp=observed.integration_stamp);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.read_native_oauth_order_observation(proof,scope));
  ASSERT NOT jumia_order_private.enroll_native_oauth_order_checkpoint(fresh_scope,fresh,floor_at);
  ASSERT jumia_order_private.open_native_order_window(i,fresh,'2004-01-02Z') IS NULL;
  ASSERT jumia_order_private.read_native_order_work_hint(i) IS NULL,'existing SA hint treated OAuth checkpoint as actionable';
  ASSERT jumia_order_private.work_scope_live((SELECT l FROM jumia_order_private.lease l WHERE l.id=legacy_id)) IS FALSE;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_observation_use WHERE observation_id=fresh);
  ASSERT (SELECT to_jsonb(c)=checkpoint_row FROM jumia_order_private.native_checkpoint c WHERE c.integration_id=i);
  ASSERT (SELECT to_jsonb(a)=auth_row FROM jumia_order_private.native_oauth_order_authority a WHERE a.integration_id=i);
  ASSERT (SELECT to_jsonb(x)=source_row FROM public.marketplace_integrations x WHERE x.id=i);
  ASSERT (SELECT to_jsonb(o)=proof_row FROM jumia_operational_private.observation o WHERE o.id=proof);
  ASSERT (SELECT to_jsonb(q)=quota_row FROM jumia_quota_private.bucket q WHERE singleton);
  ASSERT (SELECT count(*)=1 FROM jumia_order_private.lease l WHERE l.integration_id=i);
  ASSERT (SELECT count(*)=1 FROM jumia_order_private.work_window w WHERE w.integration_id=i);
  ASSERT NOT EXISTS(SELECT FROM public.jumia_orders WHERE merchant_id=m);
  ASSERT NOT EXISTS(SELECT FROM public.orders WHERE merchant_id=m);
END $test$;

DO $bootstrap_after_refresh$
DECLARE
  enrolled_scope jsonb:=pg_temp.oauth_checkpoint_enrolled_scope();
  m uuid:=(enrolled_scope->>'merchantId')::uuid; i uuid:=(enrolled_scope->>'integrationId')::uuid;
  s uuid:=(enrolled_scope->>'shopId')::uuid; f uuid:=(enrolled_scope->>'familyId')::uuid;
  binding bytea:=sha256('synthetic checkpoint binding'::bytea);
  refreshed bytea:=sha256('synthetic refreshed checkpoint envelope'::bytea);
  current_scope jsonb:=enrolled_scope||'{"grantRevision":"2"}';
  claim record; fresh uuid;
BEGIN
  SELECT * INTO STRICT claim FROM jumia_oauth_private.claim_refresh(
    f,m,'production',binding,i,s,1,clock_timestamp()+interval '15 seconds');
  INSERT INTO jumia_oauth_private.verified_refresh(claim_id,sealed_sha256,verified_at,token_expires_at)
    VALUES(claim.claim_id,sha256(refreshed),clock_timestamp(),clock_timestamp()+interval '1 hour');
  ASSERT jumia_oauth_private.confirm_refresh(f,m,'production',binding,i,s,1,claim.claim_id,refreshed)=2;
  fresh:=pg_temp.oauth_checkpoint_proof(current_scope);
  ASSERT jumia_order_private.enroll_native_oauth_order_checkpoint(current_scope,fresh,'epoch');
  ASSERT EXISTS(SELECT FROM jumia_order_private.native_checkpoint c WHERE c.integration_id=i
    AND c.scope=current_scope AND c.first_floor='epoch' AND c.completed_cursor IS NULL AND c.completed_lease_id IS NULL);
  ASSERT EXISTS(SELECT FROM jumia_order_private.native_oauth_order_authority a WHERE a.integration_id=i AND a.scope=enrolled_scope);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.work_window w WHERE w.integration_id=i);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.lease l WHERE l.integration_id=i);
END $bootstrap_after_refresh$;

ROLLBACK;
\endif
