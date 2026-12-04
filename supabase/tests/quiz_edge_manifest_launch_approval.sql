BEGIN;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users (id, email)
VALUES ('ae020000-0000-4000-8000-000000000001', 'quiz-archive-approval@example.invalid');
INSERT INTO public.merchants (id, user_id, email, business_name, slug, payout_currency)
VALUES ('ae020000-0000-4000-8000-000000000002',
  'ae020000-0000-4000-8000-000000000001', 'quiz-archive-approval@example.invalid',
  'Quiz Archive Approval Fixture', 'quiz-archive-approval-fixture', 'NGN');
INSERT INTO private.quiz_edge_archive_signing_keys VALUES (true, repeat('x', 32))
ON CONFLICT (id) DO UPDATE SET secret = excluded.secret;

DO $test$
DECLARE
  actor uuid := 'ae020000-0000-4000-8000-000000000001';
  merchant uuid := 'ae020000-0000-4000-8000-000000000002';
  approved_event uuid := gen_random_uuid();
  other_event uuid := gen_random_uuid();
  event_id uuid;
  slot_id uuid;
  variant integer;
  prepared jsonb;
BEGIN
  FOREACH event_id IN ARRAY ARRAY[approved_event, other_event] LOOP
    INSERT INTO public.quiz_events (
      id, merchant_id, slug, title, status, mode, contract_version, rules_version,
      starts_at, ends_at, question_count, time_per_question_seconds, maximum_play_seconds, live_window_seconds,
      compliance_verified, regulatory_basis, regulatory_jurisdiction, regulatory_evidence_ref
    ) VALUES (
      event_id, merchant, 'archive-launch-' || event_id::text, 'Archive approval fixture',
      'draft', 'live', 2, 'live-v1', now() + interval '1 hour', now() + interval '65 minutes',
      1, 10, 10, 300, true, 'free_skill_competition', 'Nigeria', 'Synthetic fixture'
    );
    INSERT INTO public.quiz_question_slots (id, event_id, slot_index, active)
    VALUES (gen_random_uuid(), event_id, 1, true) RETURNING id INTO slot_id;
    FOR variant IN 1..3 LOOP
      INSERT INTO public.quiz_question_variants (id, slot_id, variant_key, prompt, options, answer_key_hash, active)
      VALUES (gen_random_uuid(), slot_id, 'variant-' || variant, 'Question ' || variant,
        '[{"id":"a","text":"A"},{"id":"b","text":"B"}]', public.quiz_answer_key_hash('a'), true);
    END LOOP;
  END LOOP;

  SET LOCAL session_replication_role = origin;
  PERFORM set_config('request.jwt.claim.sub', actor::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub', actor, 'role', 'authenticated')::text, true);

  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.prepare_quiz_edge_rooms_v3(other_event, merchant,
      p_admission_settlement_version => 'v2_edge_manifest');
    RAISE EXCEPTION 'unapproved authenticated event acquired the manifest pin';
  EXCEPTION WHEN SQLSTATE 'QZ074' THEN NULL;
  END;
  RESET ROLE;

  IF EXISTS (SELECT 1 FROM private.quiz_edge_event_manifests m WHERE m.event_id = other_event)
    OR EXISTS (SELECT 1 FROM public.quiz_events e WHERE e.id = other_event AND e.backend_mode <> 'postgres')
  THEN RAISE EXCEPTION 'unapproved preparation did not roll back'; END IF;

  INSERT INTO private.quiz_edge_manifest_launch_approvals (event_id, decision_ref)
  VALUES (approved_event, 'Synthetic Quiz Archive Security Decision');
  IF has_table_privilege('anon', 'private.quiz_edge_manifest_launch_approvals', 'INSERT')
    OR has_table_privilege('authenticated', 'private.quiz_edge_manifest_launch_approvals', 'INSERT')
    OR has_table_privilege('service_role', 'private.quiz_edge_manifest_launch_approvals', 'INSERT')
  THEN RAISE EXCEPTION 'a runtime role can write archive launch approvals'; END IF;

  SET LOCAL ROLE authenticated;
  prepared := public.prepare_quiz_edge_rooms_v3(approved_event, merchant,
    p_admission_settlement_version => 'v2_edge_manifest');
  IF prepared #>> '{config,admissionSettlementVersion}' IS DISTINCT FROM 'v2_edge_manifest'
  THEN RAISE EXCEPTION 'explicitly approved event could not acquire its manifest pin'; END IF;
  BEGIN
    PERFORM public.prepare_quiz_edge_rooms_v3(other_event, merchant,
      p_admission_settlement_version => 'v2_edge_manifest');
    RAISE EXCEPTION 'one event approval enabled a different event';
  EXCEPTION WHEN SQLSTATE 'QZ074' THEN NULL;
  END;
  prepared := public.prepare_quiz_edge_rooms_v3(other_event, merchant);
  IF prepared #>> '{config,admissionSettlementVersion}' IS NOT NULL
  THEN RAISE EXCEPTION 'default preparation changed the v1 Worker config'; END IF;
  RESET ROLE;

  IF NOT EXISTS (SELECT 1 FROM private.quiz_edge_event_manifests m WHERE m.event_id = other_event
    AND m.admission_settlement_version = 'v1_pg_admissions')
  THEN RAISE EXCEPTION 'default preparation did not pin v1'; END IF;

  DELETE FROM private.quiz_edge_manifest_launch_approvals a WHERE a.event_id = approved_event;
  BEGIN
    UPDATE public.quiz_events SET status = 'scheduled' WHERE id = approved_event;
    RAISE EXCEPTION 'a prepared draft launched after its approval was removed';
  EXCEPTION WHEN SQLSTATE 'QZ074' THEN NULL;
  END;

  INSERT INTO private.quiz_edge_manifest_launch_approvals (event_id, decision_ref)
  VALUES (approved_event, 'Synthetic Quiz Archive Security Decision Restored');
  UPDATE public.quiz_events SET status = 'scheduled' WHERE id = approved_event;
  IF NOT EXISTS (SELECT 1 FROM public.quiz_events e WHERE e.id = approved_event
    AND e.status = 'scheduled' AND e.admission_settlement_version = 'v2_edge_manifest')
  THEN RAISE EXCEPTION 'approved launch did not preserve the manifest pin'; END IF;
END;
$test$;
ROLLBACK;
