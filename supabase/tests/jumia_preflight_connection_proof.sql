-- Disposable, synthetic-only contract. Rolled back even in the CI replay.
BEGIN;
DO $$ BEGIN
  ASSERT to_regprocedure('public.read_jumia_preflight_proof_candidate(text)') IS NOT NULL,
    'missing bounded scheduler-only connection proof reader';
  ASSERT to_regprocedure('public.stamp_jumia_preflight_proof(uuid)') IS NOT NULL,
    'missing scheduler-only connection proof stamp';
END $$;

-- Sequence increments survive a rejected subtransaction. This distinguishes
-- a real post-insert expiry check from an early reject before a wait.
CREATE TEMP SEQUENCE jumia_proof_delay_seen;
-- The invoker trigger runs inside the postgres-owned stamp RPC.
GRANT USAGE ON SEQUENCE pg_temp.jumia_proof_delay_seen TO postgres;
CREATE FUNCTION pg_temp.delay_jumia_proof_stamp() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM nextval('pg_temp.jumia_proof_delay_seen');
  PERFORM pg_sleep_until(NEW.proof_expires_at+interval '1 millisecond');
  RETURN NEW;
END $$;

DO $test$
DECLARE
  u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); a uuid:=gen_random_uuid();
  g uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
  b uuid:=gen_random_uuid(); e uuid:=gen_random_uuid(); receipt_id uuid:=gen_random_uuid();
  extra_receipt uuid:=gen_random_uuid(); candidate jsonb; read_jwt jsonb; stamp_jwt jsonb;
  principal text; observed timestamptz; expiry timestamptz; issued bigint; claim jsonb; test_expiry timestamptz;
BEGIN
  FOREACH principal IN ARRAY ARRAY['anon','authenticated','service_role','authenticator',
      'jumia_quota_reserver','jumia_credential_loader','jumia_preflight_worker','jumia_preflight_proof_writer'] LOOP
    ASSERT NOT has_schema_privilege(principal,'jumia_pf','USAGE');
    ASSERT NOT has_table_privilege(principal,'jumia_pf.connection_epoch','SELECT,INSERT,UPDATE,DELETE');
    ASSERT NOT has_table_privilege(principal,'jumia_pf.proof_receipt','SELECT,INSERT,UPDATE,DELETE');
    ASSERT NOT has_table_privilege(principal,'jumia_pf.destination','SELECT,INSERT,UPDATE,DELETE');
    ASSERT has_function_privilege(principal,'public.read_jumia_preflight_proof_candidate(text)','EXECUTE')
      =(principal='jumia_preflight_proof_writer');
    ASSERT has_function_privilege(principal,'public.stamp_jumia_preflight_proof(uuid)','EXECUTE')
      =(principal='jumia_preflight_proof_writer');
  END LOOP;
  ASSERT pg_has_role('authenticator','jumia_preflight_proof_writer','SET')
    AND NOT pg_has_role('authenticator','jumia_preflight_proof_writer','USAGE');
  ASSERT NOT has_function_privilege('jumia_preflight_proof_writer','public.claim_jumia_export_preflight(text)','EXECUTE');
  ASSERT NOT has_function_privilege('jumia_preflight_proof_writer','public.finish_jumia_export_preflight(jsonb,jsonb)','EXECUTE');
  ASSERT NOT has_any_column_privilege('jumia_preflight_proof_writer','public.jumia_authorizations','SELECT');
  ASSERT NOT has_any_column_privilege('jumia_preflight_proof_writer','public.marketplace_integrations','SELECT');

  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
      'proof@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,'proof@example.test','Proof','proof-fixture','pro','[]');
  INSERT INTO public.categories(id,merchant_id,name,slug,is_active) VALUES(c,m,'Gaming','gaming',true);
  INSERT INTO public.products(id,merchant_id,name,description,price,status,sku,stock,stock_quantity,
    manage_stock,has_variants,category,category_id,images)
    VALUES(p,m,'Controller','Controller',12000,'active','EXACT',5,5,true,false,'Gaming',c,'[]');
  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at)
    VALUES(a,m,repeat('b',64),repeat('x',64),now()+interval '1 hour');
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
    is_active,connection_method,jumia_authorization_id)
    VALUES(g,m,'jumia','proof-shop','proof-business','NG',true,'self_authorization',a);
  INSERT INTO public.jumia_product_export_batches(id,merchant_id,integration_id,jumia_shop_id,business_client_code,
    country_code,selection_id,source_category_id,idempotency_key,request_contract,request_fingerprint,total_items)
    VALUES(b,m,g,'proof-shop','proof-business','NG',gen_random_uuid(),c,b::text,'{}',repeat('a',64),1);
  INSERT INTO public.jumia_product_export_batch_items(batch_id,merchant_id,source_product_id,product_id,
    source_version,parent_sku,seller_sku,jumia_category_code,mapping_intent)
    VALUES(b,m,p,p,private.jumia_product_export_source_version_v1(m,p),'EXACT','EXACT','1900','{}');
    -- Simulate the protected handoff for this direct SQL fixture only.
    INSERT INTO private.jumia_verified_batch_handoffs_v1(batch_id,shop_id,confirmation)
      SELECT x.id,x.jumia_shop_id,jumia_pf.expected_handoff(x.id)
      FROM public.jumia_product_export_batches x WHERE x.id = b;
  SET LOCAL app.audit_actor_user_id TO DEFAULT;

  issued:=floor(extract(epoch FROM clock_timestamp()));
  read_jwt:=jsonb_build_object('role','jumia_preflight_proof_writer','aud','jumia-preflight-proof',
    'jumia_proof_context','read-candidate','jumia_proof_environment','production',
    'iat',issued,'exp',issued+15,'jti',gen_random_uuid());
  stamp_jwt:=read_jwt||jsonb_build_object('jumia_proof_context','stamp-receipt','jti',receipt_id,
    'jumia_proof_batch',b);
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',read_jwt::text,true);
  ASSERT public.read_jumia_preflight_proof_candidate('production') IS NULL,'metadata is not connection evidence';
  RESET SESSION AUTHORIZATION;

  -- Privileged test fixtures are the only enrollment/evidence writers. An
  -- epoch enrolled after acceptance cannot re-anchor old work.
  BEGIN
    INSERT INTO jumia_pf.connection_epoch(epoch_id,integration_id,authorization_id,merchant_id,environment,
      shop_id,business_client_code,country_code,established_at)
      VALUES(e,g,a,m,'production','proof-shop','proof-business','NG',clock_timestamp());
    SET LOCAL SESSION AUTHORIZATION authenticator;
    SET LOCAL ROLE jumia_preflight_proof_writer;
    ASSERT public.read_jumia_preflight_proof_candidate('production') IS NULL,'cannot backfill an accepted batch';
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;

  INSERT INTO jumia_pf.connection_epoch(epoch_id,integration_id,authorization_id,merchant_id,environment,
    shop_id,business_client_code,country_code,established_at)
    VALUES(e,g,a,m,'production','proof-shop','proof-business','NG',now()-interval '1 minute');

  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  ASSERT public.read_jumia_preflight_proof_candidate(NULL) IS NULL,'no implicit environment';
  ASSERT public.read_jumia_preflight_proof_candidate('staging') IS NULL,'no environment relabel';
  ASSERT public.read_jumia_preflight_proof_candidate('test') IS NULL,'unknown environment';
  ASSERT NOT public.stamp_jumia_preflight_proof(receipt_id),'read purpose cannot stamp';
  candidate:=public.read_jumia_preflight_proof_candidate('production');
  ASSERT candidate @> jsonb_build_object('batchId',b,'merchantId',m,'integrationId',g,
    'authorizationId',a,'epochId',e,'environment','production','origin','https://vendor-api.jumia.com',
    'shopId','proof-shop','businessClientCode','proof-business','countryCode','NG',
    'requestFingerprint',repeat('a',64)) AND candidate->>'sourceDigest' ~ '^[0-9a-f]{64}$',
    'returns the exact frozen candidate only';
  ASSERT NOT (candidate ?| ARRAY['credential','refreshToken','clientKey','items']);
  RESET SESSION AUTHORIZATION;
  observed:=clock_timestamp();
  expiry:=observed+interval '20 seconds';

  FOR principal IN SELECT unnest(ARRAY['expiry-during-stamp','expiry-before-launch']) LOOP
    BEGIN
      IF principal='expiry-during-stamp' THEN
        CREATE TRIGGER test_delay_jumia_proof BEFORE INSERT ON jumia_pf.destination
          FOR EACH ROW EXECUTE FUNCTION pg_temp.delay_jumia_proof_stamp();
      END IF;
      test_expiry:=clock_timestamp()+interval '1 second';
      INSERT INTO jumia_pf.proof_receipt(id,scope,observed_at,expires_at)
        VALUES(receipt_id,candidate,clock_timestamp(),test_expiry);
      SET LOCAL SESSION AUTHORIZATION authenticator;
      SET LOCAL ROLE jumia_preflight_proof_writer;
      PERFORM set_config('request.jwt.claims',stamp_jwt::text,true);
      IF principal='expiry-during-stamp' THEN
        ASSERT NOT public.stamp_jumia_preflight_proof(receipt_id),'receipt expired during insertion';
        RESET SESSION AUTHORIZATION;
        ASSERT (SELECT is_called FROM pg_temp.jumia_proof_delay_seen),'insert really waited';
        ASSERT NOT EXISTS (SELECT FROM jumia_pf.destination WHERE batch_id=b),'expired insert fully rolled back';
      ELSE
        ASSERT public.stamp_jumia_preflight_proof(receipt_id),'fresh receipt stamped before expiry';
        RESET SESSION AUTHORIZATION;
        PERFORM pg_sleep_until(test_expiry+interval '1 millisecond');
        SET LOCAL ROLE jumia_preflight_worker;
        PERFORM set_config('request.jwt.claims',jsonb_build_object('role','jumia_preflight_worker',
          'jumia_preflight_context','server-duplicate-preflight','jti',gen_random_uuid(),
          'iat',issued,'exp',issued+15)::text,true);
        ASSERT public.claim_jumia_export_preflight('production') IS NULL,'expired unacquired proof cannot launch';
        RESET ROLE;
        ASSERT NOT EXISTS (SELECT FROM jumia_pf.reservation WHERE batch_id=b),'no residual SKU reservations';
        ASSERT (SELECT NOT acquired FROM jumia_pf.destination WHERE batch_id=b);
      END IF;
      RAISE SQLSTATE 'P5001';
    EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  END LOOP;

  -- Every denial below would otherwise stamp under the same authenticated role.
  FOR claim IN SELECT changed FROM unnest(ARRAY[
    stamp_jwt||'{"aud":"other"}', stamp_jwt||'{"role":"jumia_preflight_worker"}',
    stamp_jwt||jsonb_build_object('exp',issued-1), stamp_jwt||jsonb_build_object('exp',issued+16),
    stamp_jwt||jsonb_build_object('iat',issued+60,'exp',issued+61), stamp_jwt||jsonb_build_object('jti',gen_random_uuid()),
    stamp_jwt||jsonb_build_object('jumia_proof_batch',gen_random_uuid()),
    stamp_jwt||'{"jumia_proof_environment":"staging"}'::jsonb]) changed LOOP
    BEGIN
      INSERT INTO jumia_pf.proof_receipt(id,scope,observed_at,expires_at)
        VALUES(receipt_id,candidate,observed,expiry);
      SET LOCAL SESSION AUTHORIZATION authenticator;
      SET LOCAL ROLE jumia_preflight_proof_writer;
      PERFORM set_config('request.jwt.claims',claim::text,true);
      ASSERT NOT public.stamp_jumia_preflight_proof(receipt_id),'wrong role, audience, time, or signed scope';
      RAISE SQLSTATE 'P5001';
    EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  END LOOP;

  -- Receipt possession cannot repair a mismatch in any protected candidate field.
  FOR claim IN SELECT candidate||value FROM jsonb_each(jsonb_build_object('m',jsonb_build_object('merchantId',gen_random_uuid()),
    'g',jsonb_build_object('integrationId',gen_random_uuid()), 'e',jsonb_build_object('epochId',gen_random_uuid()),
    'a',jsonb_build_object('authorizationId',gen_random_uuid()), 's','{"shopId":"other"}'::jsonb,
    'b','{"businessClientCode":"other"}'::jsonb, 'c','{"countryCode":"KE"}'::jsonb,
    'o','{"origin":"https://vendor-api-staging.jumia.com"}'::jsonb,
    'r',jsonb_build_object('requestFingerprint',repeat('0',64)), 'd',jsonb_build_object('sourceDigest',repeat('0',64)))) LOOP
    BEGIN
      INSERT INTO jumia_pf.proof_receipt(id,scope,observed_at,expires_at)
        VALUES(receipt_id,claim,observed,expiry);
      SET LOCAL SESSION AUTHORIZATION authenticator;
      SET LOCAL ROLE jumia_preflight_proof_writer;
      PERFORM set_config('request.jwt.claims',stamp_jwt::text,true);
      ASSERT NOT public.stamp_jumia_preflight_proof(receipt_id),'forged candidate field';
      RAISE SQLSTATE 'P5001';
    EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  END LOOP;

  BEGIN
    INSERT INTO jumia_pf.proof_receipt(id,scope,observed_at,expires_at)
      VALUES(receipt_id,candidate,observed,expiry);
    SET LOCAL ROLE jumia_preflight_proof_writer;
    PERFORM set_config('request.jwt.claims',stamp_jwt::text,true);
    ASSERT NOT public.stamp_jumia_preflight_proof(receipt_id),'role outside the scheduler authenticator session';
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;

  BEGIN
    INSERT INTO jumia_pf.proof_receipt(id,scope,observed_at,expires_at)
      VALUES(receipt_id,candidate,observed-interval '1 second',observed-interval '1 millisecond');
    SET LOCAL SESSION AUTHORIZATION authenticator;
    SET LOCAL ROLE jumia_preflight_proof_writer;
    PERFORM set_config('request.jwt.claims',stamp_jwt::text,true);
    ASSERT NOT public.stamp_jumia_preflight_proof(receipt_id),'expired receipt';
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;

  INSERT INTO jumia_pf.proof_receipt(id,scope,observed_at,expires_at) VALUES(receipt_id,candidate,observed,expiry);
  -- Cancel, edit, reconnect under the same grant UUID, and retarget away/back.
  FOR principal IN SELECT unnest(ARRAY['source','source-version','entitlement','rotation','retarget','oauth','cancel','attempt']) LOOP
    BEGIN
      CASE principal
        WHEN 'source' THEN UPDATE public.products SET sku='CHANGED' WHERE id=p;
        WHEN 'source-version' THEN UPDATE public.products SET name='Changed name, same SKU' WHERE id=p;
        WHEN 'entitlement' THEN
          -- Attribute only the fixture write; signed calls below have no audit actor.
          PERFORM set_config('app.audit_actor_user_id',u::text,true);
          UPDATE public.merchants SET plan_tier='free',premium_features='[]' WHERE id=m;
          SET LOCAL app.audit_actor_user_id TO DEFAULT;
        WHEN 'rotation' THEN
          UPDATE public.jumia_authorizations SET credential_ciphertext=repeat('y',64) WHERE id=a;
          UPDATE public.jumia_authorizations SET credential_ciphertext=repeat('x',64) WHERE id=a;
        WHEN 'retarget' THEN
          UPDATE public.marketplace_integrations SET shop_id='elsewhere' WHERE id=g;
          UPDATE public.marketplace_integrations SET shop_id='proof-shop' WHERE id=g;
        WHEN 'oauth' THEN UPDATE public.marketplace_integrations SET connection_method='oauth',
          jumia_authorization_id=NULL WHERE id=g;
        WHEN 'cancel' THEN
          PERFORM set_config('request.jwt.claim.sub',u::text,true);
          SET LOCAL ROLE authenticated;
          ASSERT (SELECT status FROM public.cancel_jumia_product_export_batch(m,b))='cancelled';
          RESET ROLE;
        WHEN 'attempt' THEN UPDATE public.jumia_product_export_batch_items SET preflight_claim_generation=1 WHERE batch_id=b;
      END CASE;
      SET LOCAL SESSION AUTHORIZATION authenticator;
      SET LOCAL ROLE jumia_preflight_proof_writer;
      PERFORM set_config('request.jwt.claims',read_jwt::text,true);
      ASSERT public.read_jumia_preflight_proof_candidate('production') IS NULL,principal||' cannot be a candidate';
      PERFORM set_config('request.jwt.claims',stamp_jwt::text,true);
      ASSERT NOT public.stamp_jumia_preflight_proof(receipt_id),principal||' cannot stamp';
      RAISE SQLSTATE 'P5001';
    EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  END LOOP;

  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',stamp_jwt::text,true);
  ASSERT public.read_jumia_preflight_proof_candidate('production') IS NULL,'stamp purpose cannot read';
  ASSERT public.stamp_jumia_preflight_proof(receipt_id),'exact trusted receipt stamps';
  ASSERT public.stamp_jumia_preflight_proof(receipt_id),'exact replay is a no-op';
  RESET SESSION AUTHORIZATION;
  ASSERT (SELECT count(*)=1 FROM jumia_pf.destination WHERE batch_id=b AND NOT acquired AND NOT invalidated
    AND proof_receipt_id=receipt_id AND proof_expires_at=expiry), 'exactly one immutable proof, same expiry';
  ASSERT NOT EXISTS (SELECT FROM jumia_pf.reservation WHERE batch_id=b),'proof writer cannot claim or reserve';
  BEGIN
    UPDATE jumia_pf.destination SET proof_expires_at=expiry+interval '1 second' WHERE batch_id=b;
    ASSERT false,'privileged expiry rewrite failed to raise';
  EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN
    DELETE FROM jumia_pf.proof_receipt WHERE id=receipt_id;
    ASSERT false,'privileged receipt delete failed to raise';
  EXCEPTION WHEN raise_exception THEN NULL; END;

  INSERT INTO jumia_pf.proof_receipt(id,scope,observed_at,expires_at)
    VALUES(extra_receipt,candidate,observed,expiry+interval '1 second');
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',(stamp_jwt||jsonb_build_object('jti',extra_receipt))::text,true);
  ASSERT NOT public.stamp_jumia_preflight_proof(extra_receipt),'different receipt cannot extend eligibility';
  RESET SESSION AUTHORIZATION;

  -- The existing worker can launch from the proof, but the writer cannot
  -- reset an acquired scope or stamp again after credential replacement.
  SET LOCAL ROLE jumia_preflight_worker;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('role','jumia_preflight_worker',
    'jumia_preflight_context','server-duplicate-preflight','jti',gen_random_uuid(),
    'iat',issued,'exp',issued+15)::text,true);
  claim:=public.claim_jumia_export_preflight('production');
  ASSERT claim->>'batchId'=b::text,'worker only launches the attested batch';
  RESET ROLE;
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',stamp_jwt::text,true);
  ASSERT NOT public.stamp_jumia_preflight_proof(receipt_id),'live acquired proof is not restampable';
  RESET SESSION AUTHORIZATION;
  UPDATE public.jumia_authorizations SET credential_ciphertext=repeat('y',64) WHERE id=a;
  ASSERT (SELECT invalidated AND acquired FROM jumia_pf.destination WHERE batch_id=b);
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',stamp_jwt::text,true);
  ASSERT NOT public.stamp_jumia_preflight_proof(receipt_id),'invalidated acquired proof cannot revive';
  RESET SESSION AUTHORIZATION;
END $test$;
ROLLBACK;
