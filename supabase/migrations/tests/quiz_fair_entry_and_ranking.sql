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
  v_def text;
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
  SELECT pg_get_functiondef(
    'private.start_quiz_attempt_v2_core(uuid,text,text,boolean,uuid,text,text,jsonb,uuid,boolean)'::regprocedure
  ) INTO v_def;
  IF strpos(v_def, 'v_now + pg_catalog.make_interval(secs => v_event.time_per_question_seconds) > v_event.ends_at')
      NOT BETWEEN strpos(v_def, 'attempt.start_request_id = p_start_request_id')
                  AND strpos(v_def, 'INSERT INTO public.quiz_attempts') THEN
    RAISE EXCEPTION 'Start cutoff must follow resume/retry checks and precede attempt insertion';
  END IF;
END;
$$;
ROLLBACK;
