-- Transaction-local synthetic test. Exercise real HMAC/receipt/eligibility/settlement
-- logic with the inventory transfer replaced by a counting stub.
BEGIN;
SET LOCAL session_replication_role=replica;
SET LOCAL request.jwt.claim.role='quiz_edge_batch_worker';
SET LOCAL request.jwt.claims='{"role":"quiz_edge_batch_worker"}';
CREATE TEMP TABLE award_transfers (event_id uuid,attempt_id uuid,award_id uuid);
CREATE OR REPLACE FUNCTION private.transfer_quiz_prize_to_winner_v2(p_event_id uuid,p_attempt_id uuid,p_customer_id uuid)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE v_award uuid;
BEGIN
  INSERT INTO public.quiz_awards (
    event_id, attempt_id, customer_id, award_type, status, award_source, claim_expires_at
  ) VALUES (p_event_id,p_attempt_id,p_customer_id,'store_credit','approved',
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
  player uuid:=gen_random_uuid(); banned uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); removed uuid:=gen_random_uuid(); soft uuid:=gen_random_uuid();
  blocked uuid:=gen_random_uuid(); hidden uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); page jsonb; after_key text;
  seen_blocked uuid[]:='{}'; seen_customers uuid[]:='{}'; seen_deleted uuid[]:='{}'; seen_hidden uuid[]:='{}';
  rooms text[]:=ARRAY[e::text||':room-0000',e::text||':room-0001']; room text; key text; signature text;
  v text; digest text:=repeat('a',64); candidates jsonb; bad jsonb; response jsonb; expected_error boolean; attempt_count integer;
BEGIN
  INSERT INTO public.quiz_events(id,merchant_id,slug,title,status,starts_at,ends_at,live_window_seconds,compliance_verified,
    mode,contract_version,rules_version,backend_mode,expected_room_count,admission_settlement_version,claim_window_seconds,
    regulatory_basis,regulatory_jurisdiction,regulatory_evidence_ref,edge_persisted_close_at)
    VALUES(e,m,'manifest-settlement-proof','Manifest settlement proof','active',now()-interval '2 minutes',
      now()-interval '1 minute',60,true,'live',2,'instant-v2','edge_rooms',2,'v2_edge_manifest',60,
      'free_skill_competition','Nigeria','synthetic fixture evidence',to_timestamp(1700000001));
  INSERT INTO private.quiz_edge_event_manifests VALUES(e,'v2_edge_manifest',rooms);
  INSERT INTO public.customers(id,merchant_id,email,first_name,last_name,user_id) VALUES(c,m,'manifest@example.invalid','Quiz','Fixture',player);
  INSERT INTO public.quiz_prize_reservations(id,event_id,merchant_id,product_id,inventory_kind,state)
    VALUES(gen_random_uuid(),e,m,gen_random_uuid(),'unlimited','reserved');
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
  PERFORM set_config('session_replication_role','origin',true);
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
  UPDATE private.quiz_test_publication_control_v2 SET score_repair_ready=false WHERE singleton;
  BEGIN
    PERFORM public.settle_quiz_edge_candidates_v3(e,v,rooms,candidates,0,true,private.quiz_edge_candidate_proof_v3(e,v,rooms,0,true,candidates));
    RAISE EXCEPTION 'closed publication gate accepted settlement';
  EXCEPTION WHEN SQLSTATE '55000' THEN
    IF SQLERRM <> 'quiz_live_score_publication_not_ready' THEN RAISE; END IF;
  END;
  IF EXISTS(SELECT 1 FROM pg_temp.award_transfers) OR EXISTS(SELECT 1 FROM private.quiz_edge_award_receipts WHERE event_id=e)
    OR EXISTS(SELECT 1 FROM public.quiz_attempts WHERE id=a)
    OR EXISTS(SELECT 1 FROM public.quiz_event_results_v2 WHERE attempt_id=a) THEN RAISE EXCEPTION 'blocked transaction leaked settlement state'; END IF;
  UPDATE private.quiz_test_publication_control_v2 SET score_repair_ready=true WHERE singleton;
  response:=public.settle_quiz_edge_candidates_v3(e,v,rooms,candidates,0,true,private.quiz_edge_candidate_proof_v3(e,v,rooms,0,true,candidates));
  IF response->'awardAttemptIds' IS DISTINCT FROM jsonb_build_array(a) OR response IS DISTINCT FROM public.settle_quiz_edge_candidates_v3(e,v,rooms,candidates,0,true,private.quiz_edge_candidate_proof_v3(e,v,rooms,0,true,candidates))
    OR (SELECT count(*) FROM pg_temp.award_transfers)<>1 THEN RAISE EXCEPTION 'award replay failed'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.quiz_event_results_v2
    WHERE event_id=e AND attempt_id=a AND customer_id=c AND rank=1 AND score=10
      AND total_time_seconds=0.1 AND total_time_milliseconds=100
      AND submitted_at=to_timestamp(1700000000.1) AND attempt_status='scored'
  ) THEN RAISE EXCEPTION 'missing canonical winner result'; END IF;

  response := public.get_quiz_edge_reconciliation_status_v2(e);
  IF response->>'archiveMerchantId' IS DISTINCT FROM m::text
    OR response->>'archiveMode' IS DISTINCT FROM 'live'
    THEN RAISE EXCEPTION 'archive reconciliation did not return authoritative event identity'; END IF;

  response := public.get_quiz_edge_reconciliation_status_v2(e);
  IF response->'archiveReadyForActivation' IS DISTINCT FROM 'true'::jsonb
    OR response->>'archivePublicationVersion' IS DISTINCT FROM v
    THEN RAISE EXCEPTION 'archive readiness did not match the committed award receipt'; END IF;
  UPDATE public.quiz_events SET regulatory_basis=NULL,
    regulatory_jurisdiction=NULL, regulatory_evidence_ref=NULL WHERE id=e;
  response := public.get_quiz_edge_reconciliation_status_v2(e);
  IF response->'archiveReadyForActivation' IS DISTINCT FROM 'false'::jsonb
    OR response->>'archivePublicationVersion' IS DISTINCT FROM v
    THEN RAISE EXCEPTION 'revoked regulatory approval did not hold archive activation'; END IF;
  UPDATE public.quiz_events SET regulatory_basis='free_skill_competition',
    regulatory_jurisdiction='Nigeria', regulatory_evidence_ref='synthetic fixture evidence' WHERE id=e;
  response := public.get_quiz_edge_reconciliation_status_v2(e);
  IF response->'archiveReadyForActivation' IS DISTINCT FROM 'true'::jsonb
    OR response->>'archivePublicationVersion' IS DISTINCT FROM v
    THEN RAISE EXCEPTION 'restored regulatory approval did not release archive activation'; END IF;

  PERFORM set_config('request.jwt.claim.sub', player::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub',player,'role','authenticated')::text,true);
  response:=public.get_quiz_attempt_result_v2(a);
  IF response->>'availability' IS DISTINCT FROM 'final'
    OR response->'rank' IS DISTINCT FROM '1'::jsonb
    OR response#>>'{claimMetadata,awardId}' IS DISTINCT FROM
      (SELECT award_id::text FROM pg_temp.award_transfers)
  THEN RAISE EXCEPTION 'canonical winner result lacks claim metadata'; END IF;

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
