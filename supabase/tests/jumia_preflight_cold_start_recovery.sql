-- Privileged synthetic seed only. The existing public RPCs exercise all transitions.
BEGIN;

CREATE FUNCTION pg_temp.jumia_cold_proof_claims(p_context text,p_batch uuid,p_receipt uuid,p_ttl int DEFAULT 15) RETURNS text
LANGUAGE sql AS $$
  SELECT jsonb_build_object('role','jumia_preflight_proof_writer','aud','jumia-preflight-proof',
    'jumia_proof_context',p_context,'jumia_proof_environment','production','jumia_proof_batch',p_batch,
    'iat',t,'exp',t+p_ttl,'jti',p_receipt)::text
  FROM (SELECT floor(extract(epoch FROM clock_timestamp())) AS t) stamp
$$;

CREATE TEMP SEQUENCE jumia_recovery_delay_seen;
-- The invoker trigger runs inside the postgres-owned stamp RPC.
GRANT USAGE ON SEQUENCE pg_temp.jumia_recovery_delay_seen TO postgres;
CREATE FUNCTION pg_temp.expire_jumia_recovery() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE expiry timestamptz;
BEGIN
  expiry:=CASE TG_ARGV[0] WHEN 'jwt' THEN
    to_timestamp((current_setting('request.jwt.claims')::jsonb->>'exp')::bigint) ELSE NEW.proof_expires_at END;
  ASSERT clock_timestamp()<expiry;
  PERFORM nextval('pg_temp.jumia_recovery_delay_seen');
  PERFORM pg_sleep_until(expiry+interval '1 millisecond');
  RETURN NEW;
END $$;

DO $test$
<<fixture>>
DECLARE
  u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); a uuid:=gen_random_uuid();
  g uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
  b uuid:=gen_random_uuid(); e uuid:=gen_random_uuid(); j uuid:=gen_random_uuid();
  old_id uuid:=gen_random_uuid(); overlap_id uuid:=gen_random_uuid(); new_id uuid:=gen_random_uuid();
  delayed_id uuid:=gen_random_uuid(); bad_id uuid:=gen_random_uuid();
  scope jsonb; observed timestamptz; expiry timestamptz; new_expiry timestamptz;
  mode text; issued bigint; page jsonb;
BEGIN
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
      'jumia-cold-fixture@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,'jumia-cold-fixture@example.test','Proof cold fixture','jumia-cold-fixture','pro','[]');
  INSERT INTO public.categories(id,merchant_id,name,slug,is_active) VALUES(c,m,'Gaming','gaming',true);
  INSERT INTO public.products(id,merchant_id,name,description,price,status,sku,stock,stock_quantity,
    manage_stock,has_variants,category,category_id,images)
    VALUES(p,m,'Controller','Controller',12000,'active','COLD-RECOVERY',5,5,true,false,'Gaming',c,'[]');
  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at)
    VALUES(a,m,repeat('d',64),repeat('x',64),now()+interval '1 hour');
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
    is_active,connection_method,jumia_authorization_id)
    VALUES(g,m,'jumia','jumia-cold-shop','jumia-cold-business','NG',true,'self_authorization',a);
  INSERT INTO jumia_pf.connection_epoch(epoch_id,integration_id,authorization_id,merchant_id,environment,
    shop_id,business_client_code,country_code,established_at)
    VALUES(e,g,a,m,'production','jumia-cold-shop','jumia-cold-business','NG',now()-interval '1 minute');
  INSERT INTO public.jumia_product_export_batches(id,merchant_id,integration_id,jumia_shop_id,business_client_code,
    country_code,selection_id,source_category_id,idempotency_key,request_contract,request_fingerprint,total_items)
    VALUES(b,m,g,'jumia-cold-shop','jumia-cold-business','NG',gen_random_uuid(),c,b::text,'{}',repeat('c',64),1);
  INSERT INTO public.jumia_product_export_batch_items(batch_id,merchant_id,source_product_id,product_id,
    source_version,parent_sku,seller_sku,jumia_category_code,mapping_intent)
    VALUES(b,m,p,p,private.jumia_product_export_source_version_v1(m,p),'COLD-RECOVERY','COLD-RECOVERY','1900','{}');
    -- Simulate the protected handoff for this direct SQL fixture only.
    INSERT INTO private.jumia_verified_batch_handoffs_v1(batch_id,shop_id,confirmation)
      SELECT x.id,x.jumia_shop_id,jumia_pf.expected_handoff(x.id)
      FROM public.jumia_product_export_batches x WHERE x.id = b;
  SET LOCAL app.audit_actor_user_id TO DEFAULT;

  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.jumia_cold_proof_claims('read-candidate',b,j),true);
  scope:=public.read_jumia_preflight_proof_candidate('production');
  ASSERT scope->>'batchId'=b::text AND scope->>'epochId'=e::text,'initial exact candidate exists';
  RESET SESSION AUTHORIZATION;

  observed:=clock_timestamp(); expiry:=observed+interval '1 second';
  INSERT INTO jumia_pf.proof_receipt(id,scope,observed_at,expires_at) VALUES
    (old_id,scope,observed,expiry),(overlap_id,scope,observed,observed+interval '20 seconds');
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.jumia_cold_proof_claims('stamp-receipt',b,old_id),true);
  ASSERT public.stamp_jumia_preflight_proof(old_id),'the first receipt actually stamped';
  PERFORM set_config('request.jwt.claims',pg_temp.jumia_cold_proof_claims('read-candidate',b,j),true);
  ASSERT public.read_jumia_preflight_proof_candidate('production') IS NULL,'current receipt stays out of proof polling';
  RESET SESSION AUTHORIZATION;
  PERFORM pg_sleep_until(expiry+interval '1 millisecond');

  -- No worker reached the first stamp. The expired link is not a permanent tombstone.
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.jumia_cold_proof_claims('read-candidate',b,j),true);
  ASSERT public.read_jumia_preflight_proof_candidate('production')=scope,
    'expired untouched destination is once again a candidate for its exact original scope';
  PERFORM set_config('request.jwt.claims',pg_temp.jumia_cold_proof_claims('stamp-receipt',b,old_id),true);
  ASSERT NOT public.stamp_jumia_preflight_proof(old_id),'lost acknowledgement cannot extend the old receipt';
  PERFORM set_config('request.jwt.claims',pg_temp.jumia_cold_proof_claims('stamp-receipt',b,overlap_id),true);
  ASSERT NOT public.stamp_jumia_preflight_proof(overlap_id),'new observation must be after the missed first window';
  RESET SESSION AUTHORIZATION;

  observed:=clock_timestamp(); new_expiry:=observed+interval '20 seconds';
  INSERT INTO jumia_pf.proof_receipt(id,scope,observed_at,expires_at) VALUES
    (new_id,scope,observed,new_expiry),
    (bad_id,scope||jsonb_build_object('epochId',gen_random_uuid()),observed,new_expiry);
  FOR mode IN SELECT unnest(ARRAY['other-epoch','source','reservation','attempted','invalidated','terminal','cancelled','moved','rotated']) LOOP
    BEGIN
      CASE mode
        WHEN 'source' THEN UPDATE public.products SET name='Drifted source' WHERE id=p;
        WHEN 'reservation' THEN
          INSERT INTO jumia_pf.reservation(environment,shop,sku,item_id,batch_id,merchant_id)
          SELECT 'production','jumia-cold-shop',seller_sku,id,batch_id,merchant_id
            FROM public.jumia_product_export_batch_items WHERE batch_id=b;
        WHEN 'attempted' THEN
          UPDATE public.jumia_product_export_batch_items SET preflight_claim_generation=1 WHERE batch_id=b;
        WHEN 'invalidated' THEN UPDATE jumia_pf.destination SET invalidated=true WHERE batch_id=b;
        WHEN 'terminal' THEN UPDATE public.jumia_product_export_batches SET status='preflight_blocked' WHERE id=b;
        WHEN 'cancelled' THEN
          PERFORM set_config('request.jwt.claim.sub',u::text,true);
          SET LOCAL ROLE authenticated;
          ASSERT (SELECT status FROM public.cancel_jumia_product_export_batch(m,b))='cancelled';
          RESET ROLE;
        WHEN 'moved' THEN
          UPDATE public.marketplace_integrations SET shop_id='moved' WHERE id=g;
          UPDATE public.marketplace_integrations SET shop_id='jumia-cold-shop' WHERE id=g;
        WHEN 'rotated' THEN
          UPDATE public.jumia_authorizations SET credential_ciphertext=repeat('y',64) WHERE id=a;
        ELSE NULL;
      END CASE;
      SET LOCAL SESSION AUTHORIZATION authenticator;
      SET LOCAL ROLE jumia_preflight_proof_writer;
      IF mode<>'other-epoch' THEN
        PERFORM set_config('request.jwt.claims',pg_temp.jumia_cold_proof_claims('read-candidate',b,j),true);
        ASSERT public.read_jumia_preflight_proof_candidate('production') IS NULL,mode||' must not be polled';
      END IF;
      PERFORM set_config('request.jwt.claims',pg_temp.jumia_cold_proof_claims('stamp-receipt',b,
        CASE mode WHEN 'other-epoch' THEN bad_id ELSE new_id END),true);
      ASSERT NOT public.stamp_jumia_preflight_proof(CASE mode WHEN 'other-epoch' THEN bad_id ELSE new_id END),
        mode||' cannot replace a spent receipt';
      RESET SESSION AUTHORIZATION;
      ASSERT (SELECT proof_receipt_id=old_id FROM jumia_pf.destination WHERE batch_id=b);
      RAISE SQLSTATE 'P5001';
    EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  END LOOP;

  INSERT INTO jumia_pf.proof_receipt(id,scope,observed_at,expires_at)
    VALUES(delayed_id,scope,clock_timestamp(),clock_timestamp()+interval '1 second');
  CREATE TRIGGER zz_expire_test_replacement BEFORE UPDATE ON jumia_pf.destination
    FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_jumia_recovery('receipt');
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.jumia_cold_proof_claims('stamp-receipt',b,delayed_id),true);
  ASSERT NOT public.stamp_jumia_preflight_proof(delayed_id),'expiry inside replacement rolls it back';
  RESET SESSION AUTHORIZATION;
  DROP TRIGGER zz_expire_test_replacement ON jumia_pf.destination;
  ASSERT (SELECT is_called FROM pg_temp.jumia_recovery_delay_seen),'replacement actually ran and waited';
  ASSERT (SELECT proof_receipt_id=old_id AND proof_expires_at=expiry FROM jumia_pf.destination WHERE batch_id=b);

  CREATE TRIGGER aa_expire_test_recovery_claims BEFORE UPDATE ON jumia_pf.destination
    FOR EACH ROW EXECUTE FUNCTION pg_temp.expire_jumia_recovery('jwt');
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.jumia_cold_proof_claims('stamp-receipt',b,new_id,2),true);
  ASSERT NOT public.stamp_jumia_preflight_proof(new_id),'JWT expiry before the replacement guard is a safe rejection';
  RESET SESSION AUTHORIZATION;
  DROP TRIGGER aa_expire_test_recovery_claims ON jumia_pf.destination;
  ASSERT (SELECT last_value=2 FROM pg_temp.jumia_recovery_delay_seen),'JWT expired inside the attempted replacement';
  ASSERT (SELECT proof_receipt_id=old_id AND proof_expires_at=expiry FROM jumia_pf.destination WHERE batch_id=b);

  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.jumia_cold_proof_claims('stamp-receipt',b,new_id),true);
  ASSERT public.stamp_jumia_preflight_proof(new_id),'fresh independent same-epoch proof replaces the expired link';
  ASSERT public.stamp_jumia_preflight_proof(new_id),'recovered receipt replay is a no-op';
  RESET SESSION AUTHORIZATION;
  ASSERT (SELECT proof_receipt_id=new_id AND proof_expires_at=new_expiry AND NOT acquired
    FROM jumia_pf.destination WHERE batch_id=b);
  ASSERT (SELECT expires_at=expiry AND observed_at<observed AND proof_receipt.scope=fixture.scope
    FROM jumia_pf.proof_receipt WHERE id=old_id),'original evidence remains immutable';
  ASSERT NOT EXISTS (SELECT FROM jumia_pf.reservation WHERE batch_id=b),'proof replacement does not claim or reserve';

  BEGIN
    UPDATE public.products SET sku='COLD-DRIFTED' WHERE id=p;
    issued:=floor(extract(epoch FROM clock_timestamp()));
    SET LOCAL SESSION AUTHORIZATION authenticator;
    SET LOCAL ROLE jumia_preflight_worker;
    PERFORM set_config('request.jwt.claims',jsonb_build_object('role','jumia_preflight_worker',
      'jumia_preflight_context','server-duplicate-preflight','jti',gen_random_uuid(), 'iat',issued,'exp',issued+15)::text,true);
    ASSERT public.claim_jumia_export_preflight('production') IS NULL,'locked source drift cannot acquire the scope';
    RESET SESSION AUTHORIZATION;
    ASSERT (SELECT rejected_cold_receipt_id=new_id AND NOT acquired AND NOT invalidated
      FROM jumia_pf.destination WHERE batch_id=b),'only this exact receipt was retired from cold claim';
    ASSERT NOT EXISTS (SELECT FROM jumia_pf.reservation WHERE batch_id=b);
    UPDATE public.products SET sku='COLD-RECOVERY' WHERE id=p;
    SET LOCAL SESSION AUTHORIZATION authenticator;
    SET LOCAL ROLE jumia_preflight_worker;
    ASSERT public.claim_jumia_export_preflight('production') IS NULL,'restored source cannot reuse a retired receipt';
    RESET SESSION AUTHORIZATION;
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;

  issued:=floor(extract(epoch FROM clock_timestamp()));
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_worker;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('role','jumia_preflight_worker',
    'jumia_preflight_context','server-duplicate-preflight','jti',gen_random_uuid(), 'iat',issued,'exp',issued+15)::text,true);
  page:=public.claim_jumia_export_preflight('production');
  ASSERT page->>'batchId'=b::text AND page->>'generation'='1','existing worker reaches the recovered first page';
  RESET SESSION AUTHORIZATION;
  ASSERT (SELECT acquired AND proof_receipt_id=new_id FROM jumia_pf.destination WHERE batch_id=b);
  ASSERT (SELECT count(*)=1 FROM jumia_pf.reservation WHERE batch_id=b),'only the worker acquires the complete SKU scope';
END $test$;
ROLLBACK;
