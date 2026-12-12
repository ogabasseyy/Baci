-- Provider responses/JWT signatures are not part of this SQL-only witness.
-- All selection, acceptance, enrollment, receipt and claim rows come from RPCs.
BEGIN;
SET LOCAL TIME ZONE 'UTC';

CREATE TEMP TABLE jumia_intent_e2e (
  user_id uuid, merchant_id uuid, integration_id uuid, grant_id uuid,
  product_id uuid, variant_id uuid, category_id uuid, selection_id uuid,
  source_version text, request jsonb, historical_batch uuid, epoch_id uuid, grant_expiry timestamptz
) ON COMMIT DROP;

CREATE FUNCTION pg_temp.e2e_proof_claims(p_purpose text,p_jti uuid,p_target uuid DEFAULT NULL,p_batch uuid DEFAULT NULL)
RETURNS text LANGUAGE sql AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('role','jumia_preflight_proof_writer','aud','jumia-preflight-proof',
    'jumia_proof_context',p_purpose,'jumia_proof_environment','production','jumia_proof_target',p_target,
    'jumia_proof_batch',p_batch,'iat',t,'exp',t+15,'jti',p_jti))::text
  FROM (SELECT floor(extract(epoch FROM clock_timestamp())) t) fixture
$$;
CREATE FUNCTION pg_temp.e2e_worker_claims(p_purpose text,p_claim jsonb DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('role','jumia_preflight_worker','aud','authenticated',
    'jumia_preflight_context',p_purpose,'jumia_preflight_environment',p_claim->>'environment',
    'jumia_preflight_claim_token',p_claim->>'claimToken','iat',t,'exp',t+15,'jti',gen_random_uuid()))::text
  FROM (SELECT floor(extract(epoch FROM clock_timestamp())) t) fixture
$$;
GRANT EXECUTE ON FUNCTION pg_temp.e2e_proof_claims(text,uuid,uuid,uuid) TO jumia_preflight_proof_writer;
GRANT EXECUTE ON FUNCTION pg_temp.e2e_worker_claims(text,jsonb) TO jumia_preflight_worker;

DO $accept_before_enrollment$
DECLARE
  u uuid:=gen_random_uuid(); m uuid:=gen_random_uuid(); g uuid:=gen_random_uuid(); a uuid:=gen_random_uuid();
  p uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); s uuid;
  lease_expiry timestamptz:=clock_timestamp()+interval '1 hour';
  selection_count int; version text; request jsonb; accepted record;
BEGIN
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data)
    VALUES(u,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
      'jumia-intent-e2e@example.test',now(),now(),'{}','{}');
  PERFORM set_config('app.audit_actor_user_id',u::text,true);
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,plan_tier,premium_features)
    VALUES(m,u,'jumia-intent-e2e@example.test','Jumia intent E2E','jumia-intent-e2e','pro','[]');
  INSERT INTO public.categories(id,merchant_id,name,slug,is_active) VALUES(c,m,'Gaming','gaming',true);
  INSERT INTO public.products(id,merchant_id,name,description,price,status,sku,stock,stock_quantity,
    manage_stock,has_variants,category,category_id,images)
    VALUES(p,m,'Controller','Controller',12000,'active','R3-E2E-PARENT',5,5,true,true,'Gaming',c,'[]');
  INSERT INTO public.product_variants(id,product_id,merchant_id,attributes,sku,stock_quantity,is_inventory_anchor)
    VALUES(v,p,m,'{"finish":"black"}','R3-E2E-VARIANT',5,false);
  INSERT INTO public.jumia_authorizations(id,merchant_id,client_key_hash,credential_ciphertext,token_expires_at,rotation_version)
    VALUES(a,m,repeat('d',64),repeat('x',64),lease_expiry,9007199254740993);
  INSERT INTO public.marketplace_integrations(id,merchant_id,platform,shop_id,marketplace_key,country_code,
    is_active,connection_method,jumia_authorization_id)
    VALUES(g,m,'jumia','intent-e2e-shop','intent-e2e-client','NG',true,'self_authorization',a);
  SET LOCAL app.audit_actor_user_id TO DEFAULT;

  PERFORM set_config('request.jwt.claim.sub',u::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',u)::text,true);
  SET LOCAL ROLE authenticated;
  SELECT selection_id,total INTO s,selection_count FROM public.create_jumia_product_export_selection(m,c);
  ASSERT s IS NOT NULL AND selection_count=1,'real authenticated selection captures one Gaming product';
  SELECT source_version INTO version FROM public.jumia_product_export_selection_items WHERE selection_id=s AND product_id=p;
  ASSERT version~'^[0-9a-f]{64}$','caller uses the real selection source version';
  request:=jsonb_build_object('merchantId',m,'integrationId',g,'businessClientCode','intent-e2e-client',
    'idempotencyKey','intent-e2e-before-enrollment','selectionId',s,'sourceCategoryId',c,
    'productIds',jsonb_build_array(p),'sourceVersions',jsonb_build_array(jsonb_build_object('productId',p,'sourceVersion',version)),
    'items',jsonb_build_array(jsonb_build_object('productId',p,'variantId',v,'parentSku','R3-E2E-VARIANT',
      'sellerSku','R3-E2E-VARIANT','jumiaCategoryCode','1900','mappingIntent','{}'::jsonb)));
  ASSERT NOT has_function_privilege(current_user,'public.begin_jumia_preflight_shops_observation(text,uuid)','EXECUTE'),
    'effective authenticated role has no enrollment EXECUTE';
  BEGIN
    PERFORM public.begin_jumia_preflight_shops_observation('production',g);
    RAISE EXCEPTION 'authenticated acceptance principal unexpectedly has enrollment EXECUTE';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SELECT * INTO accepted FROM public.create_jumia_product_export_batch_intent(request);
  ASSERT accepted.batch_id IS NOT NULL AND accepted.status='preflight' AND accepted.total_items=1 AND NOT accepted.replayed,
    'old intent really accepted with original inert response';
  RESET ROLE;
  ASSERT NOT EXISTS (SELECT FROM jumia_pf.batch_connection_epoch WHERE batch_id=accepted.batch_id),
    'acceptance before enrollment has no anchor';
  INSERT INTO pg_temp.jumia_intent_e2e VALUES(u,m,g,a,p,v,c,s,version,request,accepted.batch_id,NULL,lease_expiry);
END $accept_before_enrollment$;

DO $enroll$
DECLARE
  f pg_temp.jumia_intent_e2e%ROWTYPE; scope jsonb; ticket jsonb; observation_id uuid; epoch uuid;
BEGIN
  SELECT * INTO STRICT f FROM pg_temp.jumia_intent_e2e;
  scope:=jsonb_build_object('merchantId',f.merchant_id,'integrationId',f.integration_id,'authorizationId',f.grant_id,
    'environment','production','origin','https://vendor-api.jumia.com','shopId','intent-e2e-shop',
    'businessClientCode','intent-e2e-client','countryCode','NG');
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  ASSERT NOT has_function_privilege(current_user,'public.create_jumia_product_export_batch_intent(jsonb)','EXECUTE'),
    'effective proof role has no authenticated acceptance EXECUTE';
  BEGIN
    PERFORM public.create_jumia_product_export_batch_intent(f.request);
    RAISE EXCEPTION 'proof principal unexpectedly has authenticated acceptance EXECUTE';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claims',pg_temp.e2e_proof_claims('begin-enrollment',gen_random_uuid(),f.integration_id),true);
  ticket:=public.begin_jumia_preflight_shops_observation('production',f.integration_id);
  ASSERT ticket-ARRAY['observationId','openedAt','expiresAt']=jsonb_build_object('kind','enrollment',
    'scope',scope,'grantRevision','9007199254740993')
    AND (ticket->>'expiresAt')::timestamptz=(ticket->>'openedAt')::timestamptz+interval '30 seconds',
    'enrollment ticket is exact metadata and a 30s window only';
  observation_id:=(ticket->>'observationId')::uuid;
  PERFORM set_config('request.jwt.claims',pg_temp.e2e_proof_claims('observe-accepted-proof',observation_id),true);
  ASSERT public.record_jumia_preflight_shops_observation(observation_id) IS NULL,'receipt purpose cannot enroll';
  PERFORM set_config('request.jwt.claims',pg_temp.e2e_proof_claims('observe-enrollment',observation_id),true);
  epoch:=public.record_jumia_preflight_shops_observation(observation_id);
  ASSERT epoch IS NOT NULL AND epoch<>observation_id,'exact observation created a distinct epoch';
  PERFORM set_config('request.jwt.claims',pg_temp.e2e_proof_claims('read-anchored-candidate',gen_random_uuid()),true);
  ASSERT public.read_jumia_preflight_proof_candidate('production') IS NULL,'old real acceptance is still undiscoverable';
  RESET SESSION AUTHORIZATION;
  ASSERT (SELECT e.established_at>b.created_at AND NOT e.invalidated FROM jumia_pf.connection_epoch e
    CROSS JOIN public.jumia_product_export_batches b WHERE e.epoch_id=epoch AND b.id=f.historical_batch);
  UPDATE pg_temp.jumia_intent_e2e SET epoch_id=epoch;
END $enroll$;

\ir jumia_preflight_intent_e2e_prove_and_claim.inc.sql

ROLLBACK;
