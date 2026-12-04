-- Synthetic local consent only: the existing worker really claims and finishes;
-- the new purpose cannot do either or change what the claim means.
BEGIN;
SET LOCAL TIME ZONE 'UTC';

\ir jumia_preflight_observation_issuance_fixture.inc.sql

CREATE FUNCTION pg_temp.claim_scope_claims(p_claim jsonb,p_context text DEFAULT 'resolve-claim-scope') RETURNS text
LANGUAGE sql AS $$
  SELECT jsonb_build_object('role','jumia_preflight_worker','aud','authenticated','jumia_preflight_context',p_context,
    'jumia_preflight_environment',p_claim->>'environment','jumia_preflight_claim_token',p_claim->>'claimToken',
    'iat',t,'exp',t+15,'jti',gen_random_uuid())::text
  FROM (SELECT floor(extract(epoch FROM clock_timestamp())) t) clock_fixture
$$;
GRANT EXECUTE ON FUNCTION pg_temp.claim_scope_claims(jsonb,text) TO jumia_preflight_worker;

DO $test$
DECLARE
  u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); g uuid:=gen_random_uuid(); a uuid:=gen_random_uuid();
  c uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); e uuid:=gen_random_uuid(); r uuid:=gen_random_uuid();
  b uuid; legacy uuid; target uuid; mode text; role_name text; signed text; tok uuid;
  t timestamptz; lease timestamptz; proof_expiry timestamptz;
  claim jsonb; successor jsonb; bad jsonb; meta jsonb; expected jsonb;
  saved_item jsonb; saved_reservation jsonb; saved_destination jsonb; saved_batch jsonb;
BEGIN
  ASSERT to_regprocedure('public.resolve_jumia_preflight_claim_scope(jsonb)') IS NOT NULL,
    'exact in-flight claim metadata RPC is missing';
  FOR role_name IN SELECT unnest(ARRAY['anon','authenticated','service_role','authenticator',
    'jumia_preflight_worker','jumia_quota_reserver','jumia_credential_loader','jumia_preflight_proof_writer']) LOOP
    ASSERT has_function_privilege(role_name,'public.resolve_jumia_preflight_claim_scope(jsonb)','EXECUTE')
      =(role_name='jumia_preflight_worker'),role_name||' unexpected scope execution privilege';
  END LOOP;
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
      'jumia-claim-scope@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,'jumia-claim-scope@example.test','Claim scope fixture','jumia-claim-scope','pro','[]');
  INSERT INTO public.categories(id,merchant_id,name,slug,is_active) VALUES(c,m,'Gaming','gaming',true);
  INSERT INTO public.products(id,merchant_id,name,description,price,status,sku,stock,stock_quantity,
    manage_stock,has_variants,category,category_id,images)
    VALUES(p,m,'Controller','Controller',12000,'active','OBSERVATION-ISSUANCE',5,5,true,false,'Gaming',c,'[]');
  t:=clock_timestamp(); lease:=t+interval '5 seconds';
  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
    VALUES(a,m,repeat('d',64),repeat('x',64),lease,9007199254740993);
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
    is_active,connection_method,jumia_authorization_id)
    VALUES(g,m,'jumia','issuing-shop','issuing-business','NG',true,'self_authorization',a);
  SET LOCAL app.audit_actor_user_id TO DEFAULT;
  legacy:=pg_temp.observation_batch(m,g,c,p,t-interval '30 seconds');
  INSERT INTO jumia_pf.connection_epoch(epoch_id,integration_id,authorization_id,merchant_id,environment,
    shop_id,business_client_code,country_code,established_at)
    VALUES(e,g,a,m,'production','issuing-shop','issuing-business','NG',t-interval '1 minute');
  b:=pg_temp.observation_batch(m,g,c,p,t-interval '30 seconds');
  t:=clock_timestamp(); proof_expiry:=t+interval '1 second';
  INSERT INTO jumia_pf.proof_receipt(id,scope,observed_at,expires_at)
    VALUES(r,jumia_pf.proof_scope(b,'production'),t,proof_expiry);
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('stamp-receipt',r,b),true);
  ASSERT public.stamp_jumia_preflight_proof(r),'real stamp into anchored destination';
  SET LOCAL ROLE jumia_preflight_worker;
  PERFORM set_config('request.jwt.claims',pg_temp.claim_scope_claims(NULL,'server-duplicate-preflight'),true);
  claim:=public.claim_jumia_export_preflight('production');
  ASSERT claim->>'batchId'=b::text,'real worker claim on stamped, anchored destination';
  ASSERT public.resolve_jumia_preflight_claim_scope(claim) IS NULL,'legacy worker context cannot resolve';
  RESET SESSION AUTHORIZATION;
  target:=(claim->>'itemId')::uuid;
  tok:=(claim->>'claimToken')::uuid;
  SELECT to_jsonb(i) INTO saved_item FROM public.jumia_product_export_batch_items i WHERE i.id=target;
  SELECT to_jsonb(rr) INTO saved_reservation FROM jumia_pf.reservation rr WHERE rr.item_id=target;
  SELECT to_jsonb(d) INTO saved_destination FROM jumia_pf.destination d WHERE d.batch_id=b;
  SELECT to_jsonb(bb) INTO saved_batch FROM public.jumia_product_export_batches bb WHERE bb.id=b;

  SET LOCAL ROLE jumia_preflight_worker;
  PERFORM set_config('request.jwt.claims',pg_temp.claim_scope_claims(claim),true);
  ASSERT public.resolve_jumia_preflight_claim_scope(claim) IS NULL,'effective role alone cannot resolve';
  RESET ROLE;
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_worker;
  signed:=pg_temp.claim_scope_claims(claim);
  PERFORM set_config('request.jwt.claims',signed,true);
  ASSERT NOT public.finish_jumia_export_preflight(claim,'{"kind":"absent"}'),'scope context cannot finish';
  FOR mode IN SELECT unnest(ARRAY['aud','role','jumia_preflight_environment','jumia_preflight_claim_token','jti','iat','exp']) LOOP
    bad:=signed::jsonb||jsonb_build_object(mode,CASE mode
      WHEN 'jumia_preflight_environment' THEN to_jsonb('staging'::text)
      WHEN 'jumia_preflight_claim_token' THEN to_jsonb(gen_random_uuid())
      WHEN 'jti' THEN to_jsonb('FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF'::text)
      WHEN 'iat' THEN to_jsonb((signed::jsonb->>'iat')::numeric+0.5)
      WHEN 'exp' THEN to_jsonb((signed::jsonb->>'iat')::bigint+16)
      ELSE to_jsonb('other'::text) END);
    PERFORM set_config('request.jwt.claims',bad::text,true);
    ASSERT public.resolve_jumia_preflight_claim_scope(claim) IS NULL,mode||' exact JWT check';
  END LOOP;
  PERFORM set_config('request.jwt.claims',signed,true);
  FOR mode IN SELECT unnest(ARRAY['batchId','itemId','merchantId','integrationId','authorizationId','claimToken',
    'generation','deadline','businessClientCode','checkpoint','extra']) LOOP
    bad:=claim||jsonb_build_object(mode,gen_random_uuid());
    ASSERT public.resolve_jumia_preflight_claim_scope(bad) IS NULL,mode||' full snapshot check';
  END LOOP;
  bad:=jsonb_set(claim,'{checkpoint,scope,bindingId}',to_jsonb(gen_random_uuid()));
  ASSERT public.resolve_jumia_preflight_claim_scope(bad) IS NULL,'binding inside the nested snapshot is checked';
  ASSERT public.resolve_jumia_preflight_claim_scope('[]') IS NULL;
  ASSERT public.resolve_jumia_preflight_claim_scope(claim||jsonb_build_object('padding',repeat('x',524288))) IS NULL;

  PERFORM pg_sleep_until(proof_expiry+interval '1 millisecond');
  expected:=jsonb_build_object('epochId',e,'grantRevision','9007199254740993','tokenExpiresAt',lease);
  SET LOCAL TIME ZONE 'Africa/Lagos';
  meta:=public.resolve_jumia_preflight_claim_scope(claim);
  ASSERT meta=expected AND meta->>'tokenExpiresAt' LIKE '%+00:00',
    'only the three exact UTC/revision fields after the acquired proof expired';
  RESET SESSION AUTHORIZATION;
  SET LOCAL TIME ZONE 'UTC';
  ASSERT (SELECT to_jsonb(i)=saved_item FROM public.jumia_product_export_batch_items i WHERE i.id=target),'item unchanged';
  ASSERT (SELECT to_jsonb(rr)=saved_reservation FROM jumia_pf.reservation rr WHERE rr.item_id=target),'reservation unchanged';
  ASSERT (SELECT to_jsonb(d)=saved_destination FROM jumia_pf.destination d WHERE d.batch_id=b),'destination unchanged';
  ASSERT (SELECT to_jsonb(bb)=saved_batch FROM public.jumia_product_export_batches bb WHERE bb.id=b),'batch unchanged';

  FOR mode IN SELECT unnest(ARRAY['deadline','lifetime','completed','entitlement','grant-aba','shop-aba',
      'receipt-epoch','receipt-digest','cancelled']) LOOP
    BEGIN
      CASE mode
        WHEN 'deadline' THEN UPDATE public.jumia_product_export_batch_items SET preflight_claim_deadline=clock_timestamp() WHERE id=target;
        WHEN 'lifetime' THEN UPDATE jumia_pf.reservation SET started=clock_timestamp()-interval '48 hours' WHERE item_id=target;
        WHEN 'completed' THEN UPDATE jumia_pf.reservation SET completed=clock_timestamp() WHERE item_id=target;
        WHEN 'entitlement' THEN UPDATE public.merchants SET plan_expires_at=clock_timestamp()-interval '1 second' WHERE id=m;
        WHEN 'grant-aba' THEN
          UPDATE public.jumia_authorizations SET token_expires_at=lease+interval '1 second' WHERE id=a;
          UPDATE public.jumia_authorizations SET token_expires_at=lease WHERE id=a;
        WHEN 'shop-aba' THEN
          UPDATE public.marketplace_integrations SET marketplace_key='away' WHERE id=g;
          UPDATE public.marketplace_integrations SET marketplace_key='issuing-business' WHERE id=g;
        WHEN 'receipt-epoch','receipt-digest' THEN
          -- Deliberate impossible-in-production protected row corruption, rolled back.
          ALTER TABLE jumia_pf.proof_receipt DISABLE TRIGGER freeze_proof_receipt;
          UPDATE jumia_pf.proof_receipt SET scope=scope||CASE mode
            WHEN 'receipt-epoch' THEN jsonb_build_object('epochId',gen_random_uuid())
            ELSE jsonb_build_object('sourceDigest',repeat('f',64)) END WHERE id=r;
        WHEN 'cancelled' THEN UPDATE public.jumia_product_export_batches SET status='cancelled' WHERE id=b;
      END CASE;
      bad:=jumia_pf.snapshot(target);
      SET LOCAL SESSION AUTHORIZATION authenticator;
      SET LOCAL ROLE jumia_preflight_worker;
      PERFORM set_config('request.jwt.claims',pg_temp.claim_scope_claims(bad),true);
      ASSERT public.resolve_jumia_preflight_claim_scope(bad) IS NULL,mode||' stale or ineligible stored claim';
      RESET SESSION AUTHORIZATION;
      RAISE SQLSTATE 'P5001';
    EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  END LOOP;

  BEGIN
    UPDATE public.jumia_product_export_batch_items SET preflight_claim_deadline=clock_timestamp() WHERE id=target;
    SET LOCAL SESSION AUTHORIZATION authenticator;
    SET LOCAL ROLE jumia_preflight_worker;
    PERFORM set_config('request.jwt.claims',pg_temp.claim_scope_claims(claim),true);
    ASSERT public.claim_jumia_export_preflight('production') IS NULL,'scope context cannot claim an eligible item';
    PERFORM set_config('request.jwt.claims',pg_temp.claim_scope_claims(NULL,'server-duplicate-preflight'),true);
    successor:=public.claim_jumia_export_preflight('production');
    ASSERT successor->>'itemId'=target::text AND (successor->>'claimToken')::uuid<>tok
      AND (successor->>'generation')::bigint=(claim->>'generation')::bigint+1,
      'same eligible item reclaimed exactly once through real worker';
    PERFORM set_config('request.jwt.claims',pg_temp.claim_scope_claims(claim),true);
    ASSERT public.resolve_jumia_preflight_claim_scope(claim) IS NULL,'previous lease cannot prepare a successor page';
    PERFORM set_config('request.jwt.claims',pg_temp.claim_scope_claims(successor),true);
    ASSERT public.resolve_jumia_preflight_claim_scope(successor)=expected,'fresh successor can resolve';
    RESET SESSION AUTHORIZATION;
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;

  -- Old acceptance can get a valid claim via the existing compatibility
  -- worker/stamp paths, but may not use the new protected metadata resolver.
  BEGIN
    DELETE FROM jumia_pf.reservation WHERE item_id=target;
    UPDATE public.jumia_product_export_batches SET status='preflight_blocked' WHERE id=b;
    r:=gen_random_uuid(); t:=clock_timestamp();
    INSERT INTO jumia_pf.proof_receipt(id,scope,observed_at,expires_at)
      VALUES(r,jumia_pf.proof_scope(legacy,'production'),t,t+interval '20 seconds');
    SET LOCAL SESSION AUTHORIZATION authenticator;
    SET LOCAL ROLE jumia_preflight_proof_writer;
    PERFORM set_config('request.jwt.claims',pg_temp.observation_claims('stamp-receipt',r,legacy),true);
    ASSERT public.stamp_jumia_preflight_proof(r),'compatibility stamp is unchanged';
    SET LOCAL ROLE jumia_preflight_worker;
    PERFORM set_config('request.jwt.claims',pg_temp.claim_scope_claims(NULL,'server-duplicate-preflight'),true);
    successor:=public.claim_jumia_export_preflight('production');
    ASSERT successor->>'batchId'=legacy::text,'legacy worker claim still exists';
    PERFORM set_config('request.jwt.claims',pg_temp.claim_scope_claims(successor),true);
    ASSERT public.resolve_jumia_preflight_claim_scope(successor) IS NULL,'unanchored batch never resolves';
    RESET SESSION AUTHORIZATION;
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;

  PERFORM pg_sleep_until(lease+interval '1 millisecond');
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_worker;
  PERFORM set_config('request.jwt.claims',pg_temp.claim_scope_claims(claim),true);
  ASSERT public.resolve_jumia_preflight_claim_scope(claim) IS NULL,'live claim cannot revive naturally expired grant lease';
  RESET SESSION AUTHORIZATION;
END $test$;

ROLLBACK;
