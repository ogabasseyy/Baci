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
  accepted_request:=jsonb_build_object('merchantId',f.merchant_id,'integrationId',f.integration_id,
    'selectionId',f.selection_id,'sourceCategoryId',f.category_id,'jumiaCategoryCode','1900');
  accepted_request:=accepted_request||jsonb_build_object('idempotencyKey','intent-e2e-after-enrollment',
    'digest',public.handoff_jumia_export_batch_v1(accepted_request)->>'digest');
  SELECT * INTO accepted FROM jsonb_to_record(public.handoff_jumia_export_batch_v1(accepted_request))
    AS result(batch_id uuid,status text,total_items int,replayed boolean);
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

  ASSERT jumia_pf.handoff_matches(b),'persisted target matches original verified review';
  ASSERT NOT jumia_pf.handoff_matches(f.historical_batch),'legacy creation cannot claim a verified review';
  BEGIN
    DELETE FROM private.jumia_verified_batch_handoffs_v1 WHERE batch_id=b;
    ASSERT jumia_pf.proof_scope(b,'production') IS NULL,'even an anchored batch requires a verified review';
    RAISE SQLSTATE 'P5001';
  EXCEPTION WHEN SQLSTATE 'P5001' THEN NULL; END;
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
      SELECT * INTO replay FROM jsonb_to_record(public.handoff_jumia_export_batch_v1(accepted_request))
    AS result(batch_id uuid,status text,total_items int,replayed boolean);
      ASSERT replay.batch_id=b AND replay.status='preflight' AND replay.total_items=1 AND replay.replayed,
        mode||' verified replay only returns the original acceptance';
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

  FOREACH mode IN ARRAY ARRAY['missing','retarget','digest'] LOOP
    BEGIN
      IF mode='missing' THEN
        DELETE FROM private.jumia_verified_batch_handoffs_v1 WHERE batch_id=b;
      ELSIF mode='retarget' THEN
        UPDATE private.jumia_verified_batch_handoffs_v1 SET shop_id='another-store' WHERE batch_id=b;
      ELSE
        UPDATE private.jumia_verified_batch_handoffs_v1 SET confirmation=confirmation||'{"digest":"wrong"}' WHERE batch_id=b;
      END IF;
      ASSERT NOT jumia_pf.lock_scope(b,'production',true),mode||' invalidates even a stamped destination';
      ASSERT NOT EXISTS (SELECT FROM jumia_pf.reservation WHERE batch_id=b),mode||' cannot reserve';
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
