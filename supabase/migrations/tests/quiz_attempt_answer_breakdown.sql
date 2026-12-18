-- Synthetic finalized attempts, with all fixture changes rolled back.
BEGIN;
SET LOCAL session_replication_role = replica;

DO $$
DECLARE
  merchant_id uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid();
  viewer_id uuid := gen_random_uuid();
  customer_id uuid := gen_random_uuid();
  postgres_event uuid := gen_random_uuid();
  edge_event uuid := gen_random_uuid();
  attempt_id uuid := gen_random_uuid();
  question_id uuid;
  answered_variant uuid;
  slot_id uuid;
  variant_id uuid;
  position integer;
  result jsonb;
  expected_room text;
  rooms text[] := ARRAY[edge_event::text || ':room-0000', edge_event::text || ':room-0001'];
  rpc text := 'public.get_quiz_attempt_answer_breakdown_v2(uuid,uuid)';
BEGIN
  IF has_function_privilege('anon', rpc, 'EXECUTE')
    OR has_function_privilege('service_role', rpc, 'EXECUTE')
    OR NOT has_function_privilege('authenticated', rpc, 'EXECUTE') THEN
    RAISE EXCEPTION 'unexpected breakdown RPC grants';
  END IF;

  INSERT INTO public.merchants(id, user_id, email, business_name, slug, payout_currency)
  VALUES (merchant_id, owner_id, 'breakdown-owner@example.invalid', 'Quiz Breakdown Fixture',
    'quiz-breakdown-fixture', 'NGN');
  INSERT INTO public.customers(id, merchant_id, email, first_name, last_name, user_id)
  VALUES (customer_id, merchant_id, 'breakdown-player@example.invalid', 'Quiz', 'Player', owner_id);
  INSERT INTO public.quiz_events(
    id, merchant_id, slug, title, status, starts_at, ends_at, live_window_seconds,
    mode, contract_version, rules_version, backend_mode, expected_room_count,
    admission_settlement_version, claim_window_seconds, question_count,
    maximum_play_seconds, compliance_verified,
    regulatory_basis, regulatory_jurisdiction, regulatory_evidence_ref
  ) VALUES
    (postgres_event, merchant_id, 'breakdown-postgres', 'Quiz Breakdown Postgres',
      'active', now()-interval '2 minutes', now()-interval '1 minute', 60,
      'test', 2, 'instant-v2', 'postgres', NULL, 'v1_pg_admissions', 60, 4, 120, false,
      NULL, NULL, NULL),
    (edge_event, merchant_id, 'breakdown-edge', 'Quiz Breakdown Edge',
      'active', now()-interval '2 minutes', now()-interval '1 minute', 60,
      'live', 2, 'instant-v2', 'edge_rooms', 2, 'v2_edge_manifest', 60, 4, 120, true,
      'free_skill_competition', 'NG-LA', 'Synthetic evidence');
  INSERT INTO private.quiz_edge_event_manifests VALUES (edge_event, 'v2_edge_manifest', rooms);
  INSERT INTO public.quiz_attempts(
    id, event_id, customer_id, status, score, started_at, submitted_at, rules_version, backend_mode
  ) VALUES (attempt_id, postgres_event, customer_id, 'scored', 1,
    now()-interval '2 minutes', now()-interval '1 minute', 'instant-v2', 'postgres');

  FOR position IN 1..4 LOOP
    slot_id := gen_random_uuid();
    variant_id := gen_random_uuid();
    question_id := gen_random_uuid();
    INSERT INTO public.quiz_question_slots(id, event_id, slot_index)
    VALUES (slot_id, postgres_event, position);
    INSERT INTO public.quiz_question_variants(id, slot_id, variant_key, prompt, options, answer_key_hash)
    VALUES (variant_id, slot_id, 'v1', 'Question ' || position,
      '[{"id":"a","label":"Correct"},{"id":"b","label":"Incorrect"}]',
      public.quiz_answer_key_hash('a'));
    INSERT INTO public.quiz_attempt_questions(id, attempt_id, slot_id, variant_id, position, issued_at, option_order)
    VALUES (question_id, attempt_id, slot_id, variant_id, position,
      CASE WHEN position < 4 THEN now()-interval '2 minutes' END, '["b","a"]');
    IF position = 1 THEN
      answered_variant := variant_id;
    END IF;
    IF position IN (1, 3) THEN
      INSERT INTO public.quiz_attempt_answers(attempt_question_id, answer_payload, score_delta)
      VALUES (question_id, jsonb_build_object('selected_answer_hash',
        public.quiz_answer_key_hash(CASE WHEN position = 1 THEN 'b' ELSE 'a' END)),
        CASE WHEN position = 1 THEN 0 ELSE 1 END);
    END IF;
  END LOOP;

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', owner_id, 'role', 'authenticated')::text, true);
  IF public.get_quiz_attempt_answer_breakdown_v2(attempt_id, postgres_event) IS NOT NULL
    OR public.get_quiz_attempt_answer_breakdown_v2(attempt_id, edge_event) IS NOT NULL THEN
    RAISE EXCEPTION 'active quiz returned breakdown data or Worker scope';
  END IF;

  UPDATE public.quiz_events SET status = 'completed', results_published_at = now()+interval '1 minute'
  WHERE id IN (postgres_event, edge_event);
  IF public.get_quiz_attempt_answer_breakdown_v2(attempt_id, postgres_event) IS NOT NULL
    OR public.get_quiz_attempt_answer_breakdown_v2(attempt_id, edge_event) IS NOT NULL THEN
    RAISE EXCEPTION 'future publication returned breakdown data or Worker scope';
  END IF;

  UPDATE public.quiz_events SET results_published_at = now()-interval '1 second'
  WHERE id IN (postgres_event, edge_event);
  IF public.get_quiz_attempt_answer_breakdown_v2(attempt_id, postgres_event) IS NOT NULL THEN
    RAISE EXCEPTION 'attempt without a published result returned a breakdown';
  END IF;

  INSERT INTO public.quiz_event_results_v2(
    event_id, attempt_id, customer_id, rank, score, total_time_seconds,
    total_time_milliseconds, submitted_at, attempt_status
  ) VALUES (postgres_event, attempt_id, customer_id, 1, 1, 10, 10000, now()-interval '1 minute', 'scored');
  result := public.get_quiz_attempt_answer_breakdown_v2(attempt_id, postgres_event);
  IF result IS DISTINCT FROM '{
    "kind":"postgres",
    "breakdown":[
      {"questionText":"Question 1","selectedOptionLabel":"Incorrect","correctOptionLabel":"Correct","isCorrect":false},
      {"questionText":"Question 2","selectedOptionLabel":null,"correctOptionLabel":"Correct","isCorrect":false},
      {"questionText":"Question 3","selectedOptionLabel":"Correct","correctOptionLabel":"Correct","isCorrect":true}
    ]
  }'::jsonb
    OR public.get_quiz_attempt_answer_breakdown_v2(gen_random_uuid(), postgres_event) IS NOT NULL
    OR public.get_quiz_attempt_answer_breakdown_v2(attempt_id, gen_random_uuid()) IS NOT NULL THEN
    RAISE EXCEPTION 'unexpected owned question breakdown or attempt/event scope: %', result;
  END IF;

  UPDATE public.quiz_question_variants SET answer_key_hash = public.quiz_answer_key_hash('b')
  WHERE id = answered_variant;
  IF public.get_quiz_attempt_answer_breakdown_v2(attempt_id, postgres_event) IS NOT NULL THEN
    RAISE EXCEPTION 'edited answer key contradicted the recorded score but returned a breakdown';
  END IF;

  UPDATE public.quiz_question_variants SET answer_key_hash = public.quiz_answer_key_hash('a'),
    options = '[{"id":"a","label":"Correct"}]' WHERE id = answered_variant;
  IF public.get_quiz_attempt_answer_breakdown_v2(attempt_id, postgres_event) IS NOT NULL THEN
    RAISE EXCEPTION 'missing selected option returned a partial breakdown';
  END IF;

  UPDATE public.quiz_question_variants
  SET options = '[{"id":"a","label":"Correct"},{"id":"b","label":"Incorrect"}]'
  WHERE id = answered_variant;
  IF public.get_quiz_attempt_answer_breakdown_v2(attempt_id, postgres_event) IS DISTINCT FROM result THEN
    RAISE EXCEPTION 'restoring the issued options did not restore the original breakdown';
  END IF;

  expected_room := rooms[(abs(hashtextextended(edge_event::text || ':' || customer_id::text, 0)::numeric)
    % cardinality(rooms))::integer + 1];
  result := public.get_quiz_attempt_answer_breakdown_v2(gen_random_uuid(), edge_event);
  IF result IS DISTINCT FROM jsonb_build_object(
    'kind', 'edge', 'customerId', customer_id, 'roomId', expected_room
  ) THEN
    RAISE EXCEPTION 'direct Edge admission did not return only the deterministic Worker scope: %', result;
  END IF;

  PERFORM set_config('request.jwt.claim.sub', viewer_id::text, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', viewer_id, 'role', 'authenticated')::text, true);
  IF public.get_quiz_attempt_answer_breakdown_v2(attempt_id, postgres_event) IS NOT NULL
    OR public.get_quiz_attempt_answer_breakdown_v2(attempt_id, edge_event) IS NOT NULL THEN
    RAISE EXCEPTION 'another viewer received a breakdown or Worker scope';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', owner_id::text, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', owner_id, 'role', 'authenticated')::text, true);
  UPDATE public.quiz_events SET results_published_at = now()-interval '8 days',
    edge_persisted_close_at = now()-interval '8 days' WHERE id = edge_event;
  IF public.get_quiz_attempt_answer_breakdown_v2(gen_random_uuid(), edge_event) IS NOT NULL THEN
    RAISE EXCEPTION 'expired Edge transcript returned Worker scope';
  END IF;

  UPDATE public.customers AS customer SET deleted_at = now() WHERE customer.id = customer_id;
  IF public.get_quiz_attempt_answer_breakdown_v2(attempt_id, postgres_event) IS NOT NULL THEN
    RAISE EXCEPTION 'deleted customer received their former breakdown';
  END IF;
END;
$$;

ROLLBACK;
