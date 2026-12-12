BEGIN;
-- Seed an origin event and its exact exclusion pin without the room pipeline.
SET LOCAL session_replication_role = replica;
SET LOCAL request.jwt.claim.role = 'service_role';
SET LOCAL request.jwt.claims = '{"role":"service_role"}';

DO $fixture$
DECLARE
  fixture_event uuid := gen_random_uuid();
  fixture_merchant uuid := gen_random_uuid();
  operator_id uuid := gen_random_uuid();
  publication text := repeat('a', 64);
  attempt uuid := gen_random_uuid();
  active_attempt uuid := gen_random_uuid();
  future_attempt uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users(id, email) VALUES (operator_id, 'scheduled-moderation@example.invalid');
  INSERT INTO public.platform_admin_memberships(user_id, role, reason)
    VALUES (operator_id, 'operations', 'Scheduled moderation fixture');
  INSERT INTO public.merchants(id, user_id, email, business_name, slug, payout_currency)
    VALUES (fixture_merchant, operator_id, 'scheduled-moderation@example.invalid',
      'Scheduled Moderation Fixture', 'quiz-scheduled-moderation-fixture', 'NGN');
  INSERT INTO public.quiz_events(
    id, merchant_id, slug, title, status, starts_at, ends_at, live_window_seconds, compliance_verified,
    mode, contract_version, rules_version, backend_mode, expected_room_count, admission_settlement_version,
    claim_window_seconds, regulatory_basis, regulatory_jurisdiction, regulatory_evidence_ref, edge_persisted_close_at
  ) VALUES (fixture_event, fixture_merchant, 'quiz-scheduled-moderation-fixture', 'Scheduled Moderation Fixture',
    'scheduled', clock_timestamp() - interval '2 minutes', clock_timestamp() - interval '1 minute', 60, true,
    'live', 2, 'instant-v2', 'edge_rooms', 1, 'v2_edge_manifest', 60, 'free_skill_competition', 'Nigeria',
    'synthetic fixture', to_timestamp(1700000001));
  INSERT INTO private.quiz_edge_event_manifests
    VALUES (fixture_event, 'v2_edge_manifest', ARRAY[fixture_event::text || ':room-0000']);
  INSERT INTO private.quiz_edge_exclusion_snapshots(event_id, publication_version)
    VALUES (fixture_event, publication);
  INSERT INTO private.quiz_edge_award_receipts(event_id, publication_version, outcome)
    VALUES (fixture_event, publication, '{"awardAttemptIds":[]}');

  PERFORM private.block_quiz_manifest_attempt_v3(
    fixture_event, publication, attempt, operator_id, 'Ended scheduled event'
  );
  IF NOT EXISTS (SELECT 1 FROM private.quiz_manifest_attempt_moderation
    WHERE event_id = fixture_event AND attempt_id = attempt AND publication_version = publication)
    THEN RAISE EXCEPTION 'ended scheduled archive moderation did not persist'; END IF;

  UPDATE public.quiz_events SET status = 'active' WHERE id = fixture_event;
  PERFORM private.block_quiz_manifest_attempt_v3(
    fixture_event, publication, active_attempt, operator_id, 'Ended active event with staged result'
  );
  IF NOT EXISTS (SELECT 1 FROM private.quiz_manifest_attempt_moderation
    WHERE event_id = fixture_event AND attempt_id = active_attempt AND publication_version = publication)
    THEN RAISE EXCEPTION 'ended active archive moderation did not persist'; END IF;

  UPDATE public.quiz_events
    SET status = 'scheduled', starts_at = clock_timestamp(), ends_at = clock_timestamp() + interval '1 minute'
    WHERE id = fixture_event;
  BEGIN
    PERFORM private.block_quiz_manifest_attempt_v3(
      fixture_event, publication, future_attempt, operator_id, 'Event has not ended'
    );
    RAISE EXCEPTION 'future scheduled event accepted archive moderation';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
END;
$fixture$;

ROLLBACK;
