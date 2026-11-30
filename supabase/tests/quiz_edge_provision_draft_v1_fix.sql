-- Regression test: newly generated drafts from `create_merchant_quiz_draft`
-- have database defaults `contract_version = 1`, `mode = 'live'`, and 1 variant
-- per slot before `launchMerchantQuizDraftV2` promotes them to v2.
-- Verifies:
-- 1. Live-mode preparation rejects a 1-variant v1 draft with QZ003 without
--    mutating `backend_mode`.
-- 2. Test-mode preparation (`p_mode = 'test'`) succeeds on a generator-default
--    v1 draft and emits `config.mode = 'test'`.
-- 3. `reset_quiz_edge_rooms_draft_v2` reverts the v1 draft back to `postgres`.
-- 4. Once 3 active hashed variants exist, live-mode preparation succeeds.
-- 5. Active v1 events remain rejected with QZ061 (draft-only invariant).

\set ON_ERROR_STOP on
BEGIN;

SET LOCAL session_replication_role = replica;

INSERT INTO auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) VALUES (
  '99000000-0000-4000-8000-000000000091',
  '00000000-0000-0000-0000-000000000000',
  'authenticated',
  'authenticated',
  'edge-v1-draft@example.com',
  'test',
  now(), now(), now(), '{}'::jsonb, '{}'::jsonb
);

INSERT INTO public.merchants (id, user_id, email, business_name, slug, payout_currency)
VALUES (
  '99000000-0000-4000-8000-000000000191',
  '99000000-0000-4000-8000-000000000091',
  'edge-v1-draft@example.com',
  'Edge V1 Draft Merchant',
  'edge-v1-draft-merchant',
  'NGN'
);

-- Generator-default draft row: contract_version = 1, mode = 'live'
INSERT INTO public.quiz_events (
  id, merchant_id, slug, title, status, starts_at, ends_at,
  mode, contract_version, rules_version, question_count,
  time_per_question_seconds, maximum_play_seconds, live_window_seconds,
  max_attempts, time_zone, backend_mode, settings
) VALUES
  (
    '99000000-0000-4000-8000-000000000491',
    '99000000-0000-4000-8000-000000000191',
    'edge-v1-draft-quiz', 'Edge V1 Draft Quiz', 'draft',
    '2026-11-30T10:00:00Z', '2026-11-30T10:10:00Z',
    'live', 1, 'test-v1', 1, 15, 15, 600, 3, 'Africa/Lagos',
    'postgres', '{}'::jsonb
  ),
  (
    '99000000-0000-4000-8000-000000000492',
    '99000000-0000-4000-8000-000000000191',
    'edge-v1-active-quiz', 'Edge V1 Active Quiz', 'active',
    '2026-11-30T10:00:00Z', '2026-11-30T10:10:00Z',
    'live', 1, 'test-v1', 1, 15, 15, 600, 3, 'Africa/Lagos',
    'postgres', '{}'::jsonb
  );

INSERT INTO public.quiz_question_slots (id, event_id, slot_index, active) VALUES (
  '99000000-0000-4000-8000-000000000591',
  '99000000-0000-4000-8000-000000000491',
  1,
  true
);

INSERT INTO public.quiz_question_variants (
  id, slot_id, variant_key, prompt, options, answer_key_hash, active
) VALUES (
  '99000000-0000-4000-8000-000000000691',
  '99000000-0000-4000-8000-000000000591',
  'gemma-1',
  'Which chip debuted in iPhone 13?',
  '[{"id":"a","label":"A15 Bionic"},{"id":"b","label":"A14 Bionic"}]'::jsonb,
  'deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
  true
);

SET LOCAL session_replication_role = origin;

DO $$
DECLARE
  v_payload jsonb;
  v_backend text;
  v_room_count integer;
  v_sqlstate text;
BEGIN
  PERFORM pg_catalog.set_config(
    'request.jwt.claim.sub',
    '99000000-0000-4000-8000-000000000091',
    true
  );
  PERFORM pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);

  -- 1. Live-mode prepare on a 1-variant generator-default v1 draft -> QZ003
  BEGIN
    PERFORM public.prepare_quiz_edge_rooms_v2(
      '99000000-0000-4000-8000-000000000491',
      '99000000-0000-4000-8000-000000000191',
      4,
      '2026-11-30T10:00:00Z'::timestamptz,
      '2026-11-30T10:10:00Z'::timestamptz,
      'scheduled',
      'live-v1',
      1,
      15,
      1,
      'live'
    );
    RAISE EXCEPTION 'expected QZ003 for live v1 draft with only 1 variant';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE;
    IF v_sqlstate <> 'QZ003' THEN
      RAISE EXCEPTION 'expected QZ003 for live 1-variant v1 draft, got %', v_sqlstate;
    END IF;
  END;

  SELECT backend_mode INTO v_backend
  FROM public.quiz_events
  WHERE id = '99000000-0000-4000-8000-000000000491';
  IF v_backend <> 'postgres' THEN
    RAISE EXCEPTION 'rejected live prepare must not flip backend_mode, got %', v_backend;
  END IF;

  -- 2. Test-mode prepare on the same mode='live' v1 draft emits config.mode='test'
  v_payload := public.prepare_quiz_edge_rooms_v2(
    '99000000-0000-4000-8000-000000000491',
    '99000000-0000-4000-8000-000000000191',
    4,
    '2026-11-30T10:00:00Z'::timestamptz,
    '2026-11-30T10:10:00Z'::timestamptz,
    'scheduled',
    'test-v1',
    1,
    15,
    3,
    'test'
  );

  IF pg_catalog.jsonb_array_length(v_payload -> 'roomIds') <> 4
    OR (v_payload -> 'config' ->> 'contractVersion')::integer <> 2
    OR (v_payload -> 'config' ->> 'mode') <> 'test'
    OR (v_payload -> 'config' ->> 'status') <> 'scheduled'
  THEN
    RAISE EXCEPTION 'unexpected payload for v1 test draft: %', v_payload;
  END IF;

  SELECT backend_mode, expected_room_count
  INTO v_backend, v_room_count
  FROM public.quiz_events
  WHERE id = '99000000-0000-4000-8000-000000000491';

  IF v_backend <> 'edge_rooms' OR v_room_count <> 4 THEN
    RAISE EXCEPTION 'expected edge_rooms/4 after prepare, got %/%', v_backend, v_room_count;
  END IF;

  -- 3. Reset reverts the v1 draft back to postgres / NULL
  PERFORM public.reset_quiz_edge_rooms_draft_v2(
    '99000000-0000-4000-8000-000000000491',
    '99000000-0000-4000-8000-000000000191'
  );

  SELECT backend_mode, expected_room_count
  INTO v_backend, v_room_count
  FROM public.quiz_events
  WHERE id = '99000000-0000-4000-8000-000000000491';

  IF v_backend <> 'postgres' OR v_room_count IS NOT NULL THEN
    RAISE EXCEPTION 'expected postgres/NULL after reset on v1 draft, got %/%', v_backend, v_room_count;
  END IF;

  -- 4. Adding 2 more active hashed variants satisfies live-mode pool requirement
  INSERT INTO public.quiz_question_variants (
    id, slot_id, variant_key, prompt, options, answer_key_hash, active
  ) VALUES
    (
      '99000000-0000-4000-8000-000000000692',
      '99000000-0000-4000-8000-000000000591',
      'gemma-2',
      'Which Apple SoC powered iPhone 13?',
      '[{"id":"a","label":"A15 Bionic"},{"id":"b","label":"A14 Bionic"}]'::jsonb,
      'deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
      true
    ),
    (
      '99000000-0000-4000-8000-000000000693',
      '99000000-0000-4000-8000-000000000591',
      'gemma-3',
      'What processor shipped inside iPhone 13?',
      '[{"id":"a","label":"A15 Bionic"},{"id":"b","label":"A14 Bionic"}]'::jsonb,
      'deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
      true
    );

  v_payload := public.prepare_quiz_edge_rooms_v2(
    '99000000-0000-4000-8000-000000000491',
    '99000000-0000-4000-8000-000000000191',
    8,
    '2026-11-30T10:00:00Z'::timestamptz,
    '2026-11-30T10:01:30Z'::timestamptz,
    'scheduled',
    'live-v1',
    1,
    15,
    1,
    'live'
  );

  IF pg_catalog.jsonb_array_length(v_payload -> 'roomIds') <> 8
    OR (v_payload -> 'config' ->> 'mode') <> 'live'
  THEN
    RAISE EXCEPTION 'unexpected payload for v1 live draft with 3 variants: %', v_payload;
  END IF;

  -- 5. Active v1 event is still rejected with QZ061 (draft-only invariant)
  BEGIN
    PERFORM public.prepare_quiz_edge_rooms_v2(
      '99000000-0000-4000-8000-000000000492',
      '99000000-0000-4000-8000-000000000191',
      4
    );
    RAISE EXCEPTION 'expected QZ061 for active v1 event';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE;
    IF v_sqlstate <> 'QZ061' THEN
      RAISE EXCEPTION 'expected QZ061 for active v1 event, got %', v_sqlstate;
    END IF;
  END;
END;
$$;

ROLLBACK;
