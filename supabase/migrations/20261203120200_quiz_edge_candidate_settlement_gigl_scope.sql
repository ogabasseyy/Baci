BEGIN;
CREATE FUNCTION private.quiz_edge_prize_exclusions_v3(p_event_id uuid,p_candidates jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE merchant uuid; excluded jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'quiz_edge_batch_worker' THEN RAISE insufficient_privilege; END IF;
  IF jsonb_typeof(p_candidates) IS DISTINCT FROM 'array' OR jsonb_array_length(p_candidates)>500 THEN
    RAISE EXCEPTION 'invalid candidate page' USING ERRCODE='22023'; END IF;
  SELECT e.merchant_id INTO STRICT merchant FROM public.quiz_events e WHERE e.id=p_event_id
    AND e.admission_settlement_version='v2_edge_manifest' AND e.backend_mode='edge_rooms';
  SELECT coalesce(jsonb_agg(candidate."attemptId"),'[]') INTO excluded
  FROM jsonb_to_recordset(p_candidates) AS candidate("attemptId" uuid,"customerId" uuid)
  WHERE NOT EXISTS (SELECT 1 FROM public.customers c WHERE c.id=candidate."customerId"
    AND c.merchant_id=merchant AND c.deleted_at IS NULL)
  OR EXISTS (SELECT 1 FROM public.customers c JOIN auth.users u ON u.id=c.user_id WHERE c.id=candidate."customerId"
    AND c.merchant_id=merchant AND u.banned_until>statement_timestamp())
  OR EXISTS (SELECT 1 FROM public.quiz_event_admissions a WHERE a.event_id=p_event_id
    AND a.customer_id=candidate."customerId" AND a.status<>'admitted')
  OR EXISTS (SELECT 1 FROM public.quiz_attempts a WHERE a.id=candidate."attemptId" AND a.event_id=p_event_id AND a.status='disqualified')
  OR EXISTS (SELECT 1 FROM public.quiz_attempt_signal_flags f WHERE f.attempt_id=candidate."attemptId" AND f.severity='block');
  RETURN jsonb_build_object('excludedAttemptIds',excluded);
END;
$$;

CREATE FUNCTION private.quiz_edge_candidate_proof_v3(e uuid,v text,rooms text[],cursor_value integer,
  exhausted boolean,candidates jsonb) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT translate(rtrim(encode(extensions.hmac(replace(json_build_array(e,v,rooms,cursor_value,exhausted,
    coalesce((SELECT json_agg(json_build_array(c->>'attemptId',c->>'customerId',c->'score',c->'elapsedMs',c->'submittedAtMs') ORDER BY ordinal)
      FROM jsonb_array_elements(candidates) WITH ORDINALITY t(c,ordinal)), '[]'::json))::text,', ',','),
    secret,'sha256'),'base64'),'='),'+/','-_') FROM private.quiz_edge_archive_signing_keys WHERE id;
$$;
REVOKE ALL ON FUNCTION private.quiz_edge_candidate_proof_v3(uuid,text,text[],integer,boolean,jsonb)
  FROM PUBLIC,anon,authenticated,service_role,quiz_edge_batch_worker;

CREATE FUNCTION private.release_cancelled_quiz_edge_reservation_v3() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.mode='live' AND NEW.admission_settlement_version='v2_edge_manifest'
    AND NEW.status='cancelled' AND OLD.status<>'cancelled' AND EXISTS (
      SELECT 1 FROM public.quiz_prize_reservations WHERE event_id=NEW.id AND state='reserved') THEN
    PERFORM private.release_quiz_prize_reservation_v2(NEW.id,'event_cancelled');
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER release_cancelled_quiz_edge_reservation_v3 AFTER UPDATE OF status ON public.quiz_events
  FOR EACH ROW EXECUTE FUNCTION private.release_cancelled_quiz_edge_reservation_v3();

CREATE FUNCTION private.assert_quiz_edge_sealed_version_v3(e public.quiz_events,m private.quiz_edge_event_manifests,
  p_publication_version text,cancelled boolean) RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE seal_components text; close_ms bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM unnest(m.expected_room_ids) room WHERE NOT EXISTS (
    SELECT 1 FROM private.quiz_edge_archive_receipts r JOIN private.quiz_edge_room_seals s
      ON (s.event_id,s.room_id)=(r.event_id,r.room_id)
      AND s.room_checksum_sha256=r.room_checksum_sha256 AND s.attempt_count=r.attempt_count
      AND s.event_status=CASE WHEN cancelled THEN 'cancelled' ELSE 'completed' END AND s.persisted_close_at=e.edge_persisted_close_at
    WHERE r.event_id=e.id AND r.room_id=room))
    THEN RAISE EXCEPTION 'unsealed expected room'; END IF;

  SELECT string_agg('{"roomId":'||to_json(r.room_id)::text||',"roomChecksumSha256":'||to_json(r.room_checksum_sha256)::text||'}',',' ORDER BY r.room_id COLLATE "C")
    INTO seal_components FROM private.quiz_edge_archive_receipts r WHERE r.event_id=e.id;
  close_ms:=(extract(epoch FROM e.edge_persisted_close_at)*1000)::bigint;
  IF NOT EXISTS (SELECT 1 FROM unnest(CASE WHEN cancelled THEN ARRAY['cancelled'] ELSE ARRAY['persisted_close','scheduled_ends_at'] END) mode
    WHERE encode(extensions.digest('{"eventId":'||to_json(e.id)::text||',"persistedCloseAtMs":'||close_ms||
      ',"sealMode":'||to_json(mode)::text||',"roomChecksums":['||seal_components||']}','sha256'),'hex')=p_publication_version)
    THEN RAISE EXCEPTION 'publication version does not match sealed rooms'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION private.assert_quiz_edge_sealed_version_v3(public.quiz_events,private.quiz_edge_event_manifests,text,boolean)
  FROM PUBLIC,anon,authenticated,service_role,quiz_edge_batch_worker;

CREATE FUNCTION public.settle_quiz_edge_candidates_v3(p_event_id uuid,p_publication_version text,
  p_expected_room_ids text[],p_candidates jsonb,p_cursor integer,p_exhausted boolean,p_candidate_signature text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE e public.quiz_events; m private.quiz_edge_event_manifests; receipt private.quiz_edge_award_receipts;
  winner record; award_attempt_ids uuid[]:='{}'; excluded jsonb; outcome jsonb; final_state text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'quiz_edge_batch_worker' THEN RAISE insufficient_privilege; END IF;
  IF coalesce(length(p_publication_version),0) NOT BETWEEN 1 AND 128 OR p_cursor IS DISTINCT FROM 0
    OR p_exhausted IS NULL OR jsonb_typeof(p_candidates) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid candidate page' USING ERRCODE='22023'; END IF;
  IF jsonb_array_length(p_candidates)>500 OR (NOT p_exhausted AND jsonb_array_length(p_candidates)<>500)
    THEN RAISE EXCEPTION 'invalid candidate page size'; END IF;

  SELECT * INTO STRICT e FROM public.quiz_events WHERE id=p_event_id FOR UPDATE;
  SELECT * INTO STRICT m FROM private.quiz_edge_event_manifests WHERE event_id=p_event_id;
  IF e.backend_mode<>'edge_rooms' OR m.admission_settlement_version<>'v2_edge_manifest'
    OR m.expected_room_ids IS DISTINCT FROM p_expected_room_ids THEN RAISE EXCEPTION 'invalid settlement pin'; END IF;
  IF p_candidate_signature IS NULL OR p_candidate_signature IS DISTINCT FROM
    private.quiz_edge_candidate_proof_v3(e.id,p_publication_version,m.expected_room_ids,p_cursor,p_exhausted,p_candidates) THEN
    RAISE insufficient_privilege; END IF;
  SELECT * INTO receipt FROM private.quiz_edge_award_receipts WHERE event_id=p_event_id;
  IF FOUND THEN
    IF receipt.publication_version<>p_publication_version THEN RAISE EXCEPTION 'conflicting publication version'; END IF;
    RETURN receipt.outcome;
  END IF;
  IF e.status NOT IN ('scheduled','active','finalizing') OR e.ends_at IS NULL OR e.ends_at>clock_timestamp()
    OR e.results_published_at IS NOT NULL THEN RAISE EXCEPTION 'event not settleable'; END IF;
  PERFORM private.assert_quiz_edge_sealed_version_v3(e,m,p_publication_version,false);
  IF NOT EXISTS (SELECT 1 FROM private.quiz_edge_exclusion_snapshots snapshot
    WHERE snapshot.event_id=e.id AND snapshot.publication_version=p_publication_version) THEN
    RAISE EXCEPTION 'eligibility snapshot missing'; END IF;
  -- Repeat authoritative eligibility under the event lock. On changes the coordinator removes
  -- excluded attempts and restarts at zero so an alternate attempt can enter the prize window.
  excluded:=private.quiz_edge_prize_exclusions_v3(e.id,p_candidates)->'excludedAttemptIds';
  IF jsonb_array_length(excluded)>0 THEN RETURN jsonb_build_object('committed',false,'nextCursor',0,
    'excludedAttemptIds',excluded,'awardAttemptIds','[]'::jsonb); END IF;
  SELECT * INTO winner FROM jsonb_to_recordset(p_candidates) AS c("attemptId" uuid,"customerId" uuid,score integer,
    "elapsedMs" bigint,"submittedAtMs" bigint) ORDER BY c.score DESC,c."elapsedMs",c."submittedAtMs",c."attemptId" LIMIT 1;
  IF e.mode<>'live' THEN RAISE EXCEPTION 'unsupported settlement mode'; END IF;
    IF NOT coalesce(private.quiz_live_prize_regulatory_ready_v2(e.id),false) OR e.claim_window_seconds IS NULL OR NOT EXISTS
      (SELECT 1 FROM public.quiz_runtime_control_v2 WHERE singleton AND production_phase AND production_approved
        AND updated_at>=clock_timestamp()-interval '30 seconds') THEN RAISE EXCEPTION 'live award gate unavailable'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.quiz_prize_reservations WHERE event_id=e.id AND state='reserved' FOR UPDATE)
      THEN RAISE EXCEPTION 'prize reservation unavailable'; END IF;
    IF winner."attemptId" IS NULL THEN
      IF jsonb_array_length(p_candidates)>0 THEN RAISE EXCEPTION 'invalid winning candidate'; END IF;
      PERFORM private.release_quiz_prize_reservation_v2(e.id,'no_eligible_winner');
      final_state:='no_winner';
    ELSE
      IF winner.score IS NULL OR winner.score<0 OR winner."elapsedMs" IS NULL OR winner."elapsedMs"<0
        OR winner."submittedAtMs" IS NULL THEN RAISE EXCEPTION 'invalid winning candidate'; END IF;
      PERFORM 1 FROM public.customers WHERE id=winner."customerId" AND merchant_id=e.merchant_id AND deleted_at IS NULL FOR SHARE;
      IF NOT FOUND THEN RETURN jsonb_build_object('committed',false,'nextCursor',0,
        'excludedAttemptIds',jsonb_build_array(winner."attemptId"),'awardAttemptIds','[]'::jsonb); END IF;
      -- Ranked live events permit a single attempt. Materialize the winner only for the existing
      -- canonical award FK, inventory transfer, and customer claim workflow.
      INSERT INTO public.quiz_attempts(id,event_id,customer_id,status,score,started_at,submitted_at,rules_version,backend_mode)
      VALUES(winner."attemptId",e.id,winner."customerId",'scored',winner.score,
        to_timestamp((winner."submittedAtMs"-winner."elapsedMs")/1000.0),to_timestamp(winner."submittedAtMs"/1000.0),
        e.rules_version,'edge_rooms');
      PERFORM private.transfer_quiz_prize_to_winner_v2(e.id,winner."attemptId",winner."customerId");
      award_attempt_ids:=ARRAY[winner."attemptId"]; final_state:='awarded';
    END IF;
  outcome:=jsonb_build_object('committed',true,'nextCursor',NULL,'awardAttemptIds',award_attempt_ids,'excludedAttemptIds','[]'::jsonb);
  INSERT INTO private.quiz_edge_award_receipts VALUES(e.id,p_publication_version,outcome);
  -- Existing publication triggers independently enforce repair readiness and the live runtime gate.
  UPDATE public.quiz_events SET status='completed',finalization_state=final_state,finalization_error_code=NULL,
    attempts_terminalized_at=clock_timestamp(),award_finalized_at=clock_timestamp(),results_published_at=clock_timestamp(),
    updated_at=clock_timestamp() WHERE id=e.id;
  RETURN outcome;
END;
$$;
REVOKE ALL ON FUNCTION private.quiz_edge_prize_exclusions_v3(uuid,jsonb),
  public.settle_quiz_edge_candidates_v3(uuid,text,text[],jsonb,integer,boolean,text)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.settle_quiz_edge_candidates_v3(uuid,text,text[],jsonb,integer,boolean,text) TO quiz_edge_batch_worker;

-- Preserve the existing pre-request guard for all other capabilities. Some installations of
-- the historical guard lack a worker branch, so deny unmapped quiz requests explicitly.
DO $migration$
DECLARE definition text:=pg_get_functiondef('public.enforce_gigl_tracking_worker_request_scope()'::regprocedure);
  guard text:=$guard$
  IF auth.role()='quiz_edge_batch_worker' THEN
    IF current_setting('request.method',true)='POST' AND current_setting('request.path',true) IN (
      '/rpc/ingest_quiz_edge_attempt_batch_v2','/rpc/record_quiz_edge_room_seal_v2',
      '/rpc/get_quiz_edge_reconciliation_status_v2','/rpc/score_quiz_edge_staged_batches_incremental_v2',
      '/rpc/record_quiz_room_archive_v2','/rpc/read_quiz_edge_exclusions_v3','/rpc/settle_quiz_edge_candidates_v3',
      '/rpc/read_quiz_edge_source_control_v2') THEN RETURN; END IF;
    RAISE insufficient_privilege;
  END IF;
$guard$;
BEGIN
  IF strpos(definition,E'\nBEGIN\n')=0 THEN RAISE EXCEPTION 'unknown request guard'; END IF;
  EXECUTE regexp_replace(definition,E'\nBEGIN\n',E'\nBEGIN\n'||guard);
END;
$migration$;
NOTIFY pgrst,'reload schema';
COMMIT;
