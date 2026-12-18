-- Exercise manifest-only moderation without creating an origin attempt row.
BEGIN;
SET LOCAL session_replication_role = replica;

DO $fixture$
<<test_case>>
DECLARE
  event_id uuid := gen_random_uuid();
  other_event uuid := gen_random_uuid();
  merchant_id uuid := gen_random_uuid();
  customer_id uuid := gen_random_uuid();
  operator_id uuid := gen_random_uuid();
  visitor_id uuid := gen_random_uuid();
  winner_id uuid := gen_random_uuid();
  attempt_id uuid := gen_random_uuid();
  late_attempt uuid := gen_random_uuid();
  before_commit_attempt uuid := gen_random_uuid();
  rejected_attempt uuid := gen_random_uuid();
  room text := event_id::text || ':room-0000';
  digest text := repeat('a', 64);
  publication_version text;
  block_rpc text := 'private.block_quiz_manifest_attempt_v3(uuid,text,uuid,uuid,text)';
  blocked text := 'Verified moderation fixture';
  before_retry private.quiz_manifest_attempt_moderation;
  page jsonb;
BEGIN
  IF NOT has_function_privilege('service_role', block_rpc, 'EXECUTE')
    OR has_function_privilege('anon', block_rpc, 'EXECUTE')
    OR has_function_privilege('authenticated', block_rpc, 'EXECUTE')
    OR has_function_privilege('quiz_edge_batch_worker', block_rpc, 'EXECUTE')
    OR has_table_privilege('service_role', 'private.quiz_manifest_attempt_moderation', 'INSERT')
    THEN RAISE EXCEPTION 'unexpected manifest moderation privileges'; END IF;

  INSERT INTO auth.users(id, email) VALUES
    (operator_id, 'moderation-operator@example.invalid'),
    (visitor_id, 'moderation-player@example.invalid');
  INSERT INTO public.platform_admin_memberships(user_id, role, reason)
    VALUES (operator_id, 'operations', 'Manifest moderation fixture');
  INSERT INTO public.merchants(id, user_id, email, business_name, slug, payout_currency)
    VALUES (merchant_id, operator_id, 'moderation-operator@example.invalid',
      'Quiz Moderation Fixture', 'quiz-moderation-fixture', 'NGN');
  INSERT INTO public.customers(id, merchant_id, email, first_name, last_name, user_id)
    VALUES (customer_id, merchant_id, 'moderation-player@example.invalid', 'Quiz', 'Fixture', visitor_id);
  INSERT INTO public.quiz_events(
    id, merchant_id, slug, title, status, starts_at, ends_at, live_window_seconds, compliance_verified,
    mode, contract_version, rules_version, backend_mode, expected_room_count, admission_settlement_version,
    claim_window_seconds, regulatory_basis, regulatory_jurisdiction, regulatory_evidence_ref, edge_persisted_close_at
  ) VALUES (event_id, merchant_id, 'quiz-moderation-fixture', 'Quiz Moderation Fixture', 'active',
    now() - interval '2 minutes', now() - interval '1 minute', 60, true, 'live', 2, 'instant-v2',
    'edge_rooms', 1, 'v2_edge_manifest', 60, 'free_skill_competition', 'Nigeria', 'synthetic fixture',
    to_timestamp(1700000001));
  INSERT INTO private.quiz_edge_event_manifests VALUES (event_id, 'v2_edge_manifest', ARRAY[room]);
  INSERT INTO private.quiz_edge_room_seals(
    event_id, room_id, persisted_close_at, event_status, attempt_count, answer_count, batch_count, room_checksum_sha256
  ) VALUES (event_id, room, to_timestamp(1700000001), 'completed', 2, 0, 0, digest);
  INSERT INTO private.quiz_edge_archive_receipts VALUES
    (event_id, room, 'synthetic archive', digest, digest, 2, 'synthetic signature');
  publication_version := encode(extensions.digest(
    '{"eventId":"' || event_id || '","persistedCloseAtMs":1700000001000,"sealMode":"persisted_close","roomChecksums":['
    || '{"roomId":"' || room || '","roomChecksumSha256":"' || digest || '"}]}', 'sha256'), 'hex');

  PERFORM set_config('request.jwt.claim.role', 'quiz_edge_batch_worker', true);
  PERFORM set_config('request.jwt.claims', '{"role":"quiz_edge_batch_worker"}', true);
  PERFORM public.read_quiz_edge_exclusions_v3(event_id, publication_version, NULL, 500);
  BEGIN
    PERFORM private.block_quiz_manifest_attempt_v3(event_id, publication_version, attempt_id, operator_id, blocked);
    RAISE EXCEPTION 'batch worker moderated an attempt';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  BEGIN
    PERFORM private.block_quiz_manifest_attempt_v3(event_id, publication_version, attempt_id, visitor_id, blocked);
    RAISE EXCEPTION 'non-operator moderated an attempt';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM private.block_quiz_manifest_attempt_v3(other_event, publication_version, attempt_id, operator_id, blocked);
    RAISE EXCEPTION 'moderation accepted an unrelated event';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM private.block_quiz_manifest_attempt_v3(event_id, repeat('f', 64), attempt_id, operator_id, blocked);
    RAISE EXCEPTION 'moderation accepted an alternate version';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM private.block_quiz_manifest_attempt_v3(event_id, publication_version, attempt_id, operator_id, blocked);
  SELECT * INTO STRICT before_retry FROM private.quiz_manifest_attempt_moderation moderation
    WHERE moderation.event_id = test_case.event_id AND moderation.attempt_id = test_case.attempt_id;
  IF EXISTS (SELECT 1 FROM public.quiz_attempts a WHERE a.id = attempt_id)
    OR NOT EXISTS (SELECT 1 FROM private.quiz_edge_exclusion_subjects_v3(event_id, merchant_id)
      WHERE kind = 'blockedAttempt' AND subject = attempt_id)
    THEN RAISE EXCEPTION 'sparse moderation required a canonical attempt or failed to reach initial source'; END IF;

  PERFORM set_config('request.jwt.claim.role', 'quiz_edge_batch_worker', true);
  PERFORM set_config('request.jwt.claims', '{"role":"quiz_edge_batch_worker"}', true);
  IF private.quiz_edge_prize_exclusions_v3(event_id,
    jsonb_build_array(jsonb_build_object('attemptId', attempt_id, 'customerId', customer_id)))
    -> 'excludedAttemptIds' IS DISTINCT FROM jsonb_build_array(attempt_id)
    THEN RAISE EXCEPTION 'manifest-only moderation did not exclude a valid candidate'; END IF;

  UPDATE public.quiz_events SET status = 'completed', results_published_at = clock_timestamp()
    WHERE id = event_id;
  INSERT INTO private.quiz_edge_award_receipts(event_id, publication_version, outcome, activated_at)
    VALUES (event_id, publication_version,
      jsonb_build_object('awardAttemptIds', jsonb_build_array(winner_id)), clock_timestamp());
  page := public.read_quiz_archive_activation_privacy_v3(event_id, publication_version, NULL, 500);
  IF NOT (page -> 'blockedAttemptIds' ? attempt_id::text)
    THEN RAISE EXCEPTION 'moderation missing from activation privacy page'; END IF;

  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  PERFORM private.block_quiz_manifest_attempt_v3(event_id, publication_version, late_attempt, operator_id, blocked);
  BEGIN
    PERFORM private.block_quiz_manifest_attempt_v3(event_id, publication_version, winner_id, operator_id, blocked);
    RAISE EXCEPTION 'archive moderation accepted an already-activated award recipient';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;

  PERFORM set_config('request.jwt.claim.role', 'quiz_edge_batch_worker', true);
  PERFORM set_config('request.jwt.claims', '{"role":"quiz_edge_batch_worker"}', true);
  IF public.seal_quiz_archive_activation_privacy_v3(event_id, publication_version, 0)
    IS DISTINCT FROM '{"sealed":false,"revision":1}'::jsonb
    THEN RAISE EXCEPTION 'after-page moderation failed to advance publication revision'; END IF;
  page := public.read_quiz_archive_activation_privacy_v3(event_id, publication_version, NULL, 500);
  IF NOT (page -> 'blockedAttemptIds' ? late_attempt::text)
    OR public.seal_quiz_archive_activation_privacy_v3(event_id, publication_version, 1)
      IS DISTINCT FROM '{"sealed":true,"revision":1}'::jsonb
    THEN RAISE EXCEPTION 'archive cutoff failed to seal the applied moderation revision'; END IF;

  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  PERFORM private.block_quiz_manifest_attempt_v3(event_id, publication_version, before_commit_attempt, operator_id, blocked);
  PERFORM set_config('request.jwt.claim.role', 'quiz_edge_batch_worker', true);
  PERFORM set_config('request.jwt.claims', '{"role":"quiz_edge_batch_worker"}', true);
  IF public.commit_quiz_archive_publication_v3(event_id, publication_version, 1)->'committed'
      IS DISTINCT FROM 'false'::jsonb
    THEN RAISE EXCEPTION 'origin committed before applying a new moderation decision'; END IF;
  page := public.read_quiz_archive_activation_privacy_v3(event_id, publication_version, NULL, 500);
  IF page->'revision' IS DISTINCT FROM '2'::jsonb OR NOT (page->'blockedAttemptIds' ? before_commit_attempt::text)
    OR public.commit_quiz_archive_publication_v3(event_id, publication_version, 2)->'committed'
      IS DISTINCT FROM 'true'::jsonb
    THEN RAISE EXCEPTION 'origin did not commit the caught-up moderation revision'; END IF;

  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  PERFORM private.block_quiz_manifest_attempt_v3(event_id, publication_version, attempt_id, operator_id, blocked);
  IF (SELECT moderation FROM private.quiz_manifest_attempt_moderation moderation
    WHERE moderation.event_id = test_case.event_id AND moderation.attempt_id = test_case.attempt_id)
    IS DISTINCT FROM before_retry
    THEN RAISE EXCEPTION 'exact moderation retry rewrote audit metadata'; END IF;
  BEGIN
    PERFORM private.block_quiz_manifest_attempt_v3(event_id, publication_version, attempt_id, operator_id, 'Different reason');
    RAISE EXCEPTION 'conflicting moderation retry was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM private.block_quiz_manifest_attempt_v3(event_id, publication_version, rejected_attempt, operator_id, blocked);
    RAISE EXCEPTION 'new moderation was accepted after archive cutoff';
  EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
END;
$fixture$;

ROLLBACK;
