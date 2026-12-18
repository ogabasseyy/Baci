-- Synthetic database-owner fixture only. No scheduler grant or provider.
BEGIN;
SET LOCAL plpgsql.check_asserts=on;
DO $test$
DECLARE
  actor uuid:=gen_random_uuid(); tenant uuid:=gen_random_uuid(); shop uuid:=gen_random_uuid();
  product uuid:=gen_random_uuid(); mapping uuid:=gen_random_uuid(); integration uuid:=gen_random_uuid();
  sid uuid:='00000000-0000-4000-8000-000000002001'; seller text:=' Écran-新 "XL" ';
  authority uuid; exchange uuid; b uuid; l uuid; proof uuid; permit uuid; n numeric; now_at timestamptz;
  mode text; scenario text; role_name text; reply jsonb; approved jsonb; payload bytea;
  client_binding bytea:=sha256('synthetic client only'::bytea);
  envelope bytea:=sha256('synthetic sealed bytes only'::bytea);
  wire text:=encode(sha256(convert_to(
    $wire${"products":[{"sellerSku":" Écran-新 \"XL\" ","id":"00000000-0000-4000-8000-000000002001","stock":11}]}$wire$,
    'UTF8')),'hex');
BEGIN
  ASSERT to_regprocedure('jumia_stock_private.commit_source_stock_attempt(uuid,uuid,uuid,uuid,uuid,numeric,numeric,text)')
    IS NOT NULL, 'an approved source frame has no atomic commit and quota handoff';
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_quota_reserver','jumia_credential_loader'] LOOP
    ASSERT NOT has_function_privilege(role_name,
      'jumia_stock_private.commit_source_stock_attempt(uuid,uuid,uuid,uuid,uuid,numeric,numeric,text)','EXECUTE');
    ASSERT NOT has_table_privilege(role_name,'jumia_stock_private.dispatch_receipt','SELECT,INSERT,UPDATE,DELETE,TRUNCATE');
  END LOOP;
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(actor,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
      actor||'@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',actor::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(tenant,actor,actor||'@example.test','Synthetic stock handoff',actor::text,'pro','[]');
  INSERT INTO public.products(id,merchant_id,name,price,stock,stock_quantity) VALUES(product,tenant,'Stock',100,11,0);
  payload:=sha256(convert_to(jsonb_build_array(jsonb_build_object(
    'mappingId',mapping,'sellerSku',seller,'id',sid,'stock',11))::text,'UTF8'));
  TRUNCATE jumia_quota_private.slots;
  FOREACH scenario IN ARRAY ARRAY['wrong-authority','wrong-wire','drift','alias','already-staged','no-quota','async-commit',
    'pending-oauth','rebound-oauth','early-oauth','unbound-oauth','oauth','self'] LOOP
    BEGIN
      mode:=CASE WHEN scenario IN ('oauth','pending-oauth','rebound-oauth','early-oauth','unbound-oauth')
        THEN 'oauth' ELSE 'self_authorization' END;
      now_at:=clock_timestamp(); n:=floor(extract(epoch FROM now_at));
      b:=gen_random_uuid(); l:=gen_random_uuid(); proof:=gen_random_uuid(); permit:=gen_random_uuid();
      authority:=gen_random_uuid(); exchange:=gen_random_uuid();
      IF mode='self_authorization' THEN
        INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
          VALUES(authority,tenant,repeat('c',64),repeat('s',64),now_at+interval '1 hour',1);
      END IF;
      INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,connection_method,marketplace_key,country_code,
        is_active,jumia_authorization_id,sync_config)
      VALUES(integration,tenant,'jumia',shop::text,mode,CASE WHEN mode='oauth' THEN 'oauth' ELSE 'jumia-ng' END,'NG',
        true,CASE WHEN mode='self_authorization' THEN authority END,'{"stock":true}');
      IF mode='oauth' THEN
        INSERT INTO jumia_oauth_private.verified_exchange(id,family_id,merchant_id,environment,client_binding,shop_count,
          sealed_sha256,verified_at,expires_at,token_expires_at)
        VALUES(exchange,authority,tenant,'staging',client_binding,1,sha256(envelope),now_at,now_at+interval '20 seconds',now_at+interval '1 hour');
        INSERT INTO jumia_oauth_private.verified_exchange_shop(exchange_id,integration_id,shop_id) VALUES(exchange,integration,shop);
        ASSERT jumia_oauth_private.enroll_family(exchange,tenant,'staging',client_binding,envelope)=authority;
      END IF;
      INSERT INTO public.jumia_product_mappings(id,merchant_id,product_id,jumia_sku,jumia_shop_id,marketplace_key,
        jumia_seller_sku,jumia_product_id,sync_status,is_active,sync_inventory)
      VALUES(mapping,tenant,product,'synthetic assignment',shop::text,CASE WHEN mode='oauth' THEN 'oauth' ELSE 'jumia-ng' END,
        seller,product::text,'synced',true,true);
      INSERT INTO jumia_stock_private.batch(id,lease_id,proof_id,lease_until,proof_until,environment,merchant_id,integration_id,
        shop_id,marketplace_key,connection_type,credential_revision,payload_sha256)
      VALUES(b,l,proof,now_at+interval '22 seconds',now_at+interval '20 seconds','staging',tenant,integration,shop,'jumia-ng',mode,1,payload);
      approved:=jsonb_build_array(jsonb_build_object('mappingId',mapping,'localProductId',product,'localVariantId',NULL,
        'sellerSku',seller,'referenceId',product,'outboundSid',sid));
      INSERT INTO jumia_stock_private.source_approval(batch_id,lease_id,proof_id,environment,merchant_id,integration_id,
        shop_id,marketplace_key,connection_type,credential_revision,authorization_id,oauth_family_id,
        country_code,observed_at,expires_at,receipt_sha256,targets)
      VALUES(b,l,proof,'staging',tenant,integration,shop,'jumia-ng',mode,1,CASE WHEN mode='self_authorization' THEN authority END,
        CASE WHEN scenario='rebound-oauth' THEN gen_random_uuid()
          WHEN mode='oauth' AND scenario<>'unbound-oauth' THEN authority END,
        'NG',CASE WHEN scenario='early-oauth' THEN now_at ELSE clock_timestamp() END,
        now_at+interval '18 seconds',sha256('synthetic exact provider evidence'::bytea),approved);
      ASSERT jumia_stock_private.prepare_source_frame(b);
      IF scenario='drift' THEN UPDATE public.products SET stock=19 WHERE id=product; END IF;
      IF scenario='alias' THEN
        INSERT INTO public.jumia_product_mappings(id,merchant_id,product_id,jumia_sku,jumia_shop_id,marketplace_key,
          jumia_seller_sku,jumia_product_id,sync_status,is_active,sync_inventory)
        VALUES(gen_random_uuid(),tenant,product,'synthetic alias',shop::text,'jumia-other',seller,sid::text,'synced',true,true);
      END IF;
      IF scenario='pending-oauth' THEN
        ASSERT (SELECT count(*)=1 FROM jumia_oauth_private.claim_refresh(
          authority,tenant,'staging',client_binding,integration,shop,1,clock_timestamp()+interval '15 seconds'));
      END IF;
      IF scenario='already-staged' THEN
        INSERT INTO jumia_stock_private.batch_member(batch_id,mapping_id,seller_sku,product_id,stock)
        VALUES(b,mapping,seller,sid,11);
      END IF;
      IF scenario='async-commit' THEN PERFORM set_config('synchronous_commit','off',true); END IF;
      reply:=jumia_stock_private.commit_source_stock_attempt(b,l,proof,
        CASE WHEN scenario='wrong-authority' THEN gen_random_uuid() ELSE authority END,permit,n,
        CASE WHEN scenario='no-quota' THEN n-1 ELSE n+15 END,
        CASE WHEN scenario='wrong-wire' THEN repeat('0',64) ELSE wire END);
      IF scenario IN ('self','oauth') THEN
        ASSERT reply IS NOT NULL,scenario||' was not admitted';
        ASSERT reply->>'leaseId'=l::text AND reply->>'batchId'=b::text AND reply->>'proofId'=proof::text
          AND reply->>'authorityId'=authority::text AND reply->>'permitId'=permit::text
          AND reply->>'wireSha256'=wire AND reply->>'status'='provisional', 'a statement may return only provisional evidence';
        ASSERT EXISTS (SELECT FROM jumia_stock_private.dispatch_receipt r WHERE r.batch_id=b AND r.wire_sha256=decode(wire,'hex')
          AND r.attempt_id=(reply->>'attemptId')::uuid);
        ASSERT (SELECT state='unknown' AND quota_jti=permit FROM jumia_stock_private.batch WHERE id=b);
        ASSERT (SELECT count(*)=1 FROM jumia_quota_private.slots);
        -- Only the fresh socket harness opts into a real commit and then
        -- throws away the statement receipt. Registered CI fixtures roll back.
        IF scenario='self' AND current_setting('test.jumia_stock_verify_commit',true)='on' THEN EXIT; END IF;
        ASSERT jumia_stock_private.commit_source_stock_attempt(b,l,proof,authority,gen_random_uuid(),n,n+15,wire) IS NULL,
          'discarding a committed receipt cannot release a second provider send';
        ASSERT (SELECT count(*)=1 FROM jumia_quota_private.slots);
      ELSE
        ASSERT reply IS NULL,scenario||' authorized a send';
        ASSERT NOT EXISTS (SELECT FROM jumia_stock_private.dispatch_receipt WHERE batch_id=b);
        ASSERT (SELECT state='new' FROM jumia_stock_private.batch WHERE id=b);
        ASSERT (SELECT count(*) FROM jumia_stock_private.batch_member WHERE batch_id=b)
          =CASE WHEN scenario='already-staged' THEN 1 ELSE 0 END,'denial left partially staged members';
        ASSERT (SELECT count(*)=0 FROM jumia_quota_private.slots);
      END IF;
      RAISE SQLSTATE 'PT001';
    EXCEPTION WHEN SQLSTATE 'PT001' THEN NULL;
    END;
  END LOOP;
END $test$;
SELECT 'ok - exact stock source admission, quota and one-shot attempt are atomic';
SELECT coalesce(current_setting('test.jumia_stock_verify_commit',true)='on',false) AS stock_commit_fixture \gset
\if :stock_commit_fixture
COMMIT;
\else
ROLLBACK;
\endif
