-- Synthetic 172000 families and 183000 sealed observations, without dispatch.
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
SET LOCAL request.method='POST';

CREATE FUNCTION pg_temp.oauth_order_scope(p_config jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); i uuid:=gen_random_uuid();
  s constant uuid:='a0b00000-c000-4000-8000-d0e0f0000009';
  f uuid:=gen_random_uuid(); e uuid:=gen_random_uuid(); checked_at timestamptz;
  binding bytea:=sha256('synthetic OAuth order binding'::bytea);
  sealed bytea:=sha256('synthetic OAuth order envelope'::bytea);
BEGIN
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',u||'@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,u||'@example.test','OAuth order enrollment fixture',u::text,'pro','[]');
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,
    connection_method,jumia_authorization_id,last_sync_at,sync_error,sync_config)
    VALUES(i,m,'jumia',s::text,'oauth','NG',true,'oauth',NULL,'2004-01-01Z','unchanged legacy error',p_config);
  checked_at:=clock_timestamp();
  INSERT INTO jumia_oauth_private.verified_exchange(
    id,family_id,merchant_id,environment,client_binding,shop_count,sealed_sha256,verified_at,expires_at,token_expires_at
  ) VALUES(e,f,m,'production',binding,1,sha256(sealed),checked_at,checked_at+interval '20 seconds',checked_at+interval '1 hour');
  INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id) VALUES(e,i,s);
  ASSERT jumia_oauth_private.enroll_family(e,m,'production',binding,sealed)=f,'fixture could not enroll a 172000 family';
  RETURN jsonb_build_object('merchantId',m,'integrationId',i,'shopId',s,'environment','production',
    'connectionType','oauth','familyId',f,'grantRevision','1');
END $$;

CREATE FUNCTION pg_temp.oauth_order_observation(p_scope jsonb,p_ttl_ms integer DEFAULT 10000) RETURNS uuid
LANGUAGE plpgsql AS $$
DECLARE permit jsonb:=jumia_operational_private.open_observation(p_scope);
  sampled bigint; p_id uuid:=(permit->>'leaseId')::uuid;
BEGIN
  ASSERT p_id IS NOT NULL,'fixture could not open a 183000 observation';
  -- 183000 enforces that the sealed observation does not predate the precise family revision.
  sampled:=jumia_operational_private.now_ms();
  ASSERT jumia_operational_private.record_observation(jsonb_build_object(
    'leaseId',p_id,'scope',p_scope,'shopId',p_scope->'shopId','orderCountries','["KE","NG"]'::jsonb,
    'stockMarketplace',NULL,'observedAt',sampled,'expiresAt',least((permit->>'expiresAt')::bigint,sampled+p_ttl_ms))),
    'fixture could not seal a two-country 183000 observation';
  RETURN p_id;
END $$;

-- An INSERT that starts inside the proof deadline but finishes after it must
-- be undone. The test-only delay is driven by the real sealed evidence time.
CREATE TEMP SEQUENCE oauth_order_expiry_trigger_entries;
CREATE FUNCTION pg_temp.expire_during_oauth_enrollment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('app.test_expire_oauth_enrollment',true)='on' THEN
    -- nextval survives the exception subtransaction that must undo the INSERT.
    PERFORM nextval('pg_temp.oauth_order_expiry_trigger_entries');
    PERFORM pg_sleep_until(to_timestamp((o.evidence->>'expiresAt')::double precision/1000)+interval '5 milliseconds')
      FROM jumia_operational_private.observation o WHERE o.id=NEW.observation_id;
  END IF;
  RETURN NEW;
END $$;

\if :{?oauth_order_session_setup}
SELECT pg_temp.oauth_order_scope('{}') AS scope \gset
SELECT pg_sleep_for(interval '2 milliseconds');
SELECT jsonb_build_object('scope',:'scope'::jsonb,'proof',pg_temp.oauth_order_observation(:'scope'::jsonb));
COMMIT;
\else
DO $availability$
DECLARE scope jsonb:=pg_temp.oauth_order_scope('{"orders":true}');
  proof uuid;
BEGIN
  PERFORM pg_sleep_for(interval '2 milliseconds');
  proof:=pg_temp.oauth_order_observation(scope);
  ASSERT jumia_operational_private.read_observation(proof,scope)->'orderCountries'='["KE","NG"]'::jsonb;
  IF to_regprocedure('jumia_order_private.record_native_oauth_order_authority(uuid,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'valid two-country OAuth proof has no private enrollment receipt operation';
  END IF;
END $availability$;

CREATE TRIGGER z_test_expire_oauth_enrollment BEFORE INSERT ON jumia_order_private.native_oauth_order_authority
  FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_during_oauth_enrollment();

DO $test$
DECLARE
  scope jsonb:=pg_temp.oauth_order_scope('{"orders":true,"stock":false,"jumia_full_failure":{"retained":true}}');
  disabled_scope jsonb:=pg_temp.oauth_order_scope('{"orders":false}');
  m uuid:=(scope->>'merchantId')::uuid; i uuid:=(scope->>'integrationId')::uuid;
  f uuid:=(scope->>'familyId')::uuid; s uuid:=(scope->>'shopId')::uuid; sibling uuid:=gen_random_uuid();
  proof uuid; second_proof uuid; late uuid; revoked uuid; permit uuid; grant_claim record;
  binding bytea:=sha256('synthetic OAuth order binding'::bytea);
  refresh_envelope bytea:=sha256('separate synthetic refreshed envelope'::bytea);
  original jsonb; original_integration jsonb; original_family jsonb; original_observation jsonb;
  original_quota jsonb; original_slots bigint; role_name text; proc oid;
BEGIN
  proc:='jumia_order_private.record_native_oauth_order_authority(uuid,jsonb)'::regprocedure;
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_order_scheduler',
    'jumia_quota_reserver','jumia_credential_loader','jumia_preflight_worker','jumia_preflight_proof_writer',
    'jumia_preflight_credential_reader'] LOOP
    ASSERT NOT has_schema_privilege(role_name,'jumia_order_private','USAGE,CREATE'),'schema exposed to '||role_name;
    ASSERT NOT has_function_privilege(role_name,proc,'EXECUTE'),'enrollment callable by '||role_name;
    ASSERT NOT has_table_privilege(role_name,'jumia_order_private.native_oauth_order_authority',
      'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),'receipt exposed to '||role_name;
  END LOOP;
  ASSERT (SELECT NOT prosecdef FROM pg_proc WHERE oid=proc),'enrollment is not invoker-only';
  ASSERT NOT EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
    WHERE p.oid=proc AND acl.grantee=0 AND acl.privilege_type='EXECUTE'),'enrollment callable by PUBLIC';
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid='jumia_order_private.native_oauth_order_authority'::regclass);

  PERFORM pg_sleep_for(interval '2 milliseconds');
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(pg_temp.oauth_order_observation(disabled_scope),disabled_scope),
    'disabled orders were enrolled despite current operational proof';
  permit:=(jumia_operational_private.open_observation(scope)->>'leaseId')::uuid;
  ASSERT permit IS NOT NULL;
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(permit,scope),'unsealed nonce enrolled';
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(gen_random_uuid(),scope),'unknown nonce enrolled';

  late:=pg_temp.oauth_order_observation(scope,1000);
  PERFORM set_config('app.test_expire_oauth_enrollment','on',true);
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(late,scope),'proof expired during INSERT';
  ASSERT (SELECT is_called AND last_value=1 FROM pg_temp.oauth_order_expiry_trigger_entries),
    'late proof never reached the INSERT trigger';
  PERFORM set_config('app.test_expire_oauth_enrollment','off',true);
  ASSERT jumia_operational_private.read_observation(late,scope) IS NULL;
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(late,scope),'expired proof enrolled';
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_order_authority WHERE integration_id=i),
    'late INSERT crossed the proof deadline but leaked a receipt';

  proof:=pg_temp.oauth_order_observation(scope);
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(proof,scope||'{"grantRevision":"2"}');
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(proof,scope||'{"grantRevision":1}');
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(proof,scope||'{"environment":"staging"}');
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(proof,scope||'{"connectionType":"self_authorization"}');
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(proof,scope||'{"orderCountries":["NG"]}');
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(proof,scope||jsonb_build_object('familyId',gen_random_uuid()));
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(proof,scope||jsonb_build_object('merchantId',disabled_scope->'merchantId'));
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(proof,scope||'{"integrationId":"invalid"}');
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(NULL,scope);
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(proof,NULL);

  -- The legacy exact text uniqueness guard allows differently cased historical shop IDs.
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,
    connection_method,jumia_authorization_id,sync_config)
    VALUES(sibling,m,'jumia',upper(s::text),'oauth-other','GH',true,'oauth',NULL,'{"orders":false}');
  ASSERT jumia_operational_private.read_observation(proof,scope) IS NOT NULL;
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(proof,scope),
    'active same-shop sibling across country/case was treated as disjoint';
  UPDATE public.marketplace_integrations SET shop_id='  '||upper(s::text)||'  ' WHERE id=sibling;
  ASSERT jumia_operational_private.read_observation(proof,scope) IS NOT NULL;
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(proof,scope),
    'active padded case-variant sibling was treated as disjoint';
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_order_authority WHERE integration_id=i);
  UPDATE public.marketplace_integrations SET is_active=false WHERE id=sibling;

  -- A same-value physical rewrite revokes a valid proof without changing any scope value.
  revoked:=proof;
  UPDATE public.marketplace_integrations SET sync_error=sync_error WHERE id=i;
  ASSERT jumia_operational_private.read_observation(revoked,scope) IS NULL;
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(revoked,scope);

  proof:=pg_temp.oauth_order_observation(scope,1500);
  SELECT to_jsonb(x) INTO original_integration FROM public.marketplace_integrations x WHERE x.id=i;
  SELECT to_jsonb(x) INTO original_family FROM jumia_oauth_private.family x WHERE x.id=f;
  SELECT to_jsonb(o) INTO original_observation FROM jumia_operational_private.observation o WHERE o.id=proof;
  SELECT to_jsonb(q) INTO original_quota FROM jumia_quota_private.bucket q WHERE singleton;
  SELECT count(*) INTO original_slots FROM jumia_quota_private.slots;
  BEGIN
    ASSERT jumia_order_private.record_native_oauth_order_authority(proof,scope),'valid proof did not insert in transaction';
    RAISE SQLSTATE 'P9009';
  EXCEPTION WHEN SQLSTATE 'P9009' THEN NULL; END;
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_oauth_order_authority WHERE integration_id=i);
  ASSERT jumia_order_private.record_native_oauth_order_authority(proof,scope),'valid proof could not enroll after rollback';
  SELECT to_jsonb(a) INTO original FROM jumia_order_private.native_oauth_order_authority a WHERE a.integration_id=i;
  ASSERT original->'scope'=scope AND original->'order_countries'='["KE","NG"]'::jsonb
    AND original->'observation_id'=to_jsonb(proof)
    AND original->'integration_stamp'=original_observation->'integration_stamp'
    AND original->'grant_stamp'=original_observation->'grant_stamp'
    AND original->'observed_at_ms'=original_observation->'evidence'->'observedAt'
    AND original->'proof_expires_at_ms'=original_observation->'evidence'->'expiresAt',
    'receipt did not retain the exact scope, sealed countries, stamps and proof times';
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(proof,scope),'original observation replay enrolled twice';
  second_proof:=pg_temp.oauth_order_observation(scope);
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(second_proof,scope),'fresh same-scope proof overwrote history';
  ASSERT (SELECT to_jsonb(x)=original_integration FROM public.marketplace_integrations x WHERE x.id=i);
  ASSERT (SELECT to_jsonb(x)=original_family FROM jumia_oauth_private.family x WHERE x.id=f);
  ASSERT (SELECT to_jsonb(o)=original_observation FROM jumia_operational_private.observation o WHERE o.id=proof);
  ASSERT (SELECT to_jsonb(q)=original_quota FROM jumia_quota_private.bucket q WHERE singleton);
  ASSERT (SELECT count(*)=original_slots FROM jumia_quota_private.slots);

  BEGIN
    UPDATE jumia_order_private.native_oauth_order_authority SET order_countries='["GH"]' WHERE integration_id=i;
    RAISE EXCEPTION 'owner update rewrote historical countries';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    DELETE FROM jumia_order_private.native_oauth_order_authority WHERE integration_id=i;
    RAISE EXCEPTION 'owner delete erased historical evidence';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    TRUNCATE jumia_order_private.native_oauth_order_authority;
    RAISE EXCEPTION 'owner truncate erased historical evidence';
  EXCEPTION WHEN check_violation THEN NULL; END;

  PERFORM pg_sleep_until(to_timestamp((original->>'proof_expires_at_ms')::double precision/1000)+interval '5 milliseconds');
  ASSERT jumia_operational_private.read_observation(proof,scope) IS NULL,'expired history was still current proof';
  ASSERT jumia_order_private.open_native_order_window(i,proof,'2004-01-02Z') IS NULL,'expired history opened work';
  -- Use the still-live second observation to distinguish expiry from revocation.
  ASSERT jumia_operational_private.read_observation(second_proof,scope) IS NOT NULL;
  SELECT * INTO STRICT grant_claim FROM jumia_oauth_private.claim_refresh(
    f,m,'production',binding,i,s,1,clock_timestamp()+interval '15 seconds');
  ASSERT jumia_operational_private.read_observation(second_proof,scope) IS NULL,'pending refresh did not revoke current proof';
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(second_proof,scope),'revoked proof enrolled';
  INSERT INTO jumia_oauth_private.verified_refresh(claim_id,sealed_sha256,verified_at,token_expires_at)
    VALUES(grant_claim.claim_id,sha256(refresh_envelope),clock_timestamp(),clock_timestamp()+interval '1 hour');
  ASSERT jumia_oauth_private.confirm_refresh(f,m,'production',binding,i,s,1,grant_claim.claim_id,refresh_envelope)=2;
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(proof,scope),'old proof survived revision change';
  PERFORM pg_sleep_for(interval '2 milliseconds');
  second_proof:=pg_temp.oauth_order_observation(scope||'{"grantRevision":"2"}');
  ASSERT NOT jumia_order_private.record_native_oauth_order_authority(second_proof,scope||'{"grantRevision":"2"}'),
    'new revision silently adopted an old enrollment';

  -- Neither history nor newly sealed revision proof enables the existing SA lane.
  ASSERT jumia_order_private.open_native_order_window(i,second_proof,'2004-01-02Z') IS NULL;
  ASSERT (SELECT to_jsonb(a)=original FROM jumia_order_private.native_oauth_order_authority a WHERE a.integration_id=i);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_observation_use WHERE observation_id IN (proof,second_proof));
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.native_checkpoint WHERE integration_id=i);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.work_window WHERE integration_id=i);
  ASSERT NOT EXISTS(SELECT FROM jumia_order_private.lease WHERE integration_id=i);
  ASSERT NOT EXISTS(SELECT FROM public.jumia_orders WHERE merchant_id=m);
  ASSERT NOT EXISTS(SELECT FROM public.orders WHERE merchant_id=m);
END $test$;
ROLLBACK;
\endif
