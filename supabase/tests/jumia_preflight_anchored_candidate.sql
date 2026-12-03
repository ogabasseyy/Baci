-- No network or non-fixture tenants. View the real reader under both purposes.
BEGIN;

\ir jumia_preflight_observation_issuance_fixture.inc.sql

DO $test$
DECLARE
  u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); g uuid:=gen_random_uuid(); a uuid:=gen_random_uuid();
  c uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); e_old uuid:=gen_random_uuid(); e uuid:=gen_random_uuid();
  unanchored uuid; inert uuid; b uuid; k uuid; busy uuid; recorded uuid; r uuid; obs uuid;
  candidate jsonb; expected jsonb; d_scope jsonb; ticket jsonb; t timestamptz; mode text;
  observation_count bigint; receipt_count bigint; destination_count bigint;
BEGIN
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
      'jumia-anchored-candidate@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,'jumia-anchored-candidate@example.test','Anchored candidate fixture','jumia-anchored-candidate','pro','[]');
  INSERT INTO public.categories(id,merchant_id,name,slug,is_active) VALUES(c,m,'Gaming','gaming',true);
  INSERT INTO public.products(id,merchant_id,name,description,price,status,sku,stock,stock_quantity,
    manage_stock,has_variants,category,category_id,images)
    VALUES(p,m,'Controller','Controller',12000,'active','OBSERVATION-ISSUANCE',5,5,true,false,'Gaming',c,'[]');
  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at)
    VALUES(a,m,repeat('d',64),repeat('x',64),clock_timestamp()+interval '1 hour');
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
    is_active,connection_method,jumia_authorization_id)
    VALUES(g,m,'jumia','issuing-shop','issuing-business','NG',true,'self_authorization',a);
  SET LOCAL app.audit_actor_user_id TO DEFAULT;

  -- Make the new epoch look *older* than each historical acceptance timestamp,
  -- as under a rewind. Current scope and timestamps alone admit these fixtures.
  t:=clock_timestamp()-interval '1 minute';
  FOR i IN 1..32 LOOP unanchored:=pg_temp.observation_batch(m,g,c,p,t); END LOOP;
  INSERT INTO jumia_pf.connection_epoch(epoch_id,integration_id,authorization_id,merchant_id,environment,
    shop_id,business_client_code,country_code,established_at)
    VALUES(e_old,g,a,m,'production','issuing-shop','issuing-business','NG',t-interval '1 minute');
  FOR i IN 1..32 LOOP inert:=pg_temp.observation_batch(m,g,c,p,t); END LOOP;
  UPDATE public.jumia_authorizations SET token_expires_at=token_expires_at WHERE id=a;
  INSERT INTO jumia_pf.connection_epoch(epoch_id,integration_id,authorization_id,merchant_id,environment,
    shop_id,business_client_code,country_code,established_at)
    VALUES(e,g,a,m,'production','issuing-shop','issuing-business','NG',t-interval '30 seconds');
  ASSERT jumia_pf.proof_scope(unanchored,'production')->>'epochId'=e::text,'old unanchored passes historical scope';
  ASSERT jumia_pf.proof_scope(inert,'production')->>'epochId'=e::text,'old prior-epoch anchor passes historical scope';
  ASSERT (SELECT epoch_id=e_old FROM jumia_pf.batch_connection_epoch WHERE batch_id=inert);
  ASSERT NOT EXISTS (SELECT FROM jumia_pf.batch_connection_epoch WHERE batch_id=unanchored);
  k:=pg_temp.observation_batch(m,g,c,p,clock_timestamp()+interval '1 hour');
  ASSERT (SELECT epoch_id=e FROM jumia_pf.batch_connection_epoch WHERE batch_id=k),
    'future wall timestamp does not remove a genuine prospective anchor';

  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('read-anchored-candidate',gen_random_uuid()),true);
  ASSERT public.read_jumia_preflight_proof_candidate('production') IS NULL,'strict purpose has no legacy fallback';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('read-candidate',gen_random_uuid()),true);
  candidate:=public.read_jumia_preflight_proof_candidate('production');
  ASSERT candidate->>'epochId'=e::text,'historical purpose still returns legacy candidates';
  RESET SESSION AUTHORIZATION;

  b:=pg_temp.observation_batch(m,g,c,p,t);
  busy:=pg_temp.observation_batch(m,g,c,p,t);
  recorded:=pg_temp.observation_batch(m,g,c,p,t);
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-accepted-proof',gen_random_uuid(),busy),true);
  ticket:=public.begin_jumia_preflight_shops_observation('production',busy);
  ASSERT ticket IS NOT NULL,'fixture has a genuine pending observation';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-accepted-proof',gen_random_uuid(),recorded),true);
  ticket:=public.begin_jumia_preflight_shops_observation('production',recorded);
  ASSERT ticket IS NOT NULL;
  obs:=(ticket->>'observationId')::uuid;
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('observe-accepted-proof',obs),true);
  ASSERT public.record_jumia_preflight_shops_observation(obs) IS NOT NULL,'fixture has an issued but unstamped observation';
  RESET SESSION AUTHORIZATION;
  FOR i IN 1..32 LOOP
    k:=pg_temp.observation_batch(m,g,c,p,t);
    d_scope:=jumia_pf.proof_scope(k,'production');
    WITH witness AS (SELECT clock_timestamp() opened)
    INSERT INTO jumia_pf.shops_observation(begin_jti,kind,target_id,integration_id,authorization_id,
      environment,scope,grant_revision,opened_at,expires_at)
      SELECT gen_random_uuid(),'accepted-proof',k,g,a,'production',d_scope,1,opened,opened+interval '30 seconds'
      FROM witness;
  END LOOP;

  -- Invalidated and expired rows must not occupy the sole eligible cold batch.
  d_scope:=jumia_pf.proof_scope(b,'production'); t:=clock_timestamp(); r:=gen_random_uuid();
  INSERT INTO jumia_pf.shops_observation(begin_jti,kind,target_id,integration_id,authorization_id,
    environment,scope,grant_revision,opened_at,expires_at,state)
    VALUES(gen_random_uuid(),'accepted-proof',b,g,a,'production',d_scope,1,t,t+interval '30 seconds','invalidated'),
      (gen_random_uuid(),'accepted-proof',b,g,a,'production',d_scope,1,t-interval '31 seconds',t-interval '1 second','recorded');
  INSERT INTO jumia_pf.proof_receipt(id,scope,observed_at,expires_at)
    VALUES(r,d_scope,t-interval '3 seconds',t-interval '2 seconds');
  INSERT INTO jumia_pf.destination(batch_id,environment,authorization_id,proof_receipt_id,proof_expires_at)
    VALUES(b,'production',a,r,t-interval '2 seconds');

  FOR mode IN SELECT unnest(ARRAY['fresh-stamped','acquired']) LOOP
    k:=pg_temp.observation_batch(m,g,c,p,t-interval '10 seconds');
    d_scope:=jumia_pf.proof_scope(k,'production'); r:=gen_random_uuid();
    INSERT INTO jumia_pf.proof_receipt(id,scope,observed_at,expires_at)
      VALUES(r,d_scope,t-interval '2 seconds',CASE mode WHEN 'fresh-stamped' THEN t+interval '25 seconds' ELSE t-interval '1 second' END);
    INSERT INTO jumia_pf.destination(batch_id,environment,authorization_id,proof_receipt_id,proof_expires_at,acquired)
      SELECT k,'production',a,r,expires_at,mode='acquired' FROM jumia_pf.proof_receipt WHERE id=r;
  END LOOP;
  SELECT count(*) INTO observation_count FROM jumia_pf.shops_observation;
  SELECT count(*) INTO receipt_count FROM jumia_pf.proof_receipt;
  SELECT count(*) INTO destination_count FROM jumia_pf.destination;

  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.read_jumia_preflight_proof_candidate('production');
    RAISE EXCEPTION 'service role must not be granted access to either read purpose';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('read-anchored-candidate',gen_random_uuid()),true);
  ASSERT public.read_jumia_preflight_proof_candidate('production') IS NULL,'non-authenticator SQL session denied';
  RESET ROLE;
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('read-anchored-candidate',gen_random_uuid(),
    NULL,'production','wrong'),true);
  ASSERT public.read_jumia_preflight_proof_candidate('production') IS NULL,'wrong audience cannot discover';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('begin-accepted-proof',gen_random_uuid(),b),true);
  ASSERT public.read_jumia_preflight_proof_candidate('production') IS NULL,'begin authority cannot discover';
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('read-anchored-candidate',gen_random_uuid()),true);
  ASSERT public.read_jumia_preflight_proof_candidate('staging') IS NULL,'environment must match signed environment';
  expected:=jsonb_build_object('batchId',b,'merchantId',m,'integrationId',g,'authorizationId',a,'epochId',e,
    'environment','production','origin','https://vendor-api.jumia.com','shopId','issuing-shop',
    'businessClientCode','issuing-business','countryCode','NG','requestFingerprint',repeat('a',64));
  PERFORM setseed(0.42);
  FOR i IN 1..5 LOOP
    candidate:=public.read_jumia_preflight_proof_candidate('production');
    ASSERT candidate IS NOT NULL AND candidate-'sourceDigest'=expected
      AND candidate->>'sourceDigest'~'^[0-9a-f]{64}$',
      'sole anchored candidate must survive full unanchored, inert and busy cohorts with only exact scope fields';
  END LOOP;
  RESET SESSION AUTHORIZATION;
  ASSERT (SELECT count(*)=observation_count FROM jumia_pf.shops_observation),'reader did not create or consume tickets';
  ASSERT (SELECT count(*)=receipt_count FROM jumia_pf.proof_receipt),'reader did not issue receipts';
  ASSERT (SELECT count(*)=destination_count FROM jumia_pf.destination),'reader did not change destination count';
  ASSERT NOT EXISTS (SELECT FROM jumia_pf.reservation),'reader did not acquire';

  FOR mode IN SELECT unnest(ARRAY['entitlement','source','busy']) LOOP
    BEGIN
      CASE mode
        WHEN 'entitlement' THEN UPDATE public.merchants SET plan_expires_at=clock_timestamp()-interval '1 second' WHERE id=m;
        WHEN 'source' THEN UPDATE public.products SET name='Different snapshot' WHERE id=p;
        WHEN 'busy' THEN
          d_scope:=jumia_pf.proof_scope(b,'production'); t:=clock_timestamp();
          INSERT INTO jumia_pf.shops_observation(begin_jti,kind,target_id,integration_id,authorization_id,
            environment,scope,grant_revision,opened_at,expires_at,state)
            VALUES(gen_random_uuid(),'accepted-proof',b,g,a,'production',d_scope,1,t,t+interval '30 seconds','recorded');
      END CASE;
      SET LOCAL SESSION AUTHORIZATION authenticator;
      SET LOCAL ROLE jumia_preflight_proof_writer;
      PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('read-anchored-candidate',gen_random_uuid()),true);
      ASSERT public.read_jumia_preflight_proof_candidate('production') IS NULL,mode||' leaves no discoverable batch';
      RESET SESSION AUTHORIZATION;
      RAISE SQLSTATE 'P5001';
    EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  END LOOP;
END $test$;

ROLLBACK;
