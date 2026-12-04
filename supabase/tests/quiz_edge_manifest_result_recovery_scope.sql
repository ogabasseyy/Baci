BEGIN;
SET LOCAL session_replication_role = replica;

DO $test$
<<scope_fixture>>
DECLARE
  event_id uuid := gen_random_uuid();
  merchant_id uuid := gen_random_uuid();
  player_id uuid := gen_random_uuid();
  customer_id uuid := gen_random_uuid();
  result jsonb;
  pinned_rooms text[] := ARRAY[event_id::text || ':room-0000', event_id::text || ':room-0001'];
BEGIN
  IF has_function_privilege('anon', 'public.get_quiz_manifest_result_recovery_scope_v2(uuid)', 'EXECUTE')
    OR has_function_privilege('service_role', 'public.get_quiz_manifest_result_recovery_scope_v2(uuid)', 'EXECUTE')
    OR NOT has_function_privilege('authenticated', 'public.get_quiz_manifest_result_recovery_scope_v2(uuid)', 'EXECUTE')
  THEN RAISE EXCEPTION 'unexpected manifest recovery scope grants'; END IF;

  INSERT INTO auth.users(id,email) VALUES(player_id,'quiz-recovery@example.invalid');
  INSERT INTO public.customers(id,merchant_id,user_id,email)
  VALUES(customer_id,merchant_id,player_id,'quiz-recovery@example.invalid');
  INSERT INTO public.quiz_events(
    id,merchant_id,slug,title,status,mode,contract_version,rules_version,
    backend_mode,expected_room_count,admission_settlement_version,
    starts_at,ends_at,live_window_seconds,compliance_verified,
    regulatory_basis,regulatory_jurisdiction,regulatory_evidence_ref
  ) VALUES (
    event_id,merchant_id,'manifest-recovery-fixture','Manifest Recovery Fixture',
    'active','live',2,'instant-v2','edge_rooms',2,'v2_edge_manifest',
    now()-interval '3 minutes',now()-interval '1 minute',120,true,
    'free_skill_competition','Nigeria','Synthetic fixture'
  );
  INSERT INTO private.quiz_edge_event_manifests VALUES
    (event_id,'v2_edge_manifest',pinned_rooms);

  PERFORM set_config('request.jwt.claim.sub',player_id::text,true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub',player_id,'role','authenticated')::text,true);
  result := public.get_quiz_manifest_result_recovery_scope_v2(event_id);
  IF result IS DISTINCT FROM jsonb_build_object(
    'customerId',customer_id,'merchantId',merchant_id
  ) THEN RAISE EXCEPTION 'known customer cannot recover a terminal manifest attempt'; END IF;

  -- The signed shard uses persisted close time for its seven-day window.
  UPDATE public.quiz_events SET starts_at=now()-interval '8 days 2 minutes',
    ends_at=now()-interval '8 days', edge_persisted_close_at=now()-interval '6 days'
  WHERE id=event_id;
  result := public.get_quiz_manifest_result_recovery_scope_v2(event_id);
  IF result IS NULL
    THEN RAISE EXCEPTION 'late persisted close shortened the actual shard window'; END IF;

  UPDATE public.quiz_events SET edge_persisted_close_at=now()-interval '7 days 1 minute'
  WHERE id=event_id;
  result := public.get_quiz_manifest_result_recovery_scope_v2(event_id);
  IF result IS NOT NULL
    THEN RAISE EXCEPTION 'expired shard recovery remains redirectable'; END IF;

  UPDATE public.quiz_events SET status='cancelled' WHERE id=event_id;
  result := public.get_quiz_manifest_result_recovery_scope_v2(event_id);
  IF result IS NOT NULL
    THEN RAISE EXCEPTION 'cancelled attempt was routed to final result recovery'; END IF;
  UPDATE public.quiz_events
  SET starts_at = now() - interval '1 minute', ends_at = now() + interval '1 minute',
    edge_persisted_close_at = now()
  WHERE id = event_id;
  UPDATE public.quiz_events
  SET edge_admission_enabled=true, edge_admission_entrant_cap=20
  WHERE id=event_id;
  result := public.get_quiz_manifest_result_recovery_scope_v2(event_id);
  IF result IS DISTINCT FROM jsonb_build_object(
    'customerId', customer_id, 'merchantId', merchant_id,
    'cancelledRoomId', pinned_rooms[1 + (abs(hashtextextended(event_id::text || ':' || customer_id::text, 0)::numeric) % 2)::integer]
  ) THEN RAISE EXCEPTION 'edge-only cancelled recovery lost the pinned room'; END IF;
  INSERT INTO public.quiz_event_admissions (
    event_id, merchant_id, customer_id, user_id, room_index, room_id,
    device_hash, rules_version, app_version, platform, check_in_request_id, status
  ) VALUES (
    event_id, merchant_id, customer_id, player_id, 0, event_id::text || ':room-0000',
    repeat('a', 64), 'instant-v2', 'fixture', 'ios', gen_random_uuid(), 'cancelled'
  );
  result := public.get_quiz_manifest_result_recovery_scope_v2(event_id);
  IF result IS DISTINCT FROM jsonb_build_object(
    'customerId', customer_id, 'merchantId', merchant_id, 'cancelledRoomId', event_id::text || ':room-0000'
  ) THEN RAISE EXCEPTION 'early cancellation did not recover the pinned admission room'; END IF;
  UPDATE public.quiz_event_admissions AS admission SET status = 'revoked'
  WHERE admission.event_id = scope_fixture.event_id;
  IF public.get_quiz_manifest_result_recovery_scope_v2(event_id) IS NOT NULL
    THEN RAISE EXCEPTION 'revoked legacy admission fell through to edge-only recovery'; END IF;
  result := public.resume_quiz_attempt_v2(event_id, NULL);
  IF result->'manifest_reader' IS DISTINCT FROM jsonb_build_object(
    'customerId', customer_id, 'merchantId', merchant_id
  ) THEN RAISE EXCEPTION 'early cancellation did not redirect active-attempt recovery'; END IF;

  UPDATE public.quiz_events SET status='completed', edge_persisted_close_at=now()-interval '6 days' WHERE id=event_id;

  IF public.get_quiz_manifest_result_recovery_scope_v2(gen_random_uuid()) IS NOT NULL
    THEN RAISE EXCEPTION 'unrelated event received manifest recovery authority'; END IF;

  PERFORM set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub',current_setting('request.jwt.claim.sub'),'role','authenticated')::text,true);
  result := public.get_quiz_manifest_result_recovery_scope_v2(event_id);
  IF result IS NOT NULL THEN
    RAISE EXCEPTION 'noncustomer received manifest recovery authority';
  END IF;
END;
$test$;

ROLLBACK;
