-- Synthetic scope and signed-claim fixtures only. Real enrollment/issuance RPCs.
BEGIN;

\ir jumia_preflight_observation_issuance_fixture.inc.sql

DO $test$
DECLARE
  u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); a uuid:=gen_random_uuid();
  g uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
  b uuid; old_batch uuid; bad_clock_batch uuid; e uuid; replacement_epoch uuid;
  j uuid; obs uuid; r uuid; other_receipt uuid:=gen_random_uuid();
  prior_id uuid:=gen_random_uuid(); expired_obs uuid:=gen_random_uuid();
  role_name text; mode text; t timestamptz; prior_expiry timestamptz; future_acceptance timestamptz;
  ticket jsonb; scope jsonb; expected_scope jsonb;
BEGIN
  ASSERT to_regprocedure('public.begin_jumia_preflight_shops_observation(text,uuid)') IS NOT NULL,
    'protected begin observation RPC is missing';
  ASSERT to_regprocedure('public.record_jumia_preflight_shops_observation(uuid)') IS NOT NULL,
    'protected record observation RPC is missing';
  FOR role_name IN SELECT unnest(ARRAY['anon','authenticated','service_role','authenticator',
    'jumia_preflight_worker','jumia_quota_reserver','jumia_credential_loader','jumia_preflight_proof_writer']) LOOP
    ASSERT has_function_privilege(role_name,'public.begin_jumia_preflight_shops_observation(text,uuid)','EXECUTE')
      =(role_name='jumia_preflight_proof_writer'), role_name||' unexpected begin privilege';
    ASSERT has_function_privilege(role_name,'public.record_jumia_preflight_shops_observation(uuid)','EXECUTE')
      =(role_name='jumia_preflight_proof_writer'), role_name||' unexpected record privilege';
    ASSERT NOT has_table_privilege(role_name,'jumia_pf.shops_observation','SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),
      role_name||' private ticket DML';
    ASSERT NOT has_table_privilege(role_name,'jumia_pf.batch_connection_epoch','SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),
      role_name||' private anchor DML';
  END LOOP;
  ASSERT (SELECT bool_and(relrowsecurity) FROM pg_class
    WHERE oid IN ('jumia_pf.shops_observation'::regclass,'jumia_pf.batch_connection_epoch'::regclass));
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
      'jumia-observation-issue@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,'jumia-observation-issue@example.test','Observation fixture','jumia-observation-issue','pro','[]');
  INSERT INTO public.categories(id,merchant_id,name,slug,is_active) VALUES(c,m,'Gaming','gaming',true);
  INSERT INTO public.products(id,merchant_id,name,description,price,status,sku,stock,stock_quantity,
    manage_stock,has_variants,category,category_id,images)
    VALUES(p,m,'Controller','Controller',12000,'active','OBSERVATION-ISSUANCE',5,5,true,false,'Gaming',c,'[]');
  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
    VALUES(a,m,repeat('d',64),repeat('x',64),clock_timestamp()+interval '1 hour',9007199254740993);
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
    is_active,connection_method,jumia_authorization_id)
    VALUES(g,m,'jumia','issuing-shop','issuing-business','NG',true,'self_authorization',a);
  SET LOCAL app.audit_actor_user_id TO DEFAULT;
  -- Initial insertion predates the epoch despite a wall clock timestamp later
  -- than the epoch, as if the wall clock rewound across acceptance/enrollment.
  future_acceptance:=clock_timestamp()+interval '2 seconds';
  old_batch:=pg_temp.observation_batch(m,g,c,p,future_acceptance);
  j:=gen_random_uuid();
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-enrollment',j,g),true);
  ASSERT public.begin_jumia_preflight_shops_observation('production',g) IS NULL,'effective role alone is insufficient';
  RESET ROLE;
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-enrollment',j,g,'production','wrong'),true);
  ASSERT public.begin_jumia_preflight_shops_observation('production',g) IS NULL,'wrong audience';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-enrollment',j,g,'staging'),true);
  ASSERT public.begin_jumia_preflight_shops_observation('production',g) IS NULL,'wrong environment';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-enrollment',j,old_batch),true);
  ASSERT public.begin_jumia_preflight_shops_observation('production',g) IS NULL,'wrong signed target';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('observe-enrollment',j,g),true);
  ASSERT public.begin_jumia_preflight_shops_observation('production',g) IS NULL,'observe cannot begin';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-enrollment',j,g),true);
  SET LOCAL timezone='Africa/Lagos';
  ticket:=public.begin_jumia_preflight_shops_observation('production',g);
  ASSERT ticket IS NOT NULL,'first exact enrollment observation opens';
  obs:=(ticket->>'observationId')::uuid;
  ASSERT (SELECT count(*)=6 FROM jsonb_object_keys(ticket)) AND ticket->>'kind'='enrollment' AND obs IS NOT NULL
    AND ticket->>'grantRevision'='9007199254740993' AND jsonb_typeof(ticket->'grantRevision')='string';
  expected_scope:=jsonb_build_object('integrationId',g,'merchantId',m,'authorizationId',a,
    'environment','production','origin','https://vendor-api.jumia.com','shopId','issuing-shop',
    'businessClientCode','issuing-business','countryCode','NG');
  ASSERT ticket->'scope'=expected_scope,'exact scope only, no credential fields';
  ASSERT ticket->>'openedAt' LIKE '%+00:00' AND ticket->>'expiresAt' LIKE '%+00:00','UTC regardless of session zone';
  ASSERT (ticket->>'expiresAt')::timestamptz=(ticket->>'openedAt')::timestamptz+interval '30 seconds';
  ASSERT public.begin_jumia_preflight_shops_observation('production',g) IS NULL,'begin JTI replay returns no ticket';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-enrollment',gen_random_uuid(),g),true);
  ASSERT public.begin_jumia_preflight_shops_observation('production',g) IS NULL,'different JTI cannot overlap enrollment';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('observe-accepted-proof',obs),true);
  ASSERT public.record_jumia_preflight_shops_observation(obs) IS NULL,'cross-kind record';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('stamp-receipt',obs,g),true);
  ASSERT public.record_jumia_preflight_shops_observation(obs) IS NULL,'stamp cannot record';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('observe-enrollment',gen_random_uuid()),true);
  ASSERT public.record_jumia_preflight_shops_observation(obs) IS NULL,'record must bind exact observation JTI';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('observe-enrollment',obs,NULL,'staging'),true);
  ASSERT public.record_jumia_preflight_shops_observation(obs) IS NULL,'record binds exact environment';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('observe-enrollment',obs),true);
  e:=public.record_jumia_preflight_shops_observation(obs);
  ASSERT e IS NOT NULL,'exact enrolled epoch recorded';
  ASSERT public.record_jumia_preflight_shops_observation(obs) IS NULL,'no completion acknowledgement replay';
  RESET SESSION AUTHORIZATION;
  ASSERT (SELECT epoch_id=e AND established_at>=(ticket->>'openedAt')::timestamptz
    AND established_at<future_acceptance FROM jumia_pf.connection_epoch WHERE integration_id=g AND NOT invalidated);
  ASSERT NOT EXISTS (SELECT FROM jumia_pf.batch_connection_epoch WHERE batch_id=old_batch);
  bad_clock_batch:=pg_temp.observation_batch(m,g,c,p,(ticket->>'openedAt')::timestamptz-interval '1 second');
  b:=pg_temp.observation_batch(m,g,c,p,clock_timestamp());
  ASSERT (SELECT epoch_id=e FROM jumia_pf.batch_connection_epoch WHERE batch_id=b),'new batch anchors immediately';
  PERFORM pg_sleep_until(future_acceptance+interval '1 millisecond');
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-accepted-proof',gen_random_uuid(),old_batch),true);
  ASSERT public.begin_jumia_preflight_shops_observation('production',old_batch) IS NULL,'timestamps cannot reanchor history';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-accepted-proof',gen_random_uuid(),bad_clock_batch),true);
  ASSERT public.begin_jumia_preflight_shops_observation('production',bad_clock_batch) IS NULL,'anchor cannot override an older acceptance timestamp';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-enrollment',gen_random_uuid(),g),true);
  ASSERT public.begin_jumia_preflight_shops_observation('production',g) IS NULL,'cannot reset current epoch';
  RESET SESSION AUTHORIZATION;
  -- Simulate independent terminal/drift states before begin. The operation
  -- must not spend a provider observation on any of them.
  FOR mode IN SELECT unnest(ARRAY['entitlement','source','cancelled']) LOOP
    BEGIN
      CASE mode
        WHEN 'entitlement' THEN UPDATE public.merchants SET plan_expires_at=clock_timestamp()-interval '1 second' WHERE id=m;
        WHEN 'source' THEN UPDATE public.products SET name='Invalidated source' WHERE id=p;
        WHEN 'cancelled' THEN UPDATE public.jumia_product_export_batches SET status='cancelled' WHERE id=b;
      END CASE;
      SET LOCAL SESSION AUTHORIZATION authenticator;
      SET LOCAL ROLE jumia_preflight_proof_writer;
      PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-accepted-proof',gen_random_uuid(),b),true);
      ASSERT public.begin_jumia_preflight_shops_observation('production',b) IS NULL,mode||' fails before observation';
      RESET SESSION AUTHORIZATION;
      RAISE SQLSTATE 'P5001';
    EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  END LOOP;
  j:=gen_random_uuid();
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-accepted-proof',j,b),true);
  ticket:=public.begin_jumia_preflight_shops_observation('production',b);
  ASSERT ticket IS NOT NULL AND ticket->>'kind'='accepted-proof';
  scope:=ticket->'scope'; obs:=(ticket->>'observationId')::uuid;
  ASSERT scope-'sourceDigest'=expected_scope||jsonb_build_object('batchId',b,'epochId',e,'requestFingerprint',repeat('a',64))
    AND scope->>'sourceDigest'~'^[0-9a-f]{64}$','append exact immutable batch scope';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-accepted-proof',gen_random_uuid(),b),true);
  ASSERT public.begin_jumia_preflight_shops_observation('production',b) IS NULL,'different JTI cannot overlap accepted proof';
  RESET SESSION AUTHORIZATION;
  FOR mode IN SELECT unnest(ARRAY['entitlement','source','cancelled','predecessor-appeared','acquired','grant-lease','tuple-aba']) LOOP
    BEGIN
      CASE mode
        WHEN 'entitlement' THEN UPDATE public.merchants SET plan_expires_at=clock_timestamp()-interval '1 second' WHERE id=m;
        WHEN 'source' THEN UPDATE public.products SET name='Invalidated source' WHERE id=p;
        WHEN 'cancelled' THEN UPDATE public.jumia_product_export_batches SET status='cancelled' WHERE id=b;
        WHEN 'predecessor-appeared' THEN
          t:=clock_timestamp()-interval '1 second';
          INSERT INTO jumia_pf.proof_receipt(id,scope,observed_at,expires_at)
            VALUES(prior_id,scope,t,t+interval '100 milliseconds');
          INSERT INTO jumia_pf.destination(batch_id,environment,authorization_id,proof_receipt_id,proof_expires_at)
            VALUES(b,'production',a,prior_id,t+interval '100 milliseconds');
        WHEN 'acquired' THEN INSERT INTO jumia_pf.destination(batch_id,environment,authorization_id,acquired)
          VALUES(b,'production',a,true);
        WHEN 'grant-lease' THEN UPDATE public.jumia_authorizations SET token_expires_at=token_expires_at WHERE id=a;
        WHEN 'tuple-aba' THEN
          UPDATE public.marketplace_integrations SET marketplace_key='away' WHERE id=g;
          UPDATE public.marketplace_integrations SET marketplace_key='issuing-business' WHERE id=g;
      END CASE;
      SET LOCAL SESSION AUTHORIZATION authenticator;
      SET LOCAL ROLE jumia_preflight_proof_writer;
      PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('observe-accepted-proof',obs),true);
      ASSERT public.record_jumia_preflight_shops_observation(obs) IS NULL,mode||' in-flight rejection';
      RESET SESSION AUTHORIZATION;
      ASSERT (SELECT count(*)=CASE WHEN mode='predecessor-appeared' THEN 1 ELSE 0 END FROM jumia_pf.proof_receipt);
      RAISE SQLSTATE 'P5001';
    EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  END LOOP;
  t:=clock_timestamp()-interval '31 seconds';
  INSERT INTO jumia_pf.shops_observation(id,begin_jti,kind,target_id,integration_id,authorization_id,
    environment,scope,grant_revision,opened_at,expires_at)
    VALUES(expired_obs,gen_random_uuid(),'accepted-proof',b,g,a,'production',scope,9007199254740993,
      t,t+interval '30 seconds');
  CREATE TRIGGER zz_delay_issuance BEFORE INSERT ON jumia_pf.proof_receipt
    FOR EACH ROW EXECUTE FUNCTION pg_temp.delay_observation_write();
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('observe-accepted-proof',expired_obs),true);
  ASSERT public.record_jumia_preflight_shops_observation(expired_obs) IS NULL,'expired DB ticket with fresh JWT cannot issue';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('observe-accepted-proof',obs,NULL,'production',
    'jumia-preflight-proof',2),true);
  ASSERT public.record_jumia_preflight_shops_observation(obs) IS NULL,'JWT expiry inside receipt insertion rolls back';
  RESET SESSION AUTHORIZATION;
  DROP TRIGGER zz_delay_issuance ON jumia_pf.proof_receipt;
  ASSERT (SELECT is_called FROM pg_temp.issuance_wait_seen),'late check exercised during write';
  ASSERT NOT EXISTS (SELECT FROM jumia_pf.proof_receipt),'no partial receipt';
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('observe-accepted-proof',obs),true);
  r:=public.record_jumia_preflight_shops_observation(obs);
  ASSERT r IS NOT NULL AND public.record_jumia_preflight_shops_observation(obs) IS NULL;
  ASSERT NOT public.stamp_jumia_preflight_proof(r),'observation authority cannot stamp its own receipt';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-accepted-proof',gen_random_uuid(),b),true);
  ASSERT public.begin_jumia_preflight_shops_observation('production',b) IS NULL,'unstamped live receipt occupies observation slot';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('stamp-receipt',r,b),true);
  ASSERT public.stamp_jumia_preflight_proof(r),'existing exact stamp with distinct auth succeeds';
  RESET SESSION AUTHORIZATION;
  ASSERT (SELECT pr.scope=ticket->'scope' AND observed_at=(ticket->>'openedAt')::timestamptz
    AND expires_at=(ticket->>'expiresAt')::timestamptz FROM jumia_pf.proof_receipt pr WHERE id=r),
    'completion never extends the conservative observation window';
  ASSERT (SELECT proof_receipt_id=r AND NOT acquired FROM jumia_pf.destination WHERE batch_id=b);
  ASSERT NOT EXISTS (SELECT FROM jumia_pf.reservation WHERE batch_id=b),'issuer and stamp do not acquire work';
  -- A different new accepted batch has an independently expired, never
  -- acquired predecessor. This short synthetic historic receipt avoids a 30s wait.
  b:=pg_temp.observation_batch(m,g,c,p,clock_timestamp());
  scope:=jumia_pf.proof_scope(b,'production'); t:=clock_timestamp(); prior_expiry:=t+interval '150 milliseconds';
  INSERT INTO jumia_pf.shops_observation(begin_jti,kind,target_id,integration_id,authorization_id,
    environment,scope,grant_revision,opened_at,expires_at,state)
    VALUES(gen_random_uuid(),'accepted-proof',b,g,a,'production',scope,9007199254740993,
      t-interval '31 seconds',t-interval '1 second','recorded');
  INSERT INTO jumia_pf.proof_receipt(id,scope,observed_at,expires_at) VALUES(prior_id,scope,t,prior_expiry);
  INSERT INTO jumia_pf.destination(batch_id,environment,authorization_id,proof_receipt_id,proof_expires_at)
    VALUES(b,'production',a,prior_id,prior_expiry);
  PERFORM pg_sleep_until(prior_expiry+interval '1 millisecond');
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-accepted-proof',gen_random_uuid(),b),true);
  ticket:=public.begin_jumia_preflight_shops_observation('production',b);
  ASSERT ticket IS NOT NULL AND (ticket->>'openedAt')::timestamptz>=prior_expiry,'cold predecessor already expired at begin';
  obs:=(ticket->>'observationId')::uuid;
  RESET SESSION AUTHORIZATION;
  BEGIN
    t:=clock_timestamp();
    INSERT INTO jumia_pf.proof_receipt(id,scope,observed_at,expires_at)
      VALUES(other_receipt,scope,t,t+interval '500 milliseconds');
    SET LOCAL SESSION AUTHORIZATION authenticator;
    SET LOCAL ROLE jumia_preflight_proof_writer;
    PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('stamp-receipt',other_receipt,b),true);
    ASSERT public.stamp_jumia_preflight_proof(other_receipt),'a distinct exact predecessor can be independently stamped';
    PERFORM pg_sleep_until(t+interval '501 milliseconds');
    PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('observe-accepted-proof',obs),true);
    ASSERT public.record_jumia_preflight_shops_observation(obs) IS NULL,'expired same-scope different predecessor cannot complete';
    RESET SESSION AUTHORIZATION;
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('observe-accepted-proof',obs),true);
  r:=public.record_jumia_preflight_shops_observation(obs);
  ASSERT r IS NOT NULL;
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('stamp-receipt',r,b),true);
  ASSERT public.stamp_jumia_preflight_proof(r),'cold proof stamps independently';
  RESET SESSION AUTHORIZATION;
  ASSERT (SELECT proof_receipt_id=r AND NOT acquired FROM jumia_pf.destination WHERE batch_id=b);
  ASSERT (SELECT expires_at=prior_expiry FROM jumia_pf.proof_receipt WHERE id=prior_id),'predecessor evidence unchanged';
  -- Same-ID credential replacement/reversal cannot revive epochs, batches,
  -- or an enrollment ticket even when metadata matches again.
  UPDATE public.jumia_authorizations SET credential_ciphertext=repeat('y',64) WHERE id=a;
  UPDATE public.jumia_authorizations SET credential_ciphertext=repeat('x',64) WHERE id=a;
  FOR mode IN SELECT unnest(ARRAY['inactive','expired-grant','malformed','placeholder','entitlement']) LOOP
    BEGIN
      CASE mode
        WHEN 'inactive' THEN UPDATE public.marketplace_integrations SET is_active=false WHERE id=g;
        WHEN 'expired-grant' THEN UPDATE public.jumia_authorizations SET token_expires_at=clock_timestamp()-interval '1 second' WHERE id=a;
        WHEN 'malformed' THEN UPDATE public.marketplace_integrations SET shop_id=' issuing-shop' WHERE id=g;
        WHEN 'placeholder' THEN UPDATE public.marketplace_integrations SET marketplace_key='default' WHERE id=g;
        WHEN 'entitlement' THEN UPDATE public.merchants SET plan_expires_at=clock_timestamp()-interval '1 second' WHERE id=m;
      END CASE;
      SET LOCAL SESSION AUTHORIZATION authenticator;
      SET LOCAL ROLE jumia_preflight_proof_writer;
      PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-enrollment',gen_random_uuid(),g),true);
      ASSERT public.begin_jumia_preflight_shops_observation('production',g) IS NULL,mode||' cannot enroll';
      RESET SESSION AUTHORIZATION;
      RAISE SQLSTATE 'P5001';
    EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  END LOOP;
  j:=gen_random_uuid();
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-enrollment',j,g),true);
  ticket:=public.begin_jumia_preflight_shops_observation('production',g);
  ASSERT ticket IS NOT NULL,'credential ABA allows a new confirmation, not revival of the old epoch';
  obs:=(ticket->>'observationId')::uuid;
  RESET SESSION AUTHORIZATION;
  UPDATE public.marketplace_integrations SET token_expires_at=token_expires_at WHERE id=g;
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('observe-enrollment',obs),true);
  ASSERT public.record_jumia_preflight_shops_observation(obs) IS NULL,'same-value integration lease invalidates pending ticket';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-enrollment',j,g),true);
  ASSERT public.begin_jumia_preflight_shops_observation('production',g) IS NULL,'invalidated begin JTI remains spent';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-enrollment',gen_random_uuid(),g,'staging'),true);
  ticket:=public.begin_jumia_preflight_shops_observation('staging',g);
  ASSERT ticket->'scope'->>'origin'='https://vendor-api-staging.jumia.com','fresh exact staging ticket after invalidation';
  obs:=(ticket->>'observationId')::uuid;
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('observe-enrollment',obs,NULL,'staging'),true);
  replacement_epoch:=public.record_jumia_preflight_shops_observation(obs);
  ASSERT replacement_epoch IS NOT NULL AND replacement_epoch<>e,'separate confirmation creates only a future epoch';
  RESET SESSION AUTHORIZATION;
  ASSERT (SELECT epoch_id=e FROM jumia_pf.batch_connection_epoch WHERE batch_id=b),'existing anchor did not change';
  ASSERT (SELECT invalidated FROM jumia_pf.connection_epoch WHERE epoch_id=e);
  ASSERT (SELECT NOT invalidated AND environment='staging' FROM jumia_pf.connection_epoch WHERE epoch_id=replacement_epoch);
END $test$;
ROLLBACK;
