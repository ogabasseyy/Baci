-- Transaction-local synthetic test. Exercise real HMAC/receipt/eligibility/settlement
-- logic with the inventory transfer replaced by a counting stub.
BEGIN;
SET LOCAL session_replication_role=replica;
SET LOCAL request.jwt.claim.role='quiz_edge_batch_worker';
SET LOCAL request.jwt.claims='{"role":"quiz_edge_batch_worker"}';
CREATE TEMP TABLE award_transfers (event_id uuid,attempt_id uuid,award_id uuid);
\ir quiz_edge_manifest_settlement_v3_late_eligibility.sql
\ir quiz_edge_archive_activation_privacy.sql
CREATE OR REPLACE FUNCTION private.transfer_quiz_prize_to_winner_v2(p_event_id uuid,p_attempt_id uuid,p_customer_id uuid)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_award uuid;
BEGIN
  INSERT INTO public.quiz_awards (
    id, event_id, attempt_id, customer_id, award_type, status, award_source, claim_expires_at
  ) VALUES ('a8400000-0000-4000-8000-000000000005',p_event_id,p_attempt_id,p_customer_id,'store_credit','approved',
    'ranked_product_v2',clock_timestamp()+interval '1 hour') RETURNING id INTO v_award;
  INSERT INTO pg_temp.award_transfers VALUES(p_event_id,p_attempt_id,v_award);
  RETURN v_award;
END;
$$;
INSERT INTO private.quiz_edge_archive_signing_keys VALUES(true,repeat('x',32))
  ON CONFLICT(id) DO UPDATE SET secret=excluded.secret;
DO $$
DECLARE
  e uuid:='a8400000-0000-4000-8000-000000000001'; m uuid:='a8400000-0000-4000-8000-000000000002';
  c uuid:='a8400000-0000-4000-8000-000000000003'; a uuid:='a8400000-0000-4000-8000-000000000004';
  viewer uuid:=gen_random_uuid(); viewer_customer uuid:=gen_random_uuid();
  merchant_owner uuid:=gen_random_uuid();
  player uuid:=gen_random_uuid(); banned uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); removed uuid:=gen_random_uuid(); soft uuid:=gen_random_uuid();
  blocked uuid:=gen_random_uuid(); hidden uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); page jsonb; after_key text;
  seen_blocked uuid[]:='{}'; seen_customers uuid[]:='{}'; seen_deleted uuid[]:='{}'; seen_hidden uuid[]:='{}';
  rooms text[]:=ARRAY[e::text||':room-0000',e::text||':room-0001']; room text; key text; signature text;
  v text; digest text:=repeat('a',64); candidates jsonb; bad jsonb; response jsonb; expected_error boolean; attempt_count integer;
  award_id uuid:='a8400000-0000-4000-8000-000000000005';
  fixture_product_id uuid:=gen_random_uuid();
  fixture_order_id uuid:=gen_random_uuid();
  fixture_item_id uuid:=gen_random_uuid();
  redeemed_order record;
  proof_action text:='create_storefront_order_with_quiz_voucher';
  proof_time text:=clock_timestamp()::text;
  proof_hash text:=repeat('b',64);
  proof_secret text:=repeat('p',32);
  voucher_proof jsonb;
BEGIN
  INSERT INTO auth.users(id,email) VALUES(merchant_owner,'settlement-owner@example.invalid');
  INSERT INTO public.merchants(id,user_id,email,business_name,slug,payout_currency)
    VALUES(m,merchant_owner,'settlement-owner@example.invalid','Manifest Settlement Fixture','manifest-settlement-merchant','NGN');
  INSERT INTO public.quiz_events(id,merchant_id,slug,title,status,starts_at,ends_at,live_window_seconds,compliance_verified,
    mode,contract_version,rules_version,backend_mode,expected_room_count,admission_settlement_version,claim_window_seconds,
    regulatory_basis,regulatory_jurisdiction,regulatory_evidence_ref,edge_persisted_close_at)
    VALUES(e,m,'manifest-settlement-proof','Manifest settlement proof','active',now()-interval '2 minutes',
      now()-interval '1 minute',60,true,'live',2,'instant-v2','edge_rooms',2,'v2_edge_manifest',60,
      'free_skill_competition','Nigeria','synthetic fixture evidence',to_timestamp(1700000001));
  INSERT INTO private.quiz_edge_event_manifests VALUES(e,'v2_edge_manifest',rooms);
  INSERT INTO public.customers(id,merchant_id,email,first_name,last_name,user_id) VALUES(c,m,'manifest@example.invalid','Quiz','Fixture',player);
  INSERT INTO public.quiz_prize_reservations(id,event_id,merchant_id,product_id,inventory_kind,state)
    VALUES(gen_random_uuid(),e,m,fixture_product_id,'unlimited','reserved');
  UPDATE public.quiz_runtime_control_v2 SET production_phase=true,production_approved=true,updated_at=clock_timestamp() WHERE singleton;
  INSERT INTO auth.users(id,banned_until) VALUES(player,NULL),(viewer,NULL),(actor,now()+interval '1 day');
  INSERT INTO public.customers(id,merchant_id,email,first_name,last_name,user_id)
    VALUES(viewer_customer,m,'quiz-viewer@example.invalid','Quiz','Viewer',viewer);
  INSERT INTO public.customers(id,merchant_id,email,first_name,last_name,user_id,deleted_at) VALUES
    (banned,m,'banned@example.invalid','Banned','Fixture',actor,NULL),(soft,m,'soft@example.invalid','Deleted','Fixture',NULL,now());
  INSERT INTO public.quiz_deleted_customer_tombstones(merchant_id,customer_id) VALUES(m,removed),(gen_random_uuid(),other);
  INSERT INTO public.quiz_attempts(id,event_id,customer_id,status,score,started_at,submitted_at,rules_version,backend_mode)
    VALUES(blocked,e,banned,'scored',3,now()-interval '3 minutes',now()-interval '2 minutes','instant-v2','edge_rooms');
  INSERT INTO public.quiz_attempt_signal_flags(attempt_id,signal_key,severity) VALUES(blocked,'moderation-fixture','block');
  INSERT INTO public.quiz_leaderboard_identity_suppressions(event_id,attempt_id,customer_id,merchant_id,reason,suppressed_by)
    VALUES(e,hidden,c,m,'privacy fixture',actor);
  -- Only fixture setup bypasses relational triggers. Exercise actual publication guards on settlement.
  SET LOCAL session_replication_role = origin;
  candidates:=jsonb_build_array(jsonb_build_object('attemptId',a,'customerId',c,'score',10,'elapsedMs',100,'submittedAtMs',1700000000100));
  bad:=jsonb_build_array(jsonb_build_object('attemptId',gen_random_uuid(),'customerId',gen_random_uuid()));
  v:=encode(extensions.digest('{"eventId":"'||e||'","persistedCloseAtMs":1700000001000,"sealMode":"persisted_close","roomChecksums":['||
    '{"roomId":"'||rooms[1]||'","roomChecksumSha256":"'||digest||'"},{"roomId":"'||rooms[2]||'","roomChecksumSha256":"'||digest||'"}]}','sha256'),'hex');
  FOREACH room IN ARRAY rooms LOOP
    expected_error:=false;
    BEGIN
      PERFORM public.settle_quiz_edge_candidates_v3(e,v,rooms,candidates,0,true,private.quiz_edge_candidate_proof_v3(e,v,rooms,0,true,candidates));
    EXCEPTION WHEN raise_exception THEN
      expected_error:=SQLERRM='unsealed expected room';
    END;
    IF NOT expected_error THEN RAISE EXCEPTION 'missing room did not block'; END IF;
    attempt_count:=CASE WHEN room=rooms[1] THEN 1 ELSE 0 END;
    INSERT INTO private.quiz_edge_room_seals(event_id,room_id,persisted_close_at,event_status,attempt_count,answer_count,batch_count,room_checksum_sha256)
      VALUES(e,room,to_timestamp(1700000001),'completed',attempt_count,0,0,digest);
    key:='quiz-archive/v2/'||e::text||'/'||replace(room,':','%3A')||'.ndjson';
    signature:=translate(rtrim(encode(extensions.hmac(replace(json_build_array(e,room,attempt_count,digest,key,digest)::text,', ',','),
      repeat('x',32),'sha256'),'base64'),'='),'+/','-_');
    BEGIN
      PERFORM public.record_quiz_room_archive_v2(e,room,key,digest,attempt_count,'invalid',digest);
      RAISE EXCEPTION 'forged seal accepted';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM public.record_quiz_room_archive_v2(e,room,key,digest,attempt_count,signature,digest);
    -- An identical retry succeeds, while a conflicting receipt with a valid HMAC cannot supersede the pin.
    PERFORM public.record_quiz_room_archive_v2(e,room,key,digest,attempt_count,signature,digest);
    BEGIN
      PERFORM public.record_quiz_room_archive_v2(e,room,key,repeat('b',64),attempt_count,
        translate(rtrim(encode(extensions.hmac(replace(json_build_array(e,room,attempt_count,digest,key,repeat('b',64))::text,', ',','),
          repeat('x',32),'sha256'),'base64'),'='),'+/','-_'),digest);
      RAISE EXCEPTION 'conflicting receipt was accepted';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM<>'conflicting immutable room seal' THEN RAISE; END IF;
    END;
  END LOOP;
  BEGIN
    PERFORM public.settle_quiz_edge_candidates_v3(e,v,rooms,bad,0,true,private.quiz_edge_candidate_proof_v3(e,v,rooms,0,true,candidates));
    RAISE EXCEPTION 'candidate substitution accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  page:=public.read_quiz_edge_exclusions_v3(e,v,NULL,1);
  IF page->>'nextCursor' IS NULL THEN RAISE EXCEPTION 'expected paginated exclusion snapshot'; END IF;
  -- Remove the authorities after capture. Subsequent pages and retries must observe the frozen set.
  UPDATE auth.users SET banned_until=NULL WHERE id=actor;
  DELETE FROM public.quiz_deleted_customer_tombstones WHERE merchant_id=m AND customer_id=removed;
  LOOP
    seen_blocked:=seen_blocked||ARRAY(SELECT jsonb_array_elements_text(page->'blockedAttemptIds')::uuid);
    seen_customers:=seen_customers||ARRAY(SELECT jsonb_array_elements_text(page->'blockedCustomerIds')::uuid);
    seen_deleted:=seen_deleted||ARRAY(SELECT jsonb_array_elements_text(page->'deletedCustomerIds')::uuid);
    seen_hidden:=seen_hidden||ARRAY(SELECT jsonb_array_elements_text(page->'suppressedAttemptIds')::uuid);
    after_key:=page->>'nextCursor';
    EXIT WHEN after_key IS NULL;
    page:=public.read_quiz_edge_exclusions_v3(e,v,after_key,1);
  END LOOP;
  IF seen_blocked<>ARRAY[blocked] OR seen_customers<>ARRAY[banned]
    OR cardinality(seen_deleted)<>2 OR NOT (seen_deleted @> ARRAY[removed,soft]) OR seen_hidden<>ARRAY[hidden]
    THEN RAISE EXCEPTION 'incorrect frozen eligibility/identity snapshot'; END IF;
  BEGIN
    PERFORM public.read_quiz_edge_exclusions_v3(e,repeat('b',64),NULL,100);
    RAISE EXCEPTION 'alternate exclusion version accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'conflicting eligibility snapshot version' THEN RAISE; END IF;
  END;
  response:=public.settle_quiz_edge_candidates_v3(e,v,rooms,bad,0,true,private.quiz_edge_candidate_proof_v3(e,v,rooms,0,true,bad));
  IF response->'committed' IS DISTINCT FROM 'false'::jsonb OR response->'nextCursor' IS DISTINCT FROM '0'::jsonb
    OR response->'excludedAttemptIds' IS DISTINCT FROM jsonb_build_array(bad#>'{0,attemptId}')
    THEN RAISE EXCEPTION 'late exclusion failed to request rerank'; END IF;
  response:=public.settle_quiz_edge_candidates_v3(e,v,rooms,candidates,0,true,private.quiz_edge_candidate_proof_v3(e,v,rooms,0,true,candidates));
  IF response->'awardAttemptIds' IS DISTINCT FROM jsonb_build_array(a) OR response IS DISTINCT FROM public.settle_quiz_edge_candidates_v3(e,v,rooms,candidates,0,true,private.quiz_edge_candidate_proof_v3(e,v,rooms,0,true,candidates))
    THEN RAISE EXCEPTION 'provisional settlement replay failed'; END IF;
  IF EXISTS(SELECT 1 FROM pg_temp.award_transfers)
    OR EXISTS(SELECT 1 FROM public.quiz_awards WHERE event_id=e)
    OR NOT EXISTS(SELECT 1 FROM public.quiz_events WHERE id=e AND status='active' AND results_published_at IS NULL)
    THEN RAISE EXCEPTION 'provisional settlement changed event status or exposed an award'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.quiz_event_results_v2
    WHERE event_id=e AND attempt_id=a AND customer_id=c AND rank=1 AND score=10
      AND total_time_seconds=0.1 AND total_time_milliseconds=100
      AND submitted_at=to_timestamp(1700000000.1) AND attempt_status='scored'
  ) THEN RAISE EXCEPTION 'missing canonical winner result'; END IF;

  PERFORM set_config('request.jwt.claim.sub', player::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub',player,'role','authenticated')::text,true);
  response:=public.get_quiz_attempt_result_v2(a);
  IF response->>'availability' IS DISTINCT FROM 'pending'
    OR response ? 'claimMetadata' OR response ? 'rank'
    THEN RAISE EXCEPTION 'origin exposed the provisional winner'; END IF;

  -- Even a valid, already-signed redemption proof cannot redeem an award
  -- before the archive activation transaction creates it.
  PERFORM set_config('app.quiz_rpc_server_secret_current',proof_secret,true);
  voucher_proof := jsonb_build_object(
    'version','quiz-rpc-proof:v1','scope','quiz_phase1a',
    'action',proof_action,'subject_id',award_id,'user_id',player,
    'issued_at',proof_time,'payload_hash',proof_hash,'proof_id','fixture-preactivation-proof',
    'signature',encode(extensions.hmac(concat_ws(E'\n','quiz-rpc-proof:v1','quiz_phase1a',
      proof_action,award_id::text,player::text,proof_time,proof_hash),proof_secret,'sha256'),'hex')
  );
  IF NOT public.quiz_route_proof_valid(voucher_proof,proof_action,award_id::text,player)
    THEN RAISE EXCEPTION 'fixture redemption proof is invalid'; END IF;
  BEGIN
    PERFORM public.create_storefront_order_with_quiz_voucher(
      m,'manifest@example.invalid','Quiz Fixture',
      jsonb_build_array(jsonb_build_object('voucher_award_id',award_id,'product_id',fixture_product_id)),
      p_user_id=>player,p_route_proof=>voucher_proof
    );
    RAISE EXCEPTION 'preactivation signed voucher created an order';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'quiz_voucher_award_not_found' THEN RAISE; END IF;
  END;

  PERFORM set_config('request.jwt.claim.role','quiz_edge_batch_worker',true);
  PERFORM set_config('request.jwt.claims','{"role":"quiz_edge_batch_worker"}',true);

  UPDATE private.quiz_test_publication_control_v2 SET score_repair_ready=false WHERE singleton;
  BEGIN
    PERFORM public.activate_quiz_edge_archive_v3(e,v);
    RAISE EXCEPTION 'closed publication gate accepted archive activation';
  EXCEPTION WHEN SQLSTATE '55000' THEN
    IF SQLERRM <> 'quiz_live_score_publication_not_ready' THEN RAISE; END IF;
  END;
  IF EXISTS(SELECT 1 FROM pg_temp.award_transfers) OR EXISTS(SELECT 1 FROM public.quiz_awards WHERE event_id=e)
    OR EXISTS(SELECT 1 FROM public.quiz_events WHERE id=e AND results_published_at IS NOT NULL)
    THEN RAISE EXCEPTION 'blocked activation leaked award or publication state'; END IF;
  UPDATE private.quiz_test_publication_control_v2 SET score_repair_ready=true WHERE singleton;

  response := public.get_quiz_edge_reconciliation_status_v2(e);
  IF response->>'archiveMerchantId' IS DISTINCT FROM m::text
    OR response->>'archiveMode' IS DISTINCT FROM 'live'
    THEN RAISE EXCEPTION 'archive reconciliation did not return authoritative event identity'; END IF;

  response := public.get_quiz_edge_reconciliation_status_v2(e);
  IF response->'archiveReadyForActivation' IS DISTINCT FROM 'true'::jsonb
    OR response->'readyForPublication' IS DISTINCT FROM 'false'::jsonb
    OR response->>'archivePublicationVersion' IS DISTINCT FROM v
    THEN RAISE EXCEPTION 'archive readiness exposed the provisional award receipt'; END IF;
  UPDATE public.quiz_events SET starts_at=now(), ends_at=now()+interval '1 minute' WHERE id=e;
  IF public.get_quiz_edge_reconciliation_status_v2(e)->'archiveReadyForActivation' IS DISTINCT FROM 'false'::jsonb
    OR public.activate_quiz_edge_archive_v3(e,v)->'archiveReadyForActivation' IS DISTINCT FROM 'false'::jsonb
    OR EXISTS(SELECT 1 FROM pg_temp.award_transfers)
    THEN RAISE EXCEPTION 'archive allowed activation before the event ended'; END IF;
  UPDATE public.quiz_events SET starts_at=now()-interval '2 minutes', ends_at=now()-interval '1 minute' WHERE id=e;
  BEGIN
    PERFORM public.activate_quiz_edge_archive_v3(e,repeat('f',64));
    RAISE EXCEPTION 'incorrect archive version activated';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  UPDATE public.quiz_events SET regulatory_basis=NULL,
    regulatory_jurisdiction=NULL, regulatory_evidence_ref=NULL WHERE id=e;
  response := public.get_quiz_edge_reconciliation_status_v2(e);
  IF response->'archiveReadyForActivation' IS DISTINCT FROM 'false'::jsonb
    OR response->>'archivePublicationVersion' IS DISTINCT FROM v
    THEN RAISE EXCEPTION 'revoked regulatory approval did not hold archive activation'; END IF;
  response := public.activate_quiz_edge_archive_v3(e,v);
  IF response->'archiveReadyForActivation' IS DISTINCT FROM 'false'::jsonb
    OR response->>'archivePublicationVersion' IS DISTINCT FROM v
    OR EXISTS(SELECT 1 FROM pg_temp.award_transfers)
    THEN RAISE EXCEPTION 'regulatory hold transferred the provisional award'; END IF;
  UPDATE public.quiz_events SET regulatory_basis='free_skill_competition',
    regulatory_jurisdiction='Nigeria', regulatory_evidence_ref='synthetic fixture evidence' WHERE id=e;
  response := public.get_quiz_edge_reconciliation_status_v2(e);
  IF response->'archiveReadyForActivation' IS DISTINCT FROM 'true'::jsonb
    OR response->>'archivePublicationVersion' IS DISTINCT FROM v
    THEN RAISE EXCEPTION 'restored regulatory approval did not release archive activation'; END IF;

  PERFORM pg_temp.assert_late_archive_exclusions(e,v,a,c,player);

  response := public.activate_quiz_edge_archive_v3(e,v);
  IF response->'archiveReadyForActivation' IS DISTINCT FROM 'true'::jsonb
    OR response->>'archivePublicationVersion' IS DISTINCT FROM v
    OR response IS DISTINCT FROM public.activate_quiz_edge_archive_v3(e,v)
    OR (SELECT count(*) FROM pg_temp.award_transfers)<>1
    THEN RAISE EXCEPTION 'archive activation did not transfer exactly one award on replay'; END IF;
  response := public.get_quiz_edge_reconciliation_status_v2(e);
  IF response->'readyForPublication' IS DISTINCT FROM 'true'::jsonb
    THEN RAISE EXCEPTION 'activated receipt did not release publication'; END IF;
  PERFORM pg_temp.assert_archive_activation_privacy(e,v,m,actor,soft,hidden);

  PERFORM set_config('request.jwt.claim.sub', player::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub',player,'role','authenticated')::text,true);
  response:=public.get_quiz_attempt_result_v2(a);
  IF response->>'availability' IS DISTINCT FROM 'final'
    OR response->'rank' IS DISTINCT FROM '1'::jsonb
    OR response#>>'{claimMetadata,awardId}' IS DISTINCT FROM
      (SELECT transfer.award_id::text FROM pg_temp.award_transfers transfer)
  THEN RAISE EXCEPTION 'canonical winner result lacks claim metadata'; END IF;

  -- The transfer stub does not create an order. Seed the reserved product order
  -- it would have created so the real voucher checkout can process the same proof.
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.orders (
    id,merchant_id,customer_id,order_number,customer_name,customer_email,total,
    subtotal,payment_status,shipping_status,source
  ) VALUES (
    fixture_order_id,m,c,'QUIZ-ACTIVATION-FIXTURE','Quiz Fixture','manifest@example.invalid',
    0,0,'unpaid','pending','physical'
  );
  INSERT INTO public.order_items(id,order_id,name,price,quantity)
    VALUES(fixture_item_id,fixture_order_id,'Synthetic quiz award',0,1);
  UPDATE public.quiz_awards a SET reserved_order_id=fixture_order_id,
    reserved_order_item_id=fixture_item_id WHERE a.id=award_id;
  SET LOCAL session_replication_role = origin;
  SELECT * INTO STRICT redeemed_order FROM public.create_storefront_order_with_quiz_voucher(
    m,'manifest@example.invalid','Quiz Fixture',
    jsonb_build_array(jsonb_build_object('voucher_award_id',award_id,'product_id',fixture_product_id)),
    p_user_id=>player,p_route_proof=>voucher_proof
  );
  IF redeemed_order.id IS DISTINCT FROM fixture_order_id
    OR redeemed_order.payment_status IS DISTINCT FROM 'paid'
    OR redeemed_order.total IS DISTINCT FROM 0::numeric
    OR NOT EXISTS (
      SELECT 1 FROM public.quiz_awards a WHERE a.id=award_id AND a.status='claimed'
        AND a.route_proof_id=voucher_proof->>'proof_id'
    ) THEN RAISE EXCEPTION 'activated voucher did not claim its reserved product order'; END IF;

  PERFORM set_config('request.jwt.claim.sub', viewer::text, true);
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub',viewer,'role','authenticated')::text,true);
  response := public.get_quiz_leaderboard_public_v2(e);
  IF response->'manifest_reader' IS DISTINCT FROM jsonb_build_object(
    'merchantId',m,'customerId',viewer_customer
  ) OR response->'entries' IS DISTINCT FROM '[]'::jsonb
    THEN RAISE EXCEPTION 'nonparticipant did not receive scoped manifest leaderboard routing'; END IF;

  PERFORM set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub',current_setting('request.jwt.claim.sub'),'role','authenticated')::text,true);
  BEGIN
    PERFORM public.get_quiz_leaderboard_public_v2(e);
    RAISE EXCEPTION 'outsider received manifest leaderboard routing';
  EXCEPTION WHEN SQLSTATE 'QZ031' THEN NULL;
  END;
END;
$$;
ROLLBACK;
