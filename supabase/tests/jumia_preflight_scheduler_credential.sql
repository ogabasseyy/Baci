-- Socket-only synthetic credentials and signed claims. No decryption or provider access.
BEGIN;
SET LOCAL TIME ZONE 'UTC';
SET LOCAL request.method TO 'POST';
-- Mirror the global postgres function default (20261030233000) until rollback.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
\ir jumia_preflight_observation_issuance_fixture.inc.sql
CREATE FUNCTION pg_temp.scheduler_credential_claims(
  p_context text,p_target uuid,p_epoch uuid DEFAULT NULL,p_jti uuid DEFAULT gen_random_uuid()
) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('role','jumia_preflight_credential_reader','aud','jumia-preflight-credential',
    'jumia_credential_read_context',p_context,'jumia_credential_read_environment','production',
    'jumia_credential_read_grant_revision','9007199254740993','jumia_credential_read_target',p_target,
    'jti',p_jti,'iat',t,'exp',t+15)
    || CASE WHEN p_epoch IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('jumia_credential_read_epoch',p_epoch) END
  FROM (SELECT floor(extract(epoch FROM clock_timestamp())) t) fixture_clock
$$;
GRANT EXECUTE ON FUNCTION pg_temp.scheduler_credential_claims(text,uuid,uuid,uuid) TO jumia_preflight_credential_reader;
DO $test$
DECLARE
  rpc text:='public.read_jumia_preflight_scheduler_credential(uuid,jsonb)';
  role_name text; mode text; forbidden regprocedure;
  u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); a uuid:=gen_random_uuid();
  g uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
  b uuid; e uuid; r uuid; obs uuid; other_obs uuid; claim_token uuid; jwt_id uuid:=gen_random_uuid();
  ticket jsonb; jwt jsonb; claim jsonb; bad jsonb; expected jsonb; expected_claim jsonb;
  lease timestamptz:=clock_timestamp()+interval '1 hour';
  proof_older_expiry timestamptz; near_cutoff timestamptz;
  saved_state jsonb; rejected_envelope text;
  envelope text:='{"v":2,"iv":"AAAAAAAAAAAAAAAA","tag":"AAAAAAAAAAAAAAAAAAAAAA","data":"ZmFrZS1zeW50aGV0aWMtbm90LWEtYmVhcmVy"}';
  cipher text:=rtrim(translate(encode(convert_to(envelope,'UTF8'),'base64'),E'+/\n','-_'),'=');
BEGIN
  ASSERT to_regprocedure(rpc) IS NOT NULL,'exact scheduler credential RPC is missing';
  FOR role_name IN SELECT unnest(ARRAY['anon','authenticated','service_role','authenticator',
    'jumia_preflight_worker','jumia_quota_reserver','jumia_credential_loader','jumia_preflight_proof_writer',
    'jumia_preflight_credential_reader']) LOOP
    ASSERT has_function_privilege(role_name,rpc,'EXECUTE')=(role_name='jumia_preflight_credential_reader'),
      role_name||' unexpected reader execution privilege';
    ASSERT NOT has_table_privilege(role_name,'jumia_pf.scheduler_credential_read','SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),
      role_name||' has private receipt privileges';
  END LOOP;
  ASSERT (SELECT NOT (rolcanlogin OR rolinherit OR rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication)
    FROM pg_roles WHERE rolname='jumia_preflight_credential_reader'),'dedicated least-privilege role';
  -- A restricted role creator may retain ADMIN metadata without SET or INHERIT.
  ASSERT (SELECT count(*)=1 AND bool_and(member='authenticator'::regrole AND set_option AND NOT inherit_option AND NOT admin_option)
    FROM pg_auth_members WHERE roleid='jumia_preflight_credential_reader'::regrole
    AND NOT (member='postgres'::regrole AND grantor IS NOT DISTINCT FROM to_regrole('supabase_admin')
      AND admin_option AND NOT inherit_option AND NOT set_option)), 'authenticator is the only runtime member';
  ASSERT NOT has_column_privilege('jumia_preflight_credential_reader','public.jumia_authorizations',
    'credential_ciphertext','SELECT'),'no direct ciphertext';
  ASSERT NOT has_schema_privilege('jumia_preflight_credential_reader','jumia_pf','USAGE'),'no private schema entry';
  FOR forbidden IN SELECT to_regprocedure(name) FROM unnest(ARRAY[
    'public.begin_jumia_preflight_shops_observation(text,uuid)','public.record_jumia_preflight_shops_observation(uuid)',
    'public.stamp_jumia_preflight_proof(uuid)','public.read_jumia_preflight_proof_candidate(text)',
    'public.claim_jumia_export_preflight(text)','public.finish_jumia_export_preflight(jsonb,jsonb)',
    'public.resolve_jumia_preflight_claim_scope(jsonb)','public.reserve_jumia_request_slot()',
    'public.load_jumia_authorization_credentials(uuid,uuid)']) name LOOP
    ASSERT forbidden IS NULL OR NOT has_function_privilege('jumia_preflight_credential_reader',forbidden,'EXECUTE'),
      'reader may not invoke '||forbidden::text;
  END LOOP;

  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
      'scheduler-credential@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,'scheduler-credential@example.test','Scheduler credential fixture','scheduler-credential','pro','[]');
  INSERT INTO public.categories(id,merchant_id,name,slug,is_active) VALUES(c,m,'Gaming','gaming',true);
  INSERT INTO public.products(id,merchant_id,name,description,price,status,sku,stock,stock_quantity,
    manage_stock,has_variants,category,category_id,images)
    VALUES(p,m,'Controller','Controller',12000,'active','OBSERVATION-ISSUANCE',5,5,true,false,'Gaming',c,'[]');
  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
    VALUES(a,m,repeat('d',64),cipher,lease,9007199254740993);
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
    is_active,connection_method,jumia_authorization_id)
    VALUES(g,m,'jumia','issuing-shop','issuing-business','NG',true,'self_authorization',a);
  SET LOCAL app.audit_actor_user_id TO DEFAULT;
  expected:=jsonb_build_object('credentialCiphertext',cipher,'merchantId',m,'clientKeyHash',repeat('d',64),'tokenExpiresAt',lease);

  FOR mode IN SELECT unnest(ARRAY['legacy','malformed','duplicate-key','escaped-duplicate-key']) LOOP
    BEGIN
      rejected_envelope:=CASE mode
        WHEN 'legacy' THEN replace(envelope,'"v":2','"v":1')
        WHEN 'duplicate-key' THEN replace(envelope,'"v":2','"v":1,"v":2')
        WHEN 'escaped-duplicate-key' THEN replace(envelope,'"v":2',$json$"\u0076":1,"v":2$json$)
        ELSE repeat('x',64) END;
      UPDATE public.jumia_authorizations SET credential_ciphertext=
        rtrim(translate(encode(convert_to(rejected_envelope,'UTF8'),'base64'),E'+/\n','-_'),'=') WHERE id=a;
      SET LOCAL SESSION AUTHORIZATION authenticator;
      SET LOCAL ROLE jumia_preflight_proof_writer;
      PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-enrollment',gen_random_uuid(),g),true);
      ticket:=public.begin_jumia_preflight_shops_observation('production',g);
      ASSERT ticket->>'kind'='enrollment';
      obs:=(ticket->>'observationId')::uuid;
      SET LOCAL ROLE jumia_preflight_credential_reader;
      PERFORM set_config('request.jwt.claims',pg_temp.scheduler_credential_claims('observation',obs)::text,true);
      ASSERT public.read_jumia_preflight_scheduler_credential(obs,NULL) IS NULL,mode||' ciphertext fails closed';
      RESET SESSION AUTHORIZATION;
      ASSERT NOT EXISTS (SELECT FROM jumia_pf.scheduler_credential_read rd WHERE rd.target=obs),'bad envelope does not spend';
      RAISE SQLSTATE 'P5001';
    EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  END LOOP;

  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-enrollment',gen_random_uuid(),g),true);
  ticket:=public.begin_jumia_preflight_shops_observation('production',g);
  ASSERT ticket->>'kind'='enrollment','actual enrollment ticket';
  obs:=(ticket->>'observationId')::uuid;
  RESET SESSION AUTHORIZATION;
  jwt:=pg_temp.scheduler_credential_claims('observation',obs,NULL,jwt_id);
  SET LOCAL ROLE jumia_preflight_credential_reader;
  PERFORM set_config('request.jwt.claims',jwt::text,true);
  ASSERT public.read_jumia_preflight_scheduler_credential(obs,NULL) IS NULL,'session user must be authenticator';
  RESET ROLE;

  -- These simulate existing invalidation writers, not a permission granted to the reader.
  FOR mode IN SELECT unnest(ARRAY['grant-write','integration-write','unapproved','recorded','expired']) LOOP
    BEGIN
      CASE mode
        WHEN 'grant-write' THEN UPDATE public.jumia_authorizations SET token_expires_at=lease WHERE id=a;
        WHEN 'integration-write' THEN UPDATE public.marketplace_integrations SET is_active=true WHERE id=g;
        WHEN 'unapproved' THEN UPDATE public.merchants SET plan_expires_at=clock_timestamp() WHERE id=m;
        WHEN 'recorded' THEN UPDATE jumia_pf.shops_observation SET state='recorded' WHERE id=obs;
        WHEN 'expired' THEN
          ALTER TABLE jumia_pf.shops_observation DISABLE TRIGGER freeze_shops_observation;
          UPDATE jumia_pf.shops_observation SET opened_at=statement_timestamp()-interval '1 minute',
            expires_at=statement_timestamp()-interval '30 seconds' WHERE id=obs;
      END CASE;
      SET LOCAL SESSION AUTHORIZATION authenticator;
      SET LOCAL ROLE jumia_preflight_credential_reader;
      PERFORM set_config('request.jwt.claims',jwt::text,true);
      ASSERT public.read_jumia_preflight_scheduler_credential(obs,NULL) IS NULL,mode||' denies enrollment';
      RESET SESSION AUTHORIZATION;
      RAISE SQLSTATE 'P5001';
    EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  END LOOP;

  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_credential_reader;
  FOR mode IN SELECT unnest(ARRAY['role','aud','jumia_credential_read_context','jumia_credential_read_environment',
    'jumia_credential_read_grant_revision','jumia_credential_read_target','jumia_credential_read_epoch','iat','exp','jti']) LOOP
    bad:=jwt||jsonb_build_object(mode,CASE mode
      WHEN 'jumia_credential_read_environment' THEN to_jsonb('staging'::text)
      WHEN 'jumia_credential_read_grant_revision' THEN to_jsonb('9007199254740992'::text)
      WHEN 'jumia_credential_read_target' THEN to_jsonb(gen_random_uuid())
      WHEN 'jumia_credential_read_epoch' THEN to_jsonb(gen_random_uuid())
      WHEN 'iat' THEN to_jsonb((jwt->>'iat')::numeric+0.5)
      WHEN 'exp' THEN to_jsonb((jwt->>'iat')::bigint+16)
      ELSE to_jsonb('wrong'::text) END);
    PERFORM set_config('request.jwt.claims',bad::text,true);
    ASSERT public.read_jumia_preflight_scheduler_credential(obs,NULL) IS NULL,mode||' exact signed claims';
  END LOOP;
  PERFORM set_config('request.jwt.claims',jwt::text,true);
  ASSERT public.read_jumia_preflight_scheduler_credential(NULL,NULL) IS NULL,'missing target';
  ASSERT public.read_jumia_preflight_scheduler_credential(obs,'{}') IS NULL,'dual targets';
  ASSERT public.read_jumia_preflight_scheduler_credential(g,NULL) IS NULL,'integration ID is not an observation';
  PERFORM set_config('request.headers','{"prefer":"return=representation, tx=rollback"}',true);
  ASSERT public.read_jumia_preflight_scheduler_credential(obs,NULL) IS NULL,'reject a rollback preference';
  PERFORM set_config('request.headers','{"Prefer":"Tx  = commit"}',true);
  ASSERT public.read_jumia_preflight_scheduler_credential(obs,NULL) IS NULL,'reject a transaction override';
  PERFORM set_config('request.headers','{"prefer":"return=representation"}',true);
  PERFORM set_config('request.method','',true);
  ASSERT public.read_jumia_preflight_scheduler_credential(obs,NULL) IS NULL,'missing HTTP method cannot consume credentials';
  PERFORM set_config('request.method','GET',true);
  ASSERT public.read_jumia_preflight_scheduler_credential(obs,NULL) IS NULL,'GET cannot consume credentials';
  PERFORM set_config('request.method','POST',true);
  SET LOCAL TIME ZONE 'Africa/Lagos';
  ASSERT public.read_jumia_preflight_scheduler_credential(obs,NULL)=
    (expected||jsonb_build_object('scopeExpiresAt',ticket->'expiresAt')),
    'exact minimal v2 ciphertext projection with the UTC observation expiry';
  ASSERT public.read_jumia_preflight_scheduler_credential(obs,NULL) IS NULL,'same JWT cannot re-read';
  PERFORM set_config('request.jwt.claims',pg_temp.scheduler_credential_claims('observation',obs)::text,true);
  ASSERT public.read_jumia_preflight_scheduler_credential(obs,NULL) IS NULL,'new JTI still cannot re-read the same observation';
  RESET SESSION AUTHORIZATION;
  SET LOCAL TIME ZONE 'UTC';
  ASSERT (SELECT state='pending' FROM jumia_pf.shops_observation WHERE id=obs),'reader never consumes proof ticket';

  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('observe-enrollment',obs),true);
  e:=public.record_jumia_preflight_shops_observation(obs);
  ASSERT e IS NOT NULL,'unchanged proof writer records enrollment';
  RESET SESSION AUTHORIZATION;
  b:=pg_temp.observation_batch(m,g,c,p,clock_timestamp());

  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-accepted-proof',gen_random_uuid(),b),true);
  ticket:=public.begin_jumia_preflight_shops_observation('production',b);
  ASSERT ticket->>'kind'='accepted-proof','actual accepted-proof observation';
  other_obs:=(ticket->>'observationId')::uuid;
  SET LOCAL ROLE jumia_preflight_credential_reader;
  PERFORM set_config('request.jwt.claims',pg_temp.scheduler_credential_claims('observation',other_obs,NULL,jwt_id)::text,true);
  ASSERT public.read_jumia_preflight_scheduler_credential(other_obs,NULL) IS NULL,'JTI cannot be used on a different exact target';
  PERFORM set_config('request.jwt.claims',pg_temp.scheduler_credential_claims('observation',other_obs)::text,true);
  ASSERT public.read_jumia_preflight_scheduler_credential(other_obs,NULL)=
    (expected||jsonb_build_object('scopeExpiresAt',ticket->'expiresAt')),
    'anchored accepted-proof observation reads once with its own expiry';
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('observe-accepted-proof',other_obs),true);
  r:=public.record_jumia_preflight_shops_observation(other_obs);
  ASSERT r IS NOT NULL AND r<>other_obs,'separate actual proof receipt';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('stamp-receipt',r,b),true);
  ASSERT public.stamp_jumia_preflight_proof(r),'existing proof writer can stamp';
  SET LOCAL ROLE jumia_preflight_worker;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('role','jumia_preflight_worker',
    'jumia_preflight_context','server-duplicate-preflight','iat',floor(extract(epoch FROM clock_timestamp())),
    'exp',floor(extract(epoch FROM clock_timestamp()))+15,'jti',gen_random_uuid())::text,true);
  claim:=public.claim_jumia_export_preflight('production');
  ASSERT claim->>'batchId'=b::text,'actual worker claim';
  claim_token:=(claim->>'claimToken')::uuid;
  expected_claim:=expected||jsonb_build_object('scopeExpiresAt',claim->'deadline');
  RESET SESSION AUTHORIZATION;
  SELECT jumia_pf.snapshot((claim->>'itemId')::uuid) INTO saved_state;

  -- Keep the real claim ABI and reserve start close to the traversal limit.
  -- The advertised claim deadline and raw token lease both outlive this cutoff.
  BEGIN
    near_cutoff:=(claim->>'deadline')::timestamptz-interval '60 seconds';
    ASSERT clock_timestamp()<near_cutoff AND near_cutoff<(claim->>'deadline')::timestamptz AND near_cutoff<lease;
    UPDATE jumia_pf.reservation SET started=near_cutoff-interval '48 hours' WHERE item_id=(claim->>'itemId')::uuid;
    ASSERT jumia_pf.snapshot((claim->>'itemId')::uuid)=saved_state,'stored reservation age does not change the claim ABI';
    SET LOCAL SESSION AUTHORIZATION authenticator;
    SET LOCAL ROLE jumia_preflight_credential_reader;
    PERFORM set_config('request.jwt.claims',pg_temp.scheduler_credential_claims('claim',claim_token,e)::text,true);
    ASSERT public.read_jumia_preflight_scheduler_credential(NULL,claim)=
      (expected||jsonb_build_object('scopeExpiresAt',near_cutoff)),
      'near-cutoff read returns the earlier traversal limit without changing the token lease';
    RESET SESSION AUTHORIZATION;
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;

  FOR mode IN SELECT unnest(ARRAY['detached','expired-claim','expired-traversal','completed','unapproved',
      'invalidated','invalidated-destination']) LOOP
    BEGIN
      CASE mode
        WHEN 'detached' THEN
          ALTER TABLE jumia_pf.batch_connection_epoch DISABLE TRIGGER freeze_batch_connection_epoch;
          DELETE FROM jumia_pf.batch_connection_epoch WHERE batch_id=b;
        WHEN 'expired-claim' THEN UPDATE public.jumia_product_export_batch_items SET preflight_claim_deadline=clock_timestamp()
          WHERE preflight_claim_token=claim_token;
        WHEN 'expired-traversal' THEN UPDATE jumia_pf.reservation SET started=clock_timestamp()-interval '48 hours'
          WHERE item_id=(claim->>'itemId')::uuid;
        WHEN 'completed' THEN UPDATE jumia_pf.reservation SET completed=clock_timestamp() WHERE batch_id=b;
        WHEN 'unapproved' THEN UPDATE public.merchants SET plan_expires_at=clock_timestamp() WHERE id=m;
        WHEN 'invalidated' THEN UPDATE public.jumia_authorizations SET token_expires_at=lease WHERE id=a;
        WHEN 'invalidated-destination' THEN UPDATE jumia_pf.destination SET invalidated=true WHERE batch_id=b;
      END CASE;
      bad:=jumia_pf.snapshot((claim->>'itemId')::uuid);
      SET LOCAL SESSION AUTHORIZATION authenticator;
      SET LOCAL ROLE jumia_preflight_credential_reader;
      PERFORM set_config('request.jwt.claims',pg_temp.scheduler_credential_claims('claim',claim_token,e)::text,true);
      ASSERT public.read_jumia_preflight_scheduler_credential(NULL,bad) IS NULL,mode||' denies even current stored snapshot';
      RESET SESSION AUTHORIZATION;
      RAISE SQLSTATE 'P5001';
    EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  END LOOP;

  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_credential_reader;
  PERFORM set_config('request.jwt.claims',pg_temp.scheduler_credential_claims('claim',claim_token,gen_random_uuid())::text,true);
  ASSERT public.read_jumia_preflight_scheduler_credential(NULL,claim) IS NULL,'claim requires exact accepted epoch';
  PERFORM set_config('request.jwt.claims',pg_temp.scheduler_credential_claims('claim',claim_token,e)::text,true);
  FOR mode IN SELECT unnest(ARRAY['batchId','itemId','merchantId','integrationId','authorizationId','claimToken',
    'generation','deadline','businessClientCode','checkpoint','extra']) LOOP
    ASSERT public.read_jumia_preflight_scheduler_credential(NULL,claim||jsonb_build_object(mode,gen_random_uuid())) IS NULL,
      mode||' exact claim snapshot';
  END LOOP;
  ASSERT public.read_jumia_preflight_scheduler_credential(NULL,claim||jsonb_build_object('padding',repeat('x',524288))) IS NULL;
  ASSERT public.read_jumia_preflight_scheduler_credential(NULL,claim)=expected_claim,
    'exact live claim projects only the minimal fields and earlier claim deadline';
  PERFORM set_config('request.jwt.claims',pg_temp.scheduler_credential_claims('claim',claim_token,e)::text,true);
  ASSERT public.read_jumia_preflight_scheduler_credential(NULL,claim) IS NULL,'fresh JTI cannot re-read same claim';
  RESET SESSION AUTHORIZATION;
  ASSERT jumia_pf.snapshot((claim->>'itemId')::uuid)=saved_state,'reader never transitions claim or checkpoint';
  ASSERT (SELECT count(*)=3 FROM jumia_pf.scheduler_credential_read rd WHERE rd.target IN (obs,other_obs,claim_token)),
    'each authorized target spent exactly one private receipt';

  -- Simulate the immutable receipt window naturally elapsing after a real
  -- claim, without sleeping for 30 seconds in the shared local test runner.
  BEGIN
    DELETE FROM jumia_pf.scheduler_credential_read rd WHERE rd.target=claim_token;
    ALTER TABLE jumia_pf.proof_receipt DISABLE TRIGGER freeze_proof_receipt;
    ALTER TABLE jumia_pf.destination DISABLE TRIGGER freeze_proof_launch;
    UPDATE jumia_pf.proof_receipt SET expires_at=observed_at+interval '1 microsecond'
      WHERE id=r RETURNING expires_at INTO proof_older_expiry;
    UPDATE jumia_pf.destination SET proof_expires_at=proof_older_expiry WHERE batch_id=b;
    ASSERT proof_older_expiry<clock_timestamp();
    SET LOCAL SESSION AUTHORIZATION authenticator;
    SET LOCAL ROLE jumia_preflight_credential_reader;
    PERFORM set_config('request.jwt.claims',pg_temp.scheduler_credential_claims('claim',claim_token,e)::text,true);
    ASSERT public.read_jumia_preflight_scheduler_credential(NULL,claim)=expected_claim,
      'an acquired traversal uses its current scope expiry, not its old observation expiry';
    RESET SESSION AUTHORIZATION;
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
END $test$;

ROLLBACK;
