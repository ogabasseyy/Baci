BEGIN;
SET LOCAL session_replication_role = replica;

DO $test$
DECLARE
  event_id uuid := gen_random_uuid();
  merchant_id uuid := gen_random_uuid();
  player_id uuid := gen_random_uuid();
  customer_id uuid := gen_random_uuid();
  result jsonb;
BEGIN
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
    'completed','live',2,'instant-v2','edge_rooms',1,'v2_edge_manifest',
    now()-interval '3 minutes',now()-interval '1 minute',120,true,
    'free_skill_competition','Nigeria','Synthetic fixture'
  );
  INSERT INTO private.quiz_edge_event_manifests VALUES
    (event_id,'v2_edge_manifest',ARRAY[event_id::text||':room-0000']);

  PERFORM set_config('request.jwt.claim.sub',player_id::text,true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub',player_id,'role','authenticated')::text,true);
  result := public.resume_quiz_attempt_v2(event_id);
  IF result->'manifest_reader' IS DISTINCT FROM jsonb_build_object(
    'customerId',customer_id,'merchantId',merchant_id
  ) THEN RAISE EXCEPTION 'known customer cannot recover a terminal manifest attempt'; END IF;

  -- The signed shard uses persisted close time for its seven-day window.
  UPDATE public.quiz_events SET starts_at=now()-interval '8 days 2 minutes',
    ends_at=now()-interval '8 days', edge_persisted_close_at=now()-interval '6 days'
  WHERE id=event_id;
  result := public.resume_quiz_attempt_v2(event_id);
  IF NOT result ? 'manifest_reader'
    THEN RAISE EXCEPTION 'late persisted close shortened the actual shard window'; END IF;

  UPDATE public.quiz_events SET edge_persisted_close_at=now()-interval '7 days 1 minute'
  WHERE id=event_id;
  result := public.resume_quiz_attempt_v2(event_id);
  IF result->>'availability' IS DISTINCT FROM 'unavailable' OR result ? 'manifest_reader'
    THEN RAISE EXCEPTION 'expired shard recovery remains redirectable'; END IF;

  UPDATE public.quiz_events SET status='cancelled' WHERE id=event_id;
  result := public.resume_quiz_attempt_v2(event_id);
  IF result->>'availability' IS DISTINCT FROM 'cancelled' OR result ? 'manifest_reader'
    THEN RAISE EXCEPTION 'cancelled attempt was routed to final result recovery'; END IF;
  UPDATE public.quiz_events SET status='completed', edge_persisted_close_at=now()-interval '6 days' WHERE id=event_id;

  PERFORM set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub',current_setting('request.jwt.claim.sub'),'role','authenticated')::text,true);
  result := public.resume_quiz_attempt_v2(event_id);
  IF result ? 'manifest_reader' THEN
    RAISE EXCEPTION 'noncustomer received manifest recovery authority';
  END IF;
END;
$test$;

ROLLBACK;
