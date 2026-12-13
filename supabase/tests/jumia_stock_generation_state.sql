-- Disposable owner fixtures; no outbound request or permission changes.
BEGIN;
SET LOCAL plpgsql.check_asserts=on;

CREATE FUNCTION pg_temp.generation_frame(p_integration uuid,p_mapping uuid,p_sid uuid,p_stock integer,p_env text DEFAULT 'staging')
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE b uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); proof uuid:=gen_random_uuid(); t timestamptz:=clock_timestamp();
  i public.marketplace_integrations%ROWTYPE; m public.jumia_product_mappings%ROWTYPE; wire jsonb;
BEGIN
  SELECT * INTO STRICT i FROM public.marketplace_integrations WHERE id=p_integration;
  SELECT * INTO STRICT m FROM public.jumia_product_mappings WHERE id=p_mapping;
  wire:=jsonb_build_array(jsonb_build_object('mappingId',m.id,'sellerSku',m.jumia_seller_sku,'id',p_sid,'stock',p_stock));
  INSERT INTO jumia_stock_private.batch(id,lease_id,proof_id,lease_until,proof_until,environment,merchant_id,integration_id,
    shop_id,marketplace_key,connection_type,credential_revision,payload_sha256)
  VALUES(b,l,proof,t+interval '24 seconds',t+interval '22 seconds',p_env,i.merchant_id,i.id,i.shop_id::uuid,
    i.marketplace_key,i.connection_method,1,sha256(convert_to(wire::text,'UTF8')));
  INSERT INTO jumia_stock_private.source_approval(batch_id,lease_id,proof_id,environment,merchant_id,integration_id,
    shop_id,marketplace_key,connection_type,credential_revision,authorization_id,country_code,observed_at,expires_at,
    receipt_sha256,targets)
  VALUES(b,l,proof,p_env,i.merchant_id,i.id,i.shop_id::uuid,i.marketplace_key,i.connection_method,1,
    i.jumia_authorization_id,i.country_code,t,t+interval '20 seconds',sha256('synthetic approved scope'::bytea),
    jsonb_build_array(jsonb_build_object('mappingId',m.id,'localProductId',m.product_id,'localVariantId',m.variant_id,
      'sellerSku',m.jumia_seller_sku,'referenceId',m.jumia_product_id,'outboundSid',p_sid)));
  ASSERT jumia_stock_private.prepare_source_frame(b) IS TRUE,'fixture source preview must exist';
  RETURN b;
END $$;

CREATE FUNCTION pg_temp.generation_dispatch(p_batch uuid,p_authority uuid,p_wire text)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE b jumia_stock_private.batch%ROWTYPE; n numeric:=floor(extract(epoch FROM clock_timestamp())); r jsonb;
BEGIN
  SELECT * INTO STRICT b FROM jumia_stock_private.batch WHERE id=p_batch;
  r:=jumia_stock_private.commit_source_stock_attempt(b.id,b.lease_id,b.proof_id,p_authority,gen_random_uuid(),n,n+15,
    encode(sha256(convert_to(p_wire,'UTF8')),'hex'));
  ASSERT r->>'status'='provisional','fixture must use the real gated dispatch handoff';
  RETURN (r->>'attemptId')::uuid;
END $$;

CREATE FUNCTION pg_temp.generation_settle(p_batch uuid,p_attempt uuid,p_feed uuid,p_outcome text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE lease uuid:=gen_random_uuid(); outcomes jsonb;
BEGIN
  INSERT INTO jumia_stock_private.reconciliation_lease(batch_id,lease_id,expires_at)
    VALUES(p_batch,lease,clock_timestamp()+interval '20 seconds');
  SELECT jsonb_agg(jsonb_build_object('mappingId',mapping_id,'sellerSku',seller_sku,'productId',product_id,
    'stock',stock,'outcome',p_outcome)) INTO outcomes FROM jumia_stock_private.batch_member WHERE batch_id=p_batch;
  ASSERT jumia_stock_private.settle_feed(p_batch,lease,p_attempt,p_feed,outcomes) IS TRUE,'fixture must settle the exact accepted attempt';
END $$;

DO $$
DECLARE
  u uuid:=gen_random_uuid(); tenant uuid:=gen_random_uuid(); integration uuid:=gen_random_uuid();
  shop uuid:=gen_random_uuid(); grant_id uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); other_p uuid:=gen_random_uuid();
  mapping uuid:=gen_random_uuid(); other_mapping uuid:=gen_random_uuid();
  sid uuid:='00000000-0000-4000-8000-000000004201'; other_sid uuid:='00000000-0000-4000-8000-000000004202';
  a_feed uuid:=gen_random_uuid(); b_feed uuid:=gen_random_uuid(); other_feed uuid:=gen_random_uuid(); denied_feed uuid:=gen_random_uuid();
  b_dispatch uuid; b_stale uuid; a_dispatch uuid; b_fresh uuid; other_dispatch uuid; failed_dispatch uuid;
  other_observation uuid; empty_observation uuid; failure_observation uuid; attempt uuid; a_attempt uuid;
  legacy_batch uuid; legacy_lease uuid; legacy_proof uuid; legacy_feed uuid:=gen_random_uuid();
  role_name text; data jsonb; n numeric; a_generation bigint; b_generation bigint;
BEGIN
  ASSERT to_regprocedure('jumia_stock_private.read_stock_generation_state(uuid,uuid)') IS NOT NULL,
    'a fresh stock frame needs decisions from exact governed settlement history';
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','authenticator','jumia_quota_reserver','jumia_credential_loader'] LOOP
    ASSERT NOT has_function_privilege(role_name,'jumia_stock_private.read_stock_generation_state(uuid,uuid)','EXECUTE');
    ASSERT NOT has_sequence_privilege(role_name,'jumia_stock_private.stock_dispatch_generation','USAGE,SELECT,UPDATE');
  END LOOP;
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
  VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',u||'@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(tenant,u,u||'@example.test','Synthetic stock generation',u::text,'pro','[]');
  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
    VALUES(grant_id,tenant,repeat('e',64),repeat('f',64),clock_timestamp()+interval '1 hour',1);
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,is_active,
    connection_method,jumia_authorization_id,sync_config)
    VALUES(integration,tenant,'jumia',shop::text,'jumia-ng','NG',true,'self_authorization',grant_id,'{"stock":true}');
  INSERT INTO public.products(id,merchant_id,name,price,stock,stock_quantity)
    VALUES(p,tenant,'Stock target',100,9,9),(other_p,tenant,'Independent stock target',100,6,6);
  INSERT INTO public.jumia_product_mappings(id,merchant_id,product_id,jumia_sku,jumia_shop_id,marketplace_key,
    jumia_seller_sku,jumia_product_id,sync_status,is_active,sync_inventory)
  VALUES(mapping,tenant,p,'main',shop::text,'jumia-ng','main',p::text,'synced',true,true),
    (other_mapping,tenant,other_p,'other',shop::text,'jumia-ng','other',other_p::text,'synced',true,true);
  TRUNCATE jumia_quota_private.slots;

  empty_observation:=pg_temp.generation_frame(integration,mapping,sid,9);
  data:=jumia_stock_private.read_stock_generation_state(empty_observation,grant_id)->'members'->0;
  ASSERT data->>'decision'='held' AND data->>'reason'='missing_applied', 'empty history is not a verified first write';
  ASSERT jumia_stock_private.read_stock_generation_state(empty_observation,gen_random_uuid()) IS NULL;
  b_dispatch:=pg_temp.generation_frame(integration,mapping,sid,9);
  attempt:=pg_temp.generation_dispatch(b_dispatch,grant_id,
    '{"products":[{"sellerSku":"main","id":"00000000-0000-4000-8000-000000004201","stock":9}]}');
  ASSERT jumia_stock_private.record_acceptance(b_dispatch,(SELECT lease_id FROM jumia_stock_private.batch WHERE id=b_dispatch),attempt,b_feed);
  PERFORM pg_temp.generation_settle(b_dispatch,attempt,b_feed,'applied');
  b_stale:=pg_temp.generation_frame(integration,mapping,sid,9);
  data:=jumia_stock_private.read_stock_generation_state(b_stale,grant_id)->'members'->0;
  ASSERT data->>'decision'='in_sync' AND data->'lastVerifiedApplied'->>'feedId'=b_feed::text;

  other_dispatch:=pg_temp.generation_frame(integration,other_mapping,other_sid,6);
  attempt:=pg_temp.generation_dispatch(other_dispatch,grant_id,
    '{"products":[{"sellerSku":"other","id":"00000000-0000-4000-8000-000000004202","stock":6}]}');
  ASSERT jumia_stock_private.record_acceptance(other_dispatch,(SELECT lease_id FROM jumia_stock_private.batch WHERE id=other_dispatch),attempt,other_feed);
  PERFORM pg_temp.generation_settle(other_dispatch,attempt,other_feed,'applied');
  other_observation:=pg_temp.generation_frame(integration,other_mapping,other_sid,6);

  UPDATE public.products SET stock=4,stock_quantity=4 WHERE id=p;
  a_dispatch:=pg_temp.generation_frame(integration,mapping,sid,4);
  data:=jumia_stock_private.read_stock_generation_state(a_dispatch,grant_id)->'members'->0;
  ASSERT data->>'decision'='pending' AND data->>'desiredStock'='4' AND data->'lastVerifiedApplied'->>'stock'='9';
  a_attempt:=pg_temp.generation_dispatch(a_dispatch,grant_id,
    '{"products":[{"sellerSku":"main","id":"00000000-0000-4000-8000-000000004201","stock":4}]}');
  UPDATE public.products SET stock=9,stock_quantity=9 WHERE id=p;
  ASSERT jumia_stock_private.read_stock_generation_state(b_stale,grant_id) IS NULL,
    'an old preview must not clear a superseding local edit, even after quantity returns';
  b_fresh:=pg_temp.generation_frame(integration,mapping,sid,9);
  data:=jumia_stock_private.read_stock_generation_state(b_fresh,grant_id)->'members'->0;
  ASSERT data->>'decision'='held' AND data->>'reason'='unresolved', 'UNKNOWN attempt must hold the overlapping target';
  data:=jumia_stock_private.read_stock_generation_state(other_observation,grant_id)->'members'->0;
  ASSERT data->>'decision'='in_sync', 'unrelated remote listing must remain independent';
  ASSERT jumia_stock_private.record_acceptance(a_dispatch,(SELECT lease_id FROM jumia_stock_private.batch WHERE id=a_dispatch),a_attempt,a_feed);
  data:=jumia_stock_private.read_stock_generation_state(b_fresh,grant_id)->'members'->0;
  ASSERT data->>'decision'='held' AND data->>'reason'='unresolved', 'acceptance is not application';
  PERFORM pg_temp.generation_settle(a_dispatch,a_attempt,a_feed,'applied');
  SELECT dispatch_generation INTO STRICT a_generation FROM jumia_stock_private.dispatch_receipt WHERE batch_id=a_dispatch;
  SELECT dispatch_generation INTO STRICT b_generation FROM jumia_stock_private.dispatch_receipt WHERE batch_id=b_dispatch;
  ASSERT a_generation>b_generation;
  data:=jumia_stock_private.read_stock_generation_state(b_fresh,grant_id)->'members'->0;
  ASSERT data->>'decision'='pending' AND data->>'desiredStock'='9' AND data->'lastVerifiedApplied'->>'stock'='4'
    AND data->'lastVerifiedApplied'->>'feedId'=a_feed::text AND data->'lastVerifiedApplied'->>'generation'=a_generation::text,
    'late applied A makes fresh B pending even though an older receipt confirmed B';
  ASSERT jumia_stock_private.read_stock_generation_state(b_stale,grant_id) IS NULL;

  failed_dispatch:=pg_temp.generation_frame(integration,mapping,sid,9);
  attempt:=pg_temp.generation_dispatch(failed_dispatch,grant_id,
    '{"products":[{"sellerSku":"main","id":"00000000-0000-4000-8000-000000004201","stock":9}]}');
  ASSERT jumia_stock_private.record_acceptance(failed_dispatch,(SELECT lease_id FROM jumia_stock_private.batch WHERE id=failed_dispatch),attempt,denied_feed);
  PERFORM pg_temp.generation_settle(failed_dispatch,attempt,denied_feed,'failed');
  UPDATE public.products SET stock=4,stock_quantity=4 WHERE id=p;
  failure_observation:=pg_temp.generation_frame(integration,mapping,sid,4);
  data:=jumia_stock_private.read_stock_generation_state(failure_observation,grant_id)->'members'->0;
  ASSERT data->>'decision'='held' AND data->>'reason'='terminal_failed' AND data->'lastVerifiedApplied'->>'feedId'=a_feed::text,
    'failed receipt is distinct from unknown, and may never promote an old value to synchronized';
  ASSERT (SELECT state FROM jumia_stock_private.batch WHERE id=failure_observation)='new';
  ASSERT NOT EXISTS (SELECT FROM jumia_stock_private.batch_member WHERE batch_id=failure_observation);

  -- Simulate a stored receipt that did not go through the handoff. Even a
  -- valid-looking settlement and matching quantity cannot repair wrong wire evidence.
  TRUNCATE jumia_quota_private.slots;
  legacy_batch:=pg_temp.generation_frame(integration,mapping,sid,4);
  SELECT lease_id,proof_id INTO STRICT legacy_lease,legacy_proof FROM jumia_stock_private.batch WHERE id=legacy_batch;
  INSERT INTO jumia_stock_private.batch_member(batch_id,mapping_id,seller_sku,product_id,stock)
    VALUES(legacy_batch,mapping,'main',sid,4);
  n:=floor(extract(epoch FROM clock_timestamp()));
  attempt:=jumia_stock_private.claim_bound_attempt(legacy_batch,legacy_lease,legacy_proof,gen_random_uuid(),n,n+15);
  ASSERT attempt IS NOT NULL;
  INSERT INTO jumia_stock_private.dispatch_receipt(batch_id,attempt_id,authority_id,wire_sha256)
    VALUES(legacy_batch,attempt,grant_id,sha256('different wire payload'::bytea));
  ASSERT jumia_stock_private.record_acceptance(legacy_batch,legacy_lease,attempt,legacy_feed);
  PERFORM pg_temp.generation_settle(legacy_batch,attempt,legacy_feed,'applied');
  data:=jumia_stock_private.read_stock_generation_state(failure_observation,grant_id)->'members'->0;
  ASSERT data->>'decision'='held' AND data->>'reason'='unverified_history' AND data->'lastVerifiedApplied'->>'feedId'=a_feed::text,
    'a settled receipt with a mismatched stored wire hash must not become the applied baseline';

  legacy_batch:=pg_temp.generation_frame(integration,other_mapping,other_sid,6);
  legacy_feed:=gen_random_uuid();
  SELECT lease_id,proof_id INTO STRICT legacy_lease,legacy_proof FROM jumia_stock_private.batch WHERE id=legacy_batch;
  INSERT INTO jumia_stock_private.batch_member(batch_id,mapping_id,seller_sku,product_id,stock)
    VALUES(legacy_batch,other_mapping,'other',other_sid,6);
  attempt:=jumia_stock_private.claim_bound_attempt(legacy_batch,legacy_lease,legacy_proof,gen_random_uuid(),n,n+15);
  ASSERT attempt IS NOT NULL;
  INSERT INTO jumia_stock_private.dispatch_receipt(batch_id,attempt_id,authority_id,wire_sha256,dispatch_generation)
  VALUES(legacy_batch,attempt,grant_id,sha256(convert_to(
    '{"products":[{"sellerSku":"other","id":"00000000-0000-4000-8000-000000004202","stock":6}]}','UTF8')),NULL);
  ASSERT jumia_stock_private.record_acceptance(legacy_batch,legacy_lease,attempt,legacy_feed);
  PERFORM pg_temp.generation_settle(legacy_batch,attempt,legacy_feed,'applied');
  data:=jumia_stock_private.read_stock_generation_state(other_observation,grant_id)->'members'->0;
  ASSERT data->>'decision'='held' AND data->>'reason'='unverified_history' AND data->'lastVerifiedApplied'->>'feedId'=other_feed::text,
    'an unsequenced historical attempt cannot be ordered using its timestamps';
END $$;
SELECT 'ok - locked stock decisions compare fresh desired stock with exact governed applied generations';
ROLLBACK;
