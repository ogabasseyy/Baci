BEGIN;
SET LOCAL session_replication_role = replica;

DO $test$
<<fixture>>
DECLARE
  actor uuid := pg_catalog.gen_random_uuid();
  merchant uuid := pg_catalog.gen_random_uuid();
  customer uuid := pg_catalog.gen_random_uuid();
  origin_event uuid := pg_catalog.gen_random_uuid();
  edge_event uuid := pg_catalog.gen_random_uuid();
  fixture_event uuid;
  slot_id uuid;
  n integer;
  payload jsonb;
BEGIN
  INSERT INTO auth.users (id, email) VALUES (actor, 'quiz-edge-cutover@example.invalid');
  INSERT INTO public.merchants (id, user_id, email, business_name, slug, payout_currency)
  VALUES (merchant, actor, 'quiz-edge-cutover@example.invalid',
    'Quiz Cutover Fixture', 'quiz-edge-cutover-fixture', 'NGN');
  INSERT INTO public.customers (id, user_id, merchant_id, email)
  VALUES (customer, actor, merchant, 'quiz-edge-cutover@example.invalid');
  INSERT INTO private.quiz_edge_archive_signing_keys VALUES (true, pg_catalog.repeat('x', 32))
  ON CONFLICT (id) DO UPDATE SET secret = excluded.secret;

  FOREACH fixture_event IN ARRAY ARRAY[origin_event, edge_event] LOOP
    INSERT INTO public.quiz_events (
      id, merchant_id, slug, title, status, mode, contract_version, rules_version,
      starts_at, ends_at, question_count, time_per_question_seconds, maximum_play_seconds, live_window_seconds,
      compliance_verified, regulatory_basis, regulatory_jurisdiction, regulatory_evidence_ref
    ) VALUES (
      fixture_event, merchant, 'archive-cutover-' || fixture_event::text, 'Cutover Fixture',
      'draft', 'live', 2, 'live-v1', now() + interval '1 hour', now() + interval '65 minutes',
      1, 10, 10, 300, true, 'free_skill_competition', 'Nigeria', 'Synthetic fixture'
    );
    INSERT INTO public.quiz_question_slots (id, event_id, slot_index, active)
    VALUES (pg_catalog.gen_random_uuid(), fixture_event, 1, true) RETURNING id INTO slot_id;
    FOR n IN 1..3 LOOP
      INSERT INTO public.quiz_question_variants (id, slot_id, variant_key, prompt, options, answer_key_hash, active)
      VALUES (pg_catalog.gen_random_uuid(), slot_id, 'variant-' || n, 'Question ' || n,
        '[{"id":"a","text":"A"},{"id":"b","text":"B"}]', public.quiz_answer_key_hash('a'), true);
    END LOOP;
  END LOOP;

  INSERT INTO private.quiz_edge_manifest_launch_approvals (event_id, decision_ref, edge_admission_entrant_cap)
  VALUES (origin_event, 'Synthetic default archive', NULL), (edge_event, 'Synthetic capped rehearsal', 20);
  SET LOCAL session_replication_role = origin;
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', actor::text, true);
  PERFORM pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM pg_catalog.set_config('request.jwt.claims',
    pg_catalog.jsonb_build_object('sub', actor, 'role', 'authenticated')::text, true);

  SET LOCAL ROLE authenticated;
  payload := public.prepare_quiz_edge_rooms_v3(origin_event, merchant,
    p_admission_settlement_version => 'v2_edge_manifest');
  IF payload #>> '{config,edgeAdmissionEnabled}' IS NOT NULL
    OR public.get_quiz_edge_pass_subject_v1(origin_event) IS NOT NULL
  THEN RAISE EXCEPTION 'archive-only event stopped using legacy admission'; END IF;
  RESET ROLE;
  UPDATE public.quiz_events SET settings = '{"max_entrants":75,"untouched":true}'
  WHERE id = edge_event;
  SET LOCAL ROLE authenticated;
  payload := public.prepare_quiz_edge_rooms_v3(edge_event, merchant,
    p_admission_settlement_version => 'v2_edge_manifest');
  IF payload #>> '{config,edgeAdmissionEnabled}' IS DISTINCT FROM 'true'
    OR payload #>> '{config,maxEntrants}' IS DISTINCT FROM '20'
  THEN RAISE EXCEPTION 'edge admission did not pin the approved entrant cap'; END IF;
  PERFORM public.reset_quiz_edge_rooms_draft_v2(edge_event, merchant);
  RESET ROLE;
  IF NOT EXISTS (
    SELECT 1 FROM public.quiz_events AS event WHERE event.id = edge_event
      AND event.backend_mode = 'postgres' AND NOT event.edge_admission_enabled
      AND event.settings = '{"max_entrants":75,"untouched":true}'::jsonb
  ) THEN RAISE EXCEPTION 'edge draft rollback changed the configured Postgres entrant cap'; END IF;

  UPDATE public.quiz_events SET settings = '{"untouched":true}' WHERE id = edge_event;
  SET LOCAL ROLE authenticated;
  PERFORM public.prepare_quiz_edge_rooms_v3(edge_event, merchant,
    p_admission_settlement_version => 'v2_edge_manifest');
  PERFORM public.reset_quiz_edge_rooms_draft_v2(edge_event, merchant);
  RESET ROLE;
  IF NOT EXISTS (
    SELECT 1 FROM public.quiz_events AS event WHERE event.id = edge_event
      AND event.backend_mode = 'postgres' AND NOT event.edge_admission_enabled
      AND event.settings = '{"untouched":true}'::jsonb
  ) THEN RAISE EXCEPTION 'edge draft rollback injected a Postgres entrant cap'; END IF;

  SET LOCAL ROLE authenticated;
  PERFORM public.prepare_quiz_edge_rooms_v3(edge_event, merchant,
    p_admission_settlement_version => 'v2_edge_manifest');
  RESET ROLE;

  INSERT INTO public.quiz_event_admissions (
    event_id, merchant_id, customer_id, user_id, room_index, room_id,
    device_hash, rules_version, app_version, platform, check_in_request_id
  ) VALUES (
    origin_event, merchant, customer, actor, 0, origin_event::text || ':room-0000',
    pg_catalog.repeat('a',64), 'live-v1', 'fixture', 'ios', pg_catalog.gen_random_uuid()
  );

  BEGIN
    INSERT INTO public.quiz_event_admissions (
      event_id, merchant_id, customer_id, user_id, room_index, room_id,
      device_hash, rules_version, app_version, platform, check_in_request_id
    ) VALUES (
      edge_event, merchant, customer, actor, 0, edge_event::text || ':room-0000',
      pg_catalog.repeat('a',64), 'live-v1', 'fixture', 'ios', pg_catalog.gen_random_uuid()
    );
    RAISE EXCEPTION 'edge event accepted a parallel Postgres admission';
  EXCEPTION WHEN SQLSTATE 'QZ062' THEN NULL;
  END;
  UPDATE public.quiz_events SET status = 'scheduled' WHERE id = edge_event;
  UPDATE private.quiz_edge_manifest_launch_approvals
  SET edge_admission_entrant_cap = NULL WHERE event_id = edge_event;
  UPDATE public.quiz_events SET edge_admission_enabled = false WHERE id = edge_event;
  IF NOT EXISTS (SELECT 1 FROM public.quiz_events e WHERE e.id = edge_event
    AND e.edge_admission_enabled AND e.edge_admission_entrant_cap = 20
    AND NOT (e.settings ? 'max_entrants'))
  THEN RAISE EXCEPTION 'a launched event switched its admission ledger during drain'; END IF;
END;
$test$;

ROLLBACK;
