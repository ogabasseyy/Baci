BEGIN;
SET LOCAL session_replication_role = replica;

INSERT INTO auth.users (id, email) VALUES
  ('ae010000-0000-4000-8000-000000000001', 'quiz-reset@example.invalid');
INSERT INTO public.merchants (id, user_id, email, business_name, slug, payout_currency)
VALUES ('ae010000-0000-4000-8000-000000000002',
  'ae010000-0000-4000-8000-000000000001', 'quiz-reset@example.invalid',
  'Quiz Reset Fixture', 'quiz-reset-fixture', 'NGN');

DO $test$
DECLARE
  actor uuid := 'ae010000-0000-4000-8000-000000000001';
  merchant uuid := 'ae010000-0000-4000-8000-000000000002';
  draft_event uuid := gen_random_uuid();
  launched_event uuid := gen_random_uuid();
BEGIN
  INSERT INTO public.quiz_events (
    id, merchant_id, slug, title, status, mode, contract_version, rules_version,
    backend_mode, expected_room_count, admission_settlement_version,
    starts_at, ends_at, live_window_seconds, compliance_verified,
    regulatory_basis, regulatory_jurisdiction, regulatory_evidence_ref
  ) VALUES
    (draft_event, merchant, 'reset-draft-fixture', 'Reset draft fixture',
      'draft', 'live', 2, 'instant-v2', 'edge_rooms', 1, 'v2_edge_manifest',
      now(), now() + interval '2 minutes', 120, true, 'free_skill_competition',
      'Nigeria', 'Synthetic fixture'),
    (launched_event, merchant, 'reset-launched-fixture', 'Reset launched fixture',
      'scheduled', 'live', 2, 'instant-v2', 'edge_rooms', 1, 'v2_edge_manifest',
      now(), now() + interval '2 minutes', 120, true, 'free_skill_competition',
      'Nigeria', 'Synthetic fixture');
  INSERT INTO private.quiz_edge_event_manifests
    (event_id, admission_settlement_version, expected_room_ids)
  VALUES
    (draft_event, 'v2_edge_manifest', ARRAY[draft_event::text || ':room-0000']),
    (launched_event, 'v2_edge_manifest', ARRAY[launched_event::text || ':room-0000']);

  PERFORM set_config('session_replication_role', 'origin', true);
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub', actor, 'role', 'authenticated')::text, true);
  PERFORM public.reset_quiz_edge_rooms_draft_v2(draft_event, merchant);
  PERFORM public.reset_quiz_edge_rooms_draft_v2(launched_event, merchant);

  IF EXISTS (SELECT 1 FROM private.quiz_edge_event_manifests WHERE event_id = draft_event)
    OR NOT EXISTS (
      SELECT 1 FROM public.quiz_events WHERE id = draft_event
        AND backend_mode = 'postgres' AND expected_room_count IS NULL
        AND admission_settlement_version = 'v1_pg_admissions'
    ) THEN
    RAISE EXCEPTION 'draft reset did not clear the edge manifest pin';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM private.quiz_edge_event_manifests WHERE event_id = launched_event
      AND admission_settlement_version = 'v2_edge_manifest'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.quiz_events WHERE id = launched_event
      AND backend_mode = 'edge_rooms' AND expected_room_count = 1
      AND admission_settlement_version = 'v2_edge_manifest'
  ) THEN
    RAISE EXCEPTION 'draft reset modified a launched event';
  END IF;

  -- The normal manifest trigger must permit a later Postgres launch.
  UPDATE public.quiz_events SET status = 'scheduled' WHERE id = draft_event;
END;
$test$;

ROLLBACK;
