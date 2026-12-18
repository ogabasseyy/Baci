-- App-facing manifest routing must still obey the origin board guards.
BEGIN;
SET LOCAL session_replication_role = replica;

DO $test$
DECLARE
  event_id uuid := gen_random_uuid();
  merchant_id uuid := gen_random_uuid();
  viewer_id uuid := gen_random_uuid();
  customer_id uuid := gen_random_uuid();
  board jsonb;
BEGIN
  INSERT INTO auth.users (id, email)
  VALUES (viewer_id, 'quiz-guard-viewer@example.invalid');
  INSERT INTO public.customers (id, merchant_id, user_id, email)
  VALUES (customer_id, merchant_id, viewer_id, 'quiz-guard-viewer@example.invalid');
  INSERT INTO public.quiz_events (
    id, merchant_id, slug, title, status, mode, contract_version,
    rules_version, backend_mode, expected_room_count, admission_settlement_version,
    starts_at, ends_at, live_window_seconds, claim_window_seconds, compliance_verified,
    regulatory_basis, regulatory_jurisdiction, regulatory_evidence_ref, results_published_at
  ) VALUES (
    event_id, merchant_id, 'manifest-guard-fixture', 'Manifest Guard Fixture',
    'completed', 'live', 2, 'instant-v2', 'edge_rooms', 1, 'v2_edge_manifest',
    now() - interval '3 minutes', now() - interval '1 minute', 120, 60, true,
    'free_skill_competition', 'Nigeria', 'Synthetic fixture', now()
  );
  INSERT INTO private.quiz_edge_event_manifests
    (event_id, admission_settlement_version, expected_room_ids)
  VALUES (event_id, 'v2_edge_manifest', ARRAY[event_id::text || ':room-0000']);

  PERFORM set_config('request.jwt.claim.sub', viewer_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims',
    jsonb_build_object('sub', viewer_id, 'role', 'authenticated')::text, true);

  board := public.get_quiz_leaderboard_public_v2(event_id);
  IF board->>'status' IS DISTINCT FROM 'published' OR
    board->'manifest_reader' IS DISTINCT FROM jsonb_build_object(
      'customerId', customer_id, 'merchantId', merchant_id
    ) THEN
    RAISE EXCEPTION 'eligible control did not receive manifest routing';
  END IF;

  UPDATE public.quiz_events SET results_published_at = NULL WHERE id = event_id;
  board := public.get_quiz_leaderboard_public_v2(event_id);
  IF board->>'status' IS DISTINCT FROM 'live_hidden' OR board ? 'manifest_reader' THEN
    RAISE EXCEPTION 'unpublished board exposed manifest routing';
  END IF;

  UPDATE public.quiz_events SET status = 'cancelled', results_published_at = now()
  WHERE id = event_id;
  board := public.get_quiz_leaderboard_public_v2(event_id);
  IF board->>'status' IS DISTINCT FROM 'unavailable' OR board ? 'manifest_reader' THEN
    RAISE EXCEPTION 'cancelled board exposed manifest routing';
  END IF;

  UPDATE public.quiz_events
  SET status = 'completed', regulatory_basis = NULL,
    regulatory_jurisdiction = NULL, regulatory_evidence_ref = NULL
  WHERE id = event_id;
  BEGIN
    PERFORM public.get_quiz_leaderboard_public_v2(event_id);
    RAISE EXCEPTION 'regulatory hold exposed manifest routing';
  EXCEPTION WHEN SQLSTATE 'QZ031' THEN NULL;
  END;

  -- V2 test mode cannot be pinned through provisioning. Exercise the retained
  -- tester guard against a synthetic invalid manifest row before the redirect.
  UPDATE public.quiz_events SET mode = 'test' WHERE id = event_id;
  INSERT INTO public.quiz_event_testers (event_id, merchant_id, user_id, revoked_at)
  VALUES (event_id, merchant_id, viewer_id, now());
  BEGIN
    PERFORM public.get_quiz_leaderboard_public_v2(event_id);
    RAISE EXCEPTION 'revoked tester reached manifest routing';
  EXCEPTION WHEN SQLSTATE 'QZ031' THEN NULL;
  END;
END;
$test$;

ROLLBACK;
