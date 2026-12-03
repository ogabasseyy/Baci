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

-- Real acceptance uses statement_timestamp(); use a new top-level statement
-- after enrollment's clock_timestamp() rather than an artificially old clock.
DO $accept_prove_and_claim$
DECLARE
  f pg_temp.jumia_intent_e2e%ROWTYPE; accepted record; replay record; b uuid; item uuid;
  observation_id uuid; receipt uuid; candidate jsonb; ticket jsonb; first_claim jsonb; next_claim jsonb;
  fp text; expected_scope jsonb; metadata jsonb; accepted_request jsonb;
  mode text; new_ticket jsonb; new_observation uuid; new_epoch uuid; cancelled record;
  claim_at_boundary jsonb; replacement_claim jsonb; expired_deadline timestamptz;
BEGIN
  SELECT * INTO STRICT f FROM pg_temp.jumia_intent_e2e;
  PERFORM set_config('request.jwt.claim.sub',f.user_id::text,true);
  PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',f.user_id)::text,true);
  SET LOCAL ROLE authenticated;
  SELECT * INTO replay FROM public.create_jumia_product_export_batch_intent(f.request);
  ASSERT replay.batch_id=f.historical_batch AND replay.status='preflight' AND replay.total_items=1 AND replay.replayed,
    'same authenticated legacy key replays the original acceptance';
  accepted_request:=f.request||jsonb_build_object('idempotencyKey','intent-e2e-after-enrollment');
  SELECT * INTO accepted FROM public.create_jumia_product_export_batch_intent(accepted_request);
  b:=accepted.batch_id;
  ASSERT b IS NOT NULL AND b<>f.historical_batch AND accepted.status='preflight' AND accepted.total_items=1 AND NOT accepted.replayed,
    'new authenticated acceptance preserves the original response ABI';
  RESET ROLE;
  ASSERT NOT EXISTS (SELECT FROM jumia_pf.batch_connection_epoch WHERE batch_id=f.historical_batch),
    'authenticated replay did not reanchor old acceptance';
  ASSERT (SELECT x.epoch_id=f.epoch_id FROM jumia_pf.batch_connection_epoch x WHERE x.batch_id=b),
    'real R2 create captured the exact prospective anchor';
  SELECT bb.request_fingerprint INTO STRICT fp FROM public.jumia_product_export_batches bb WHERE bb.id=b
    AND bb.created_by=f.user_id AND bb.merchant_id=f.merchant_id AND bb.integration_id=f.integration_id
    AND bb.selection_id=f.selection_id AND bb.source_category_id=f.category_id
    AND bb.request_contract=f.request-'merchantId'-'idempotencyKey';
  SELECT i.id INTO STRICT item FROM public.jumia_product_export_batch_items i WHERE i.batch_id=b
    AND i.merchant_id=f.merchant_id AND i.product_id=f.product_id AND i.source_product_id=f.product_id
    AND i.variant_id=f.variant_id AND i.source_variant_id=f.variant_id AND i.source_version=f.source_version
    AND i.parent_sku='R3-E2E-VARIANT' AND i.seller_sku='R3-E2E-VARIANT' AND i.jumia_category_code='1900'
    AND i.mapping_intent='{}' AND i.submission_status='queued' AND i.duplicate_check_status='queued' AND i.batch_feed_id IS NULL;
  ASSERT NOT EXISTS (SELECT FROM jumia_pf.destination WHERE batch_id=b),'acceptance has not stamped a destination';
  ASSERT NOT EXISTS (SELECT FROM public.jumia_product_export_batch_feeds WHERE batch_id IN (b,f.historical_batch));

  expected_scope:=jsonb_build_object('batchId',b,'epochId',f.epoch_id,'merchantId',f.merchant_id,
    'integrationId',f.integration_id,'authorizationId',f.grant_id,'environment','production',
    'origin','https://vendor-api.jumia.com','shopId','intent-e2e-shop','businessClientCode','intent-e2e-client',
    'countryCode','NG','requestFingerprint',fp);
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_proof_writer;
  PERFORM set_config('request.jwt.claims',pg_temp.e2e_proof_claims('read-anchored-candidate',gen_random_uuid()),true);
  candidate:=public.read_jumia_preflight_proof_candidate('production');
  ASSERT candidate-'sourceDigest'=expected_scope AND candidate->>'sourceDigest'~'^[0-9a-f]{64}$',
    'anchored discovery returns only the exact immutable new batch scope';
  PERFORM set_config('request.jwt.claims',pg_temp.e2e_proof_claims('begin-accepted-proof',gen_random_uuid(),f.historical_batch),true);
  ASSERT public.begin_jumia_preflight_shops_observation('production',f.historical_batch) IS NULL,'old batch still cannot begin proof';
  PERFORM set_config('request.jwt.claims',pg_temp.e2e_proof_claims('begin-accepted-proof',gen_random_uuid(),b),true);
  ticket:=public.begin_jumia_preflight_shops_observation('production',b);
  ASSERT ticket-ARRAY['observationId','openedAt','expiresAt']=jsonb_build_object('kind','accepted-proof',
    'scope',candidate,'grantRevision','9007199254740993'),'proof ticket only returns expected safe scope and freshness';
  observation_id:=(ticket->>'observationId')::uuid;
  PERFORM set_config('request.jwt.claims',pg_temp.e2e_proof_claims('observe-accepted-proof',observation_id),true);
  receipt:=public.record_jumia_preflight_shops_observation(observation_id);
  ASSERT receipt IS NOT NULL AND receipt NOT IN (observation_id,f.epoch_id),'proof mints fresh receipt distinct from observation and epoch';
  ASSERT NOT public.stamp_jumia_preflight_proof(receipt),'observe purpose is not stamp authority';
  PERFORM set_config('request.jwt.claims',pg_temp.e2e_proof_claims('stamp-receipt',observation_id,NULL,b),true);
  ASSERT NOT public.stamp_jumia_preflight_proof(observation_id),'observation UUID is not the receipt';
  PERFORM set_config('request.jwt.claims',
    (pg_temp.e2e_proof_claims('stamp-receipt',receipt,NULL,b)::jsonb||'{"iat":1,"exp":16}')::text,true);
  ASSERT NOT public.stamp_jumia_preflight_proof(receipt),'expired signed purpose cannot stamp a live receipt';
  PERFORM set_config('request.jwt.claims',pg_temp.e2e_proof_claims('stamp-receipt',receipt,NULL,b),true);
  ASSERT public.stamp_jumia_preflight_proof(receipt),'exact returned receipt stamps only the accepted batch';
  ASSERT public.stamp_jumia_preflight_proof(receipt),'exact unacquired receipt replay is a no-op while current';
  RESET SESSION AUTHORIZATION;
  ASSERT (SELECT d.proof_receipt_id=receipt AND NOT d.acquired AND NOT d.invalidated FROM jumia_pf.destination d WHERE d.batch_id=b);
  ASSERT (SELECT r.scope=candidate AND r.observed_at=(ticket->>'openedAt')::timestamptz
    AND r.expires_at=(ticket->>'expiresAt')::timestamptz FROM jumia_pf.proof_receipt r WHERE r.id=receipt);
  ASSERT NOT EXISTS (SELECT FROM jumia_pf.reservation WHERE batch_id=b),'proof and stamp do not reserve';

  -- Change the real connection after R2 acceptance, while the exact stamped
  -- proof is freshly eligible. Roll each case back to exercise the same batch.
  FOR mode IN SELECT unnest(ARRAY['tuple-mismatch','same-id-rotation','expired-grant','tuple-aba']) LOOP
    BEGIN
      IF mode='same-id-rotation' THEN
        UPDATE public.jumia_authorizations SET credential_ciphertext=repeat('y',64),rotation_version=rotation_version+1
          WHERE id=f.grant_id;
      ELSIF mode='expired-grant' THEN
        UPDATE public.jumia_authorizations SET token_expires_at=clock_timestamp()-interval '1 second' WHERE id=f.grant_id;
      ELSE
        UPDATE public.marketplace_integrations SET marketplace_key='intent-e2e-away' WHERE id=f.integration_id;
        IF mode='tuple-aba' THEN
          UPDATE public.marketplace_integrations SET marketplace_key='intent-e2e-client' WHERE id=f.integration_id;
        END IF;
      END IF;
      ASSERT (SELECT invalidated FROM jumia_pf.connection_epoch WHERE epoch_id=f.epoch_id),mode||' invalidated the accepted epoch';
      IF mode='tuple-aba' THEN
        SET LOCAL SESSION AUTHORIZATION authenticator;
        SET LOCAL ROLE jumia_preflight_proof_writer;
        PERFORM set_config('request.jwt.claims',pg_temp.e2e_proof_claims('begin-enrollment',gen_random_uuid(),f.integration_id),true);
        new_ticket:=public.begin_jumia_preflight_shops_observation('production',f.integration_id);
        ASSERT new_ticket->'scope'=expected_scope-ARRAY['batchId','epochId','requestFingerprint'],
          'restored tuple really matches the original connection';
        new_observation:=(new_ticket->>'observationId')::uuid;
        PERFORM set_config('request.jwt.claims',pg_temp.e2e_proof_claims('observe-enrollment',new_observation),true);
        new_epoch:=public.record_jumia_preflight_shops_observation(new_observation);
        ASSERT new_epoch IS NOT NULL AND new_epoch<>f.epoch_id,'fresh confirmation creates a different epoch';
        RESET SESSION AUTHORIZATION;
      END IF;
      PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',f.user_id)::text,true);
      SET LOCAL ROLE authenticated;
      SELECT * INTO replay FROM public.create_jumia_product_export_batch_intent(accepted_request);
      ASSERT replay.batch_id=b AND replay.status='preflight' AND replay.total_items=1 AND replay.replayed,
        mode||' exact R2 replay only returns the original acceptance';
      RESET ROLE;
      SET LOCAL SESSION AUTHORIZATION authenticator;
      SET LOCAL ROLE jumia_preflight_proof_writer;
      PERFORM set_config('request.jwt.claims',pg_temp.e2e_proof_claims('read-anchored-candidate',gen_random_uuid()),true);
      ASSERT public.read_jumia_preflight_proof_candidate('production') IS NULL,mode||' cannot rediscover the batch';
      PERFORM set_config('request.jwt.claims',pg_temp.e2e_proof_claims('begin-accepted-proof',gen_random_uuid(),b),true);
      ASSERT public.begin_jumia_preflight_shops_observation('production',b) IS NULL,mode||' cannot open new batch proof';
      PERFORM set_config('request.jwt.claims',pg_temp.e2e_proof_claims('stamp-receipt',receipt,NULL,b),true);
      ASSERT NOT public.stamp_jumia_preflight_proof(receipt),mode||' cannot restamp the still-fresh receipt';
      SET LOCAL ROLE jumia_preflight_worker;
      PERFORM set_config('request.jwt.claims',pg_temp.e2e_worker_claims('server-duplicate-preflight'),true);
      ASSERT public.claim_jumia_export_preflight('production') IS NULL,mode||' cannot acquire the old batch';
      RESET SESSION AUTHORIZATION;
      ASSERT (SELECT epoch_id=f.epoch_id FROM jumia_pf.batch_connection_epoch WHERE batch_id=b),mode||' original anchor unchanged';
      ASSERT (SELECT proof_receipt_id=receipt AND NOT acquired FROM jumia_pf.destination WHERE batch_id=b),
        mode||' proof unchanged and never acquired';
      ASSERT NOT EXISTS (SELECT FROM jumia_pf.reservation WHERE batch_id=b),mode||' left no reservation';
      RAISE SQLSTATE 'P5001';
    EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  END LOOP;

  metadata:=jsonb_build_object('epochId',f.epoch_id,'grantRevision','9007199254740993','tokenExpiresAt',f.grant_expiry);
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_worker;
  PERFORM set_config('request.jwt.claims',pg_temp.e2e_worker_claims('server-duplicate-preflight'),true);
  first_claim:=public.claim_jumia_export_preflight('production');
  ASSERT first_claim-ARRAY['claimToken','deadline','checkpoint']=jsonb_build_object('itemId',item,'batchId',b,
    'merchantId',f.merchant_id,'integrationId',f.integration_id,'authorizationId',f.grant_id,
    'environment','production','businessClientCode','intent-e2e-client','generation',1)
    AND (first_claim->'checkpoint')-'scope'='{"pageCap":32,"successfulPages":0,"expectedCursor":null,"tokenHistory":[]}'::jsonb
    AND (first_claim#>'{checkpoint,scope}')-'bindingId'='{"shopId":"intent-e2e-shop","sellerSku":"R3-E2E-VARIANT"}'::jsonb,
    'worker claim returns exact immutable scope and checkpoint fields only';
  ASSERT public.resolve_jumia_preflight_claim_scope(first_claim) IS NULL,'claim/finish purpose cannot resolve';
  PERFORM set_config('request.jwt.claims',pg_temp.e2e_worker_claims('resolve-claim-scope',first_claim),true);
  ASSERT public.resolve_jumia_preflight_claim_scope(first_claim)=metadata,'exact in-flight claim resolves only safe grant metadata';
  ASSERT NOT public.finish_jumia_export_preflight(first_claim,'{"kind":"absent"}'),'scope purpose cannot finish an eligible claim';
  RESET SESSION AUTHORIZATION;
  -- Isolate each denial from the same known-healthy, live claim. For expiry,
  -- match the shortened stored deadline rather than passing a stale snapshot.
  FOR mode IN SELECT unnest(ARRAY['cancel-only','lease-expiry','live-claim-tuple-aba']) LOOP
    BEGIN
      claim_at_boundary:=first_claim;
      CASE mode
        WHEN 'cancel-only' THEN
          PERFORM set_config('request.jwt.claims',jsonb_build_object('role','authenticated','sub',f.user_id)::text,true);
          SET LOCAL ROLE authenticated;
          SELECT * INTO cancelled FROM public.cancel_jumia_product_export_batch(f.merchant_id,b);
          ASSERT cancelled.batch_id=b AND cancelled.status='cancelled' AND cancelled.cancelled_items=1,
            'authenticated merchant can cancel an otherwise healthy live claim';
          RESET ROLE;
          ASSERT (SELECT NOT invalidated FROM jumia_pf.connection_epoch WHERE epoch_id=f.epoch_id)
            AND (first_claim->>'deadline')::timestamptz>clock_timestamp(),'cancellation did not depend on stale epoch or lease';
        WHEN 'lease-expiry' THEN
          expired_deadline:=clock_timestamp()-interval '1 millisecond';
          UPDATE public.jumia_product_export_batch_items SET preflight_claim_deadline=expired_deadline WHERE id=item;
          claim_at_boundary:=first_claim||jsonb_build_object('deadline',expired_deadline);
          ASSERT jumia_pf.snapshot(item)=claim_at_boundary,'expired request still matches the full stored claim';
        WHEN 'live-claim-tuple-aba' THEN
          UPDATE public.marketplace_integrations SET marketplace_key='intent-e2e-away' WHERE id=f.integration_id;
          UPDATE public.marketplace_integrations SET marketplace_key='intent-e2e-client' WHERE id=f.integration_id;
      END CASE;
      SET LOCAL SESSION AUTHORIZATION authenticator;
      SET LOCAL ROLE jumia_preflight_worker;
      PERFORM set_config('request.jwt.claims',pg_temp.e2e_worker_claims('resolve-claim-scope',claim_at_boundary),true);
      ASSERT public.resolve_jumia_preflight_claim_scope(claim_at_boundary) IS NULL,mode||' cannot resolve the obsolete claim';
      PERFORM set_config('request.jwt.claims',pg_temp.e2e_worker_claims('server-duplicate-preflight'),true);
      ASSERT NOT public.finish_jumia_export_preflight(claim_at_boundary,'{"kind":"absent"}'),mode||' cannot finish the obsolete claim';
      IF mode='lease-expiry' THEN
        replacement_claim:=public.claim_jumia_export_preflight('production');
        ASSERT replacement_claim-ARRAY['claimToken','deadline','generation']=first_claim-ARRAY['claimToken','deadline','generation']
          AND replacement_claim->>'claimToken'<>first_claim->>'claimToken' AND replacement_claim->'generation'='2'::jsonb,
          'lease expiry permits a new claim, not completion of the expired claim';
      ELSIF mode='cancel-only' THEN
        ASSERT public.claim_jumia_export_preflight('production') IS NULL,'cancellation alone prevents reacquisition';
      END IF;
      RESET SESSION AUTHORIZATION;
      IF mode='cancel-only' THEN
        ASSERT NOT EXISTS (SELECT FROM jumia_pf.reservation WHERE batch_id=b),'authenticated cancellation released the exact reservation';
      ELSIF mode='live-claim-tuple-aba' THEN
        ASSERT (SELECT preflight_claim_token=(first_claim->>'claimToken')::uuid AND duplicate_check_status='checking'
          FROM public.jumia_product_export_batch_items WHERE id=item),'rejected finish did not mutate the old claim';
      END IF;
      RAISE SQLSTATE 'P5001';
    EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
  END LOOP;
  SET LOCAL SESSION AUTHORIZATION authenticator;
  SET LOCAL ROLE jumia_preflight_worker;
  PERFORM set_config('request.jwt.claims',pg_temp.e2e_worker_claims('server-duplicate-preflight'),true);
  ASSERT public.finish_jumia_export_preflight(first_claim,'{"kind":"continue","nextCursor":"synthetic-e2e-next"}');
  ASSERT NOT public.finish_jumia_export_preflight(first_claim,'{"kind":"absent"}'),'continued claim is now spent';
  next_claim:=public.claim_jumia_export_preflight('production');
  ASSERT next_claim-ARRAY['claimToken','deadline','checkpoint','generation']
      =first_claim-ARRAY['claimToken','deadline','checkpoint','generation'] AND next_claim->'generation'='2'::jsonb
    AND next_claim->>'claimToken'<>first_claim->>'claimToken'
    AND next_claim#>'{checkpoint,scope}'=first_claim#>'{checkpoint,scope}'
    AND (next_claim->'checkpoint')-'scope'=
      '{"pageCap":32,"successfulPages":1,"expectedCursor":"synthetic-e2e-next","tokenHistory":["synthetic-e2e-next"]}'::jsonb,
    'continuation is contiguous and only exposes the next exact checkpoint';
  PERFORM set_config('request.jwt.claims',pg_temp.e2e_worker_claims('resolve-claim-scope',first_claim),true);
  ASSERT public.resolve_jumia_preflight_claim_scope(first_claim) IS NULL,'spent generation does not resolve';
  PERFORM set_config('request.jwt.claims',pg_temp.e2e_worker_claims('resolve-claim-scope',next_claim),true);
  ASSERT public.resolve_jumia_preflight_claim_scope(next_claim)=metadata,'continuation retains the same established grant and epoch';
  PERFORM set_config('request.jwt.claims',pg_temp.e2e_worker_claims('server-duplicate-preflight'),true);
  ASSERT public.finish_jumia_export_preflight(next_claim,'{"kind":"absent"}');
  ASSERT public.claim_jumia_export_preflight('production') IS NULL,'absence is terminal for duplicate-check work';
  RESET SESSION AUTHORIZATION;
  ASSERT (SELECT i.duplicate_check_status='not_found' AND i.preflight_claim_token IS NULL AND i.submission_status='queued'
    FROM public.jumia_product_export_batch_items i WHERE i.id=item);
  ASSERT (SELECT r.completed IS NOT NULL FROM jumia_pf.reservation r WHERE r.item_id=item);
  ASSERT (SELECT d.acquired AND NOT d.invalidated AND d.proof_receipt_id=receipt FROM jumia_pf.destination d WHERE d.batch_id=b);
  ASSERT (SELECT NOT e.invalidated AND e.authorization_id=f.grant_id FROM jumia_pf.connection_epoch e WHERE e.epoch_id=f.epoch_id);
  ASSERT NOT EXISTS (SELECT FROM public.jumia_product_export_batch_feeds WHERE batch_id IN (b,f.historical_batch)),
    'witness never creates a feed';
END $accept_prove_and_claim$;

ROLLBACK;
