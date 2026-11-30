-- Regression test: newly generated drafts have default `contract_version = 1`
-- before `launchMerchantQuizDraftV2` promotes them to `contract_version = 2`.
-- Verifies both `prepare_quiz_edge_rooms_v2` and `reset_quiz_edge_rooms_draft_v2`
-- succeed on a `contract_version = 1` draft event.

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

INSERT INTO public.quiz_events (
  id, merchant_id, slug, title, status, starts_at, ends_at,
  mode, contract_version, rules_version, question_count,
  time_per_question_seconds, maximum_play_seconds, live_window_seconds,
  max_attempts, time_zone, backend_mode, settings
) VALUES (
  '99000000-0000-4000-8000-000000000491',
  '99000000-0000-4000-8000-000000000191',
  'edge-v1-draft-quiz', 'Edge V1 Draft Quiz', 'draft',
  '2026-11-30T10:00:00Z', '2026-11-30T10:10:00Z',
  'test', 1, 'test-v1', 1, 15, 15, 600, 3, 'Africa/Lagos',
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
BEGIN
  PERFORM pg_catalog.set_config(
    'request.jwt.claim.sub',
    '99000000-0000-4000-8000-000000000091',
    true
  );
  PERFORM pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);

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
    3
  );

  IF pg_catalog.jsonb_array_length(v_payload -> 'roomIds') <> 4
    OR (v_payload -> 'config' ->> 'contractVersion')::integer <> 2
    OR (v_payload -> 'config' ->> 'status') <> 'scheduled'
  THEN
    RAISE EXCEPTION 'unexpected payload for v1 draft: %', v_payload;
  END IF;

  SELECT backend_mode, expected_room_count
  INTO v_backend, v_room_count
  FROM public.quiz_events
  WHERE id = '99000000-0000-4000-8000-000000000491';

  IF v_backend <> 'edge_rooms' OR v_room_count <> 4 THEN
    RAISE EXCEPTION 'expected edge_rooms/4 after prepare, got %/%', v_backend, v_room_count;
  END IF;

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
END;
$$;

ROLLBACK;
