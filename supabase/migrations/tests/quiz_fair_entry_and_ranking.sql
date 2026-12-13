BEGIN;

-- Exercise the real standings trigger and final candidate query. Empty and
-- timeout-only attempts finish faster than the player who actually answered.
DO $$
DECLARE
  v_event uuid := gen_random_uuid();
  v_player uuid := gen_random_uuid();
  v_empty uuid := gen_random_uuid();
  v_timeout uuid := gen_random_uuid();
  v_late uuid := gen_random_uuid();
  v_wrong uuid := gen_random_uuid();
  v_question uuid;
  v_start timestamptz := clock_timestamp();
BEGIN
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.customers (id, merchant_id, email)
  VALUES (v_player, gen_random_uuid(), 'fair-quiz@example.invalid');
  INSERT INTO public.quiz_events (
    id, merchant_id, slug, title, mode, status, contract_version, starts_at, ends_at,
    question_count, time_per_question_seconds, maximum_play_seconds,
    live_window_seconds, max_attempts, time_zone, rules_version
  ) VALUES (
    v_event, gen_random_uuid(), 'fair-quiz', 'Fair quiz', 'test', 'active', 2,
    v_start, v_start + interval '5 minutes', 1, 10, 10, 300, 4, 'Africa/Lagos', 'v2'
  );
  INSERT INTO public.quiz_attempts (id, event_id, customer_id, started_at, attempt_number, status)
  VALUES (v_empty, v_event, v_player, v_start, 1, 'submitted'),
         (v_timeout, v_event, v_player, v_start, 2, 'submitted'),
         (v_late, v_event, v_player, v_start, 3, 'submitted'),
         (v_wrong, v_event, v_player, v_start, 4, 'submitted');
  FOREACH v_question IN ARRAY ARRAY[v_timeout, v_late, v_wrong] LOOP
    INSERT INTO public.quiz_attempt_questions (
      attempt_id, slot_id, variant_id, position, time_limit_ms
    ) VALUES (v_question, gen_random_uuid(), gen_random_uuid(), 1, 10000);
    INSERT INTO public.quiz_attempt_answers (attempt_question_id, answer_payload)
    SELECT id, CASE WHEN attempt_id = v_timeout THEN '{"timeout":true}'::jsonb
      ELSE jsonb_build_object('selected_answer_hash', repeat('f',64), 'late', attempt_id = v_late) END
    FROM public.quiz_attempt_questions WHERE attempt_id = v_question;
  END LOOP;
  SET LOCAL session_replication_role = origin;
  UPDATE public.quiz_attempts SET status = 'submitted',
    submitted_at = v_start + attempt_number * interval '1 second'
  WHERE event_id = v_event;
  IF (SELECT attempt_id FROM public.quiz_live_standings_v2 WHERE event_id = v_event)
      IS DISTINCT FROM v_wrong OR
     (SELECT attempt_id FROM private.quiz_ranked_candidates_v2(v_event) WHERE rank = 1)
      IS DISTINCT FROM v_wrong THEN
    RAISE EXCEPTION 'Empty or timeout-only attempts displaced an actual zero-score answer';
  END IF;

  -- Edge v1 materializes before canonical answer backfill.
  SET LOCAL session_replication_role = replica;
  UPDATE public.quiz_attempts SET backend_mode = 'edge_rooms' WHERE event_id = v_event;
  DELETE FROM public.quiz_attempt_answers WHERE attempt_question_id IN (
    SELECT id FROM public.quiz_attempt_questions WHERE attempt_id IN (v_wrong, v_timeout, v_late)
  );
  INSERT INTO private.quiz_edge_attempt_staging (
    event_id, attempt_id, room_id, batch_id, started_at, close_reason, bundle_checksum_sha256, answers
  ) VALUES
    (v_event, v_empty, 'r', 'b', v_start, 'completed', repeat('a',64), '[]'),
    (v_event, v_timeout, 'r', 'b', v_start, 'completed', repeat('a',64), '[{"timeout":true}]'),
    (v_event, v_late, 'r', 'b', v_start, 'completed', repeat('a',64),
      jsonb_build_array(jsonb_build_object('raw_answer','wrong','timeout',false,
        'issued_at',v_start,'received_at',v_start + interval '10 seconds'))),
    (v_event, v_wrong, 'r', 'b', v_start, 'completed', repeat('a',64),
      jsonb_build_array(jsonb_build_object('raw_answer','wrong','timeout',false,
        'issued_at',v_start,'received_at',v_start + interval '1 second')));
  IF (SELECT attempt_id FROM private.quiz_ranked_candidates_v2(v_event) WHERE rank = 1)
      IS DISTINCT FROM v_wrong THEN
    RAISE EXCEPTION 'Staged answers did not determine eligibility before backfill';
  END IF;

  -- A pre-issue choice gets a hash and a clamped timestamp during backfill.
  -- Its faster attempt must not displace the timely wrong answer.
  UPDATE private.quiz_edge_attempt_staging
  SET answers = jsonb_build_array(jsonb_build_object(
    'raw_answer', 'wrong', 'timeout', false, 'issued_at', v_start,
    'received_at', v_start - interval '1 millisecond'))
  WHERE event_id = v_event AND attempt_id = v_late;
  IF (SELECT attempt_id FROM private.quiz_ranked_candidates_v2(v_event) WHERE rank = 1)
      IS DISTINCT FROM v_wrong THEN
    RAISE EXCEPTION 'Pre-issue choice qualified before backfill';
  END IF;
  INSERT INTO public.quiz_attempt_answers (attempt_question_id, answered_at, answer_payload)
  SELECT id, v_start, jsonb_build_object(
    'selected_answer_hash', repeat('f',64), 'timeout', false, 'late', false)
  FROM public.quiz_attempt_questions WHERE attempt_id IN (v_late, v_wrong);
  IF (SELECT attempt_id FROM private.quiz_ranked_candidates_v2(v_event) WHERE rank = 1)
      IS DISTINCT FROM v_wrong THEN
    RAISE EXCEPTION 'Canonical backfill overrode staged issuance evidence';
  END IF;
  DELETE FROM private.quiz_edge_attempt_staging
  WHERE event_id = v_event AND attempt_id = v_wrong;
  IF (SELECT attempt_id FROM private.quiz_ranked_candidates_v2(v_event) WHERE rank = 1)
      IS DISTINCT FROM v_wrong THEN
    RAISE EXCEPTION 'Missing staging evidence blocked an eligible canonical answer';
  END IF;
END;
$$;

-- As in the age-gate suite, isolate route HMAC validation within this rollback.
CREATE OR REPLACE FUNCTION public.quiz_route_proof_valid(
  p_route_proof jsonb,
  p_expected_action text DEFAULT NULL,
  p_expected_subject_id text DEFAULT NULL,
  p_expected_user_id uuid DEFAULT NULL
) RETURNS boolean LANGUAGE sql AS 'SELECT true';

DO $$
DECLARE
  merchant uuid := gen_random_uuid();
  player uuid := gen_random_uuid();
  actor uuid := gen_random_uuid();
  event uuid := gen_random_uuid();
  attempt uuid := gen_random_uuid();
  request uuid := gen_random_uuid();
  result jsonb;
  observed_at timestamptz := clock_timestamp();
BEGIN
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub', actor, 'role', 'authenticated')::text, true);
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.customers (id, merchant_id, user_id, username, date_of_birth, email)
  VALUES (player, merchant, actor, 'fairtester', '1990-01-01', 'fair-start@example.invalid');
  INSERT INTO public.quiz_events (
    id, merchant_id, slug, title, mode, status, contract_version, starts_at, ends_at,
    question_count, time_per_question_seconds, maximum_play_seconds,
    live_window_seconds, max_attempts, time_zone, rules_version
  ) VALUES (
    event, merchant, 'fair-start', 'Fair start', 'test', 'active', 2,
    observed_at - interval '295 seconds', observed_at + interval '5 seconds',
    1, 10, 10, 300, 2, 'Africa/Lagos', 'v2'
  );
  INSERT INTO public.quiz_event_testers (event_id, merchant_id, user_id)
  VALUES (event, merchant, actor);
  INSERT INTO public.quiz_attempts (id, customer_id, event_id, start_request_id, status)
  VALUES (attempt, player, event, request, 'started');
  SET LOCAL session_replication_role = origin;

  result := private.start_quiz_attempt_v2_core(
    event, 'standard', 'v2', true, gen_random_uuid(), '1', 'ios', '{}', actor, false);
  IF result->>'attemptId' IS DISTINCT FROM attempt::text OR result->>'resumed' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Active attempt did not resume inside cutoff';
  END IF;
  UPDATE public.quiz_attempts SET status = 'submitted', submitted_at = clock_timestamp()
  WHERE id = attempt;
  result := private.start_quiz_attempt_v2_core(
    event, 'standard', 'v2', true, request, '1', 'ios', '{}', actor, false);
  IF result->>'attemptId' IS DISTINCT FROM attempt::text OR result->>'resumed' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Matching start request did not resume inside cutoff';
  END IF;
  BEGIN
    PERFORM private.start_quiz_attempt_v2_core(
      event, 'standard', 'v2', true, gen_random_uuid(), '1', 'ios', '{}', actor, false);
    RAISE EXCEPTION 'Fresh attempt started inside cutoff';
  EXCEPTION WHEN SQLSTATE 'QZ002' THEN NULL;
  END;
END;
$$;
ROLLBACK;
