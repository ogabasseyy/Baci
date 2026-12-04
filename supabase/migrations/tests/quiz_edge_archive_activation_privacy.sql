CREATE FUNCTION pg_temp.assert_archive_activation_privacy(
  event_id uuid, version text, merchant_id uuid, actor_id uuid, soft_id uuid,
  original_suppression_id uuid
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  hard_id uuid := gen_random_uuid();
  foreign_id uuid := gen_random_uuid();
  after_pin_id uuid := gen_random_uuid();
  manifest_suppression_id uuid := gen_random_uuid();
  routine text := 'public.read_quiz_archive_activation_privacy_v3(uuid,text,text,integer)';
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
  INSERT INTO public.quiz_deleted_customer_tombstones(merchant_id, customer_id)
    VALUES (merchant_id, hard_id), (gen_random_uuid(), foreign_id);
  PERFORM private.suppress_quiz_manifest_identity_v3(
    event_id, version, manifest_suppression_id, actor_id, 'activation privacy fixture'
  );
  page := public.read_quiz_archive_activation_privacy_v3(event_id, version, NULL, 1);
  IF page->>'nextCursor' IS NULL THEN RAISE EXCEPTION 'expected activation privacy pages'; END IF;
  INSERT INTO public.quiz_deleted_customer_tombstones(merchant_id, customer_id)
    VALUES (merchant_id, after_pin_id);
  LOOP
    IF page IS DISTINCT FROM public.read_quiz_archive_activation_privacy_v3(event_id, version, cursor_key, 1)
      THEN RAISE EXCEPTION 'activation privacy retry changed page'; END IF;
    seen_deleted := seen_deleted || ARRAY(SELECT jsonb_array_elements_text(page->'deletedCustomerIds')::uuid);
    seen_suppressed := seen_suppressed || ARRAY(SELECT jsonb_array_elements_text(page->'suppressedAttemptIds')::uuid);
    cursor_key := page->>'nextCursor';
    EXIT WHEN cursor_key IS NULL;
    page := public.read_quiz_archive_activation_privacy_v3(event_id, version, cursor_key, 1);
  END LOOP;
  IF cardinality(seen_deleted) <> 2 OR NOT (seen_deleted @> ARRAY[soft_id, hard_id])
    OR cardinality(seen_suppressed) <> 2 OR NOT (seen_suppressed @> ARRAY[original_suppression_id, manifest_suppression_id])
    THEN RAISE EXCEPTION 'activation snapshot omitted late privacy changes or leaked another merchant'; END IF;
END;
$$;
