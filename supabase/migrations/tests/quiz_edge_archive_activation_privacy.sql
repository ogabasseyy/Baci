CREATE FUNCTION pg_temp.assert_archive_activation_privacy(
  event_id uuid, version text, merchant_id uuid, actor_id uuid, soft_id uuid,
  original_suppression_id uuid, disqualified_attempt_id uuid, banned_customer_id uuid
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  hard_id uuid := gen_random_uuid();
  foreign_id uuid := gen_random_uuid();
  after_pin_id uuid := gen_random_uuid();
  manifest_suppression_id uuid := gen_random_uuid();
  operator_id uuid := gen_random_uuid();
  flagged_attempt_id uuid := gen_random_uuid();
  revoked_customer_id uuid := gen_random_uuid();
  revoked_user_id uuid := gen_random_uuid();
  routine text := 'public.read_quiz_archive_activation_privacy_v3(uuid,text,text,integer)';
  seen_blocked_attempts uuid[] := '{}';
  seen_blocked_customers uuid[] := '{}';
  seen_deleted uuid[] := '{}';
  seen_suppressed uuid[] := '{}';
  cursor_key text;
  page jsonb;
BEGIN
  IF NOT has_function_privilege('quiz_edge_batch_worker', routine, 'EXECUTE')
    OR has_function_privilege('anon', routine, 'EXECUTE')
    OR has_function_privilege('authenticated', routine, 'EXECUTE')
    OR has_function_privilege('service_role', routine, 'EXECUTE')
    THEN RAISE EXCEPTION 'unexpected activation privacy RPC privileges'; END IF;
  PERFORM set_config('request.path', '/rpc/read_quiz_archive_activation_privacy_v3', true);
  PERFORM set_config('request.method', 'POST', true);
  PERFORM public.enforce_gigl_tracking_worker_request_scope();
  PERFORM set_config('request.method', 'GET', true);
  BEGIN
    PERFORM public.enforce_gigl_tracking_worker_request_scope();
    RAISE EXCEPTION 'activation privacy GET passed the worker request guard';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  BEGIN
    PERFORM public.read_quiz_archive_activation_privacy_v3(event_id, repeat('f', 64), NULL, 1);
    RAISE EXCEPTION 'alternate activation privacy version accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  BEGIN
    PERFORM public.read_quiz_archive_activation_privacy_v3(event_id, version, NULL, 1);
    RAISE EXCEPTION 'non-worker activation privacy access';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.role', 'quiz_edge_batch_worker', true);
  PERFORM set_config('request.jwt.claims', '{"role":"quiz_edge_batch_worker"}', true);
  -- Apply fresh moderation decisions after settlement and before the first page.
  DELETE FROM public.quiz_attempt_signal_flags WHERE attempt_id = disqualified_attempt_id;
  UPDATE public.quiz_attempts SET status = 'disqualified' WHERE id = disqualified_attempt_id;
  UPDATE auth.users SET banned_until = clock_timestamp() + interval '1 day' WHERE id = actor_id;
  INSERT INTO auth.users(id, email) VALUES (revoked_user_id, 'activation-revoked@example.invalid');
  INSERT INTO public.customers(id, merchant_id, email, first_name, last_name, user_id)
    VALUES (revoked_customer_id, merchant_id, 'activation-revoked@example.invalid', 'Revoked', 'Fixture', revoked_user_id);
  INSERT INTO public.quiz_attempts (
    id, event_id, customer_id, status, score, started_at, submitted_at, rules_version, backend_mode
  ) VALUES (
    flagged_attempt_id, event_id, revoked_customer_id, 'scored', 1,
    now() - interval '3 minutes', now() - interval '2 minutes', 'instant-v2', 'edge_rooms'
  );
  INSERT INTO public.quiz_attempt_signal_flags(attempt_id, signal_key, severity)
    VALUES (flagged_attempt_id, 'late-activation-flag', 'block');
  -- Seed a revoked admission without invoking the interactive check-in flow.
  SET LOCAL session_replication_role = replica;
  INSERT INTO public.quiz_event_admissions (
    event_id, merchant_id, customer_id, user_id, room_index, room_id,
    device_hash, rules_version, app_version, platform, check_in_request_id, status
  ) VALUES (
    event_id, merchant_id, revoked_customer_id, revoked_user_id, 0, event_id::text || ':room-0000',
    repeat('a', 64), 'instant-v2', 'fixture', 'web', gen_random_uuid(), 'revoked'
  );
  SET LOCAL session_replication_role = origin;
  INSERT INTO public.quiz_deleted_customer_tombstones(merchant_id, customer_id)
    VALUES (merchant_id, hard_id), (gen_random_uuid(), foreign_id);
  INSERT INTO auth.users(id, email) VALUES (operator_id, 'activation-operator@example.invalid');
  INSERT INTO public.platform_admin_memberships(user_id, role, reason)
    VALUES (operator_id, 'operations', 'Activation privacy fixture');
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  PERFORM private.suppress_quiz_manifest_identity_v3(
    event_id, version, manifest_suppression_id, operator_id, 'activation privacy fixture'
  );
  PERFORM set_config('request.jwt.claim.role', 'quiz_edge_batch_worker', true);
  PERFORM set_config('request.jwt.claims', '{"role":"quiz_edge_batch_worker"}', true);
  page := public.read_quiz_archive_activation_privacy_v3(event_id, version, NULL, 1);
  IF page->>'nextCursor' IS NULL THEN RAISE EXCEPTION 'expected activation privacy pages'; END IF;
  INSERT INTO public.quiz_deleted_customer_tombstones(merchant_id, customer_id)
    VALUES (merchant_id, after_pin_id);
  UPDATE auth.users SET banned_until = NULL WHERE id = actor_id;
  LOOP
    IF page IS DISTINCT FROM public.read_quiz_archive_activation_privacy_v3(event_id, version, cursor_key, 1)
      OR page->'revision' IS DISTINCT FROM '0'::jsonb
      THEN RAISE EXCEPTION 'activation privacy retry changed page or revision'; END IF;
    seen_blocked_attempts := seen_blocked_attempts || ARRAY(SELECT jsonb_array_elements_text(page->'blockedAttemptIds')::uuid);
    seen_blocked_customers := seen_blocked_customers || ARRAY(SELECT jsonb_array_elements_text(page->'blockedCustomerIds')::uuid);
    seen_deleted := seen_deleted || ARRAY(SELECT jsonb_array_elements_text(page->'deletedCustomerIds')::uuid);
    seen_suppressed := seen_suppressed || ARRAY(SELECT jsonb_array_elements_text(page->'suppressedAttemptIds')::uuid);
    cursor_key := page->>'nextCursor';
    EXIT WHEN cursor_key IS NULL;
    page := public.read_quiz_archive_activation_privacy_v3(event_id, version, cursor_key, 1);
  END LOOP;
  IF cardinality(seen_blocked_attempts) <> 2 OR NOT (seen_blocked_attempts @> ARRAY[disqualified_attempt_id, flagged_attempt_id])
    OR cardinality(seen_blocked_customers) <> 2 OR NOT (seen_blocked_customers @> ARRAY[banned_customer_id, revoked_customer_id])
    OR cardinality(seen_deleted) <> 2 OR NOT (seen_deleted @> ARRAY[soft_id, hard_id])
    OR cardinality(seen_suppressed) <> 2 OR NOT (seen_suppressed @> ARRAY[original_suppression_id, manifest_suppression_id])
    THEN RAISE EXCEPTION 'activation snapshot omitted late privacy changes or leaked another merchant'; END IF;
  PERFORM pg_temp.assert_archive_activation_privacy_seal(event_id, version, merchant_id, after_pin_id);
END;
$$;
