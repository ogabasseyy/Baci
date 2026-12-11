BEGIN;
DO $test$
DECLARE
  v_store uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_test uuid := gen_random_uuid();
  v_live uuid := gen_random_uuid();
  v_old uuid := gen_random_uuid();
  v_closed uuid := gen_random_uuid();
  v_player uuid := gen_random_uuid();
  v_revoked uuid := gen_random_uuid();
  v_minor uuid := gen_random_uuid();
  v_outsider uuid := gen_random_uuid();
  v_now timestamptz := statement_timestamp();
  v_claim uuid;
  v_tokens text[];
BEGIN
  IF has_function_privilege('authenticated', 'public.quiz_go_live_claim_push(integer)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.quiz_go_live_finish_push(uuid,text,text)', 'EXECUTE')
    OR has_table_privilege('service_role', 'private.quiz_go_live_push_dispatches', 'SELECT')
    OR NOT has_function_privilege('service_role', 'public.quiz_go_live_claim_push(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Wrong quiz push worker privileges';
  END IF;

  SET LOCAL session_replication_role = replica;
  INSERT INTO auth.users (id, email) VALUES
    (v_player, 'quiz-push-player@example.invalid'),
    (v_revoked, 'quiz-push-revoked@example.invalid'),
    (v_outsider, 'quiz-push-outsider@example.invalid'),
    (v_minor, 'quiz-push-minor@example.invalid');
  INSERT INTO public.merchants (id, email, business_name, slug) VALUES
    (v_store, 'quiz-push-store@example.invalid', 'Quiz Push', 'quiz-push'),
    (v_other, 'quiz-push-other@example.invalid', 'Other Quiz Push', 'quiz-push-other');
  INSERT INTO public.customers (merchant_id, user_id, email, date_of_birth) VALUES
    (v_store, v_player, 'quiz-push-player@example.invalid', NULL),
    (v_store, v_revoked, 'quiz-push-revoked@example.invalid', current_date - interval '14 years'),
    (v_store, v_minor, 'quiz-push-minor@example.invalid', current_date - interval '14 years'),
    (v_other, v_outsider, 'quiz-push-outsider@example.invalid', NULL);
  INSERT INTO public.push_tokens (merchant_id, user_id, token, platform, app_type, is_active) VALUES
    (v_store, v_player, 'fixture-player', 'ios', 'storefront', true),
    (v_store, v_player, 'fixture-opt-out', 'ios', 'storefront', false),
    (v_store, v_player, 'fixture-admin', 'ios', 'admin', true),
    (v_store, v_revoked, 'fixture-revoked', 'ios', 'storefront', true),
    (v_store, v_minor, 'fixture-minor', 'ios', 'storefront', true),
    (v_other, v_player, 'fixture-wrong-merchant', 'ios', 'storefront', true),
    (v_store, v_outsider, 'fixture-not-customer', 'ios', 'storefront', true);
  SET LOCAL session_replication_role = origin;

  INSERT INTO public.quiz_events (
    id, merchant_id, slug, title, mode, status, contract_version, starts_at, ends_at,
    question_count, time_per_question_seconds, maximum_play_seconds,
    live_window_seconds, max_attempts, time_zone, rules_version,
    compliance_verified, regulatory_basis, regulatory_jurisdiction, regulatory_evidence_ref
  )
  SELECT id, v_store, slug, slug, mode, status, 2, starts_at, ends_at, 1, 10, 10,
    floor(extract(epoch FROM ends_at - starts_at))::integer, 1, 'Africa/Lagos', 'test-v1', true, 'free_skill_competition', 'Nigeria', 'test-ref'
  FROM (VALUES
    (v_test, 'push-private', 'test', 'scheduled', v_now, v_now + interval '5 minutes'),
    (v_live, 'push-public', 'live', 'scheduled', v_now, v_now + interval '5 minutes'),
    (v_old, 'push-old', 'live', 'active', v_now - interval '20 minutes', v_now + interval '5 minutes'),
    (v_closed, 'push-closed', 'live', 'active', v_now - interval '5 minutes', v_now + interval '5 seconds')
  ) f(id, slug, mode, status, starts_at, ends_at);
  IF EXISTS (SELECT 1 FROM private.quiz_go_live_push_events WHERE event_id IN (v_test, v_live, v_old, v_closed)) THEN
    RAISE EXCEPTION 'Queued before active, after the cutoff, or for a historical launch';
  END IF;

  INSERT INTO public.quiz_event_testers (event_id, merchant_id, user_id) VALUES
    (v_test, v_store, v_player), (v_test, v_store, v_revoked), (v_test, v_store, v_outsider);
  UPDATE public.quiz_events SET status = 'active' WHERE id = v_test;
  UPDATE public.quiz_event_testers SET revoked_at = clock_timestamp()
    WHERE event_id = v_test AND user_id = v_revoked;
  SELECT array_agg(push_token ORDER BY push_token), min(claim_token::text)::uuid
  INTO v_tokens, v_claim FROM public.quiz_go_live_claim_push() WHERE event_id = v_test;
  IF v_tokens IS DISTINCT FROM ARRAY['fixture-player'] OR v_claim IS NULL THEN
    RAISE EXCEPTION 'Private recipients incorrect: %', v_tokens;
  END IF;
  IF public.quiz_go_live_finish_push(gen_random_uuid(), NULL, 'unknown') THEN
    RAISE EXCEPTION 'Unclaimed quiz push can be finished';
  END IF;
  IF NOT public.quiz_go_live_finish_push(v_claim, 'fixture-quiz-ticket', 'accepted') THEN
    RAISE EXCEPTION 'Quiz push completion failed';
  END IF;
  IF public.quiz_go_live_finish_push(v_claim, 'fixture-quiz-ticket-repeat', 'accepted') OR NOT EXISTS (
      SELECT 1 FROM public.push_notification_tickets WHERE ticket_id = 'fixture-quiz-ticket'
        AND merchant_id = v_store AND user_id = v_player AND app_type = 'storefront'
    ) THEN
    RAISE EXCEPTION 'Quiz push completion is not claim-bound';
  END IF;
  UPDATE public.quiz_events SET status = 'active' WHERE id IN (v_test, v_live);
  SELECT array_agg(push_token ORDER BY push_token)
  INTO v_tokens FROM public.quiz_go_live_claim_push() WHERE event_id = v_live;
  IF v_tokens IS DISTINCT FROM ARRAY['fixture-player'] THEN
    RAISE EXCEPTION 'Public recipients incorrect: %', v_tokens;
  END IF;
  IF EXISTS (SELECT 1 FROM public.quiz_go_live_claim_push() WHERE event_id IN (v_test, v_live)) THEN
    RAISE EXCEPTION 'A quiz push can be claimed twice';
  END IF;
  UPDATE private.quiz_go_live_push_events SET expires_at = v_now - interval '2 days'
  WHERE event_id = v_test;
  PERFORM public.quiz_go_live_claim_push();
  IF EXISTS (SELECT 1 FROM private.quiz_go_live_push_events WHERE event_id = v_test)
    OR EXISTS (SELECT 1 FROM private.quiz_go_live_push_dispatches WHERE event_id = v_test)
    OR NOT EXISTS (SELECT 1 FROM public.push_notification_tickets WHERE ticket_id = 'fixture-quiz-ticket') THEN
    RAISE EXCEPTION 'Expired reservations must be purged while retaining Expo receipts';
  END IF;
END;
$test$;
ROLLBACK;
