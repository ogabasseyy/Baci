CREATE FUNCTION pg_temp.assert_archive_activation_privacy_seal(
  fixture_event_id uuid, version text, merchant_id uuid, after_pin_id uuid
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  before_seal_id uuid := gen_random_uuid();
  after_seal_id uuid := gen_random_uuid();
  before_commit_id uuid := gen_random_uuid();
  after_commit_id uuid := gen_random_uuid();
  initial_count integer;
  response jsonb;
  recorded_cutoff timestamptz;
  publication_cutoff timestamptz;
BEGIN
  PERFORM set_config('request.path', '/rpc/seal_quiz_archive_activation_privacy_v3', true);
  PERFORM set_config('request.method', 'POST', true);
  PERFORM public.enforce_gigl_tracking_worker_request_scope();
  BEGIN
    PERFORM public.seal_quiz_archive_activation_privacy_v3(fixture_event_id, repeat('f',64), 0);
    RAISE EXCEPTION 'wrong publication version sealed';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM public.seal_quiz_archive_activation_privacy_v3(fixture_event_id, version, 1);
    RAISE EXCEPTION 'unissued revision was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('request.jwt.claims', '{"role":"authenticated"}', true);
    PERFORM public.seal_quiz_archive_activation_privacy_v3(fixture_event_id, version, 0);
    RAISE EXCEPTION 'non-worker sealed activation privacy';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  SELECT count(*) INTO initial_count FROM private.quiz_archive_activation_privacy_items
  WHERE event_id = fixture_event_id;
  INSERT INTO public.quiz_deleted_customer_tombstones(merchant_id, customer_id)
  SELECT merchant_id, gen_random_uuid() FROM generate_series(1, 500);
  response := public.seal_quiz_archive_activation_privacy_v3(fixture_event_id, version, 0);
  IF response IS DISTINCT FROM '{"sealed":false,"revision":1}'::jsonb
    OR response IS DISTINCT FROM public.seal_quiz_archive_activation_privacy_v3(fixture_event_id, version, 0)
    OR (SELECT count(*) FROM private.quiz_archive_activation_privacy_items WHERE event_id = fixture_event_id) <> initial_count + 500
    OR public.read_quiz_archive_activation_privacy_v3(fixture_event_id, version, NULL, 1)->'revision' IS DISTINCT FROM '1'::jsonb
    THEN RAISE EXCEPTION 'delta batch was not bounded or replayable'; END IF;

  -- A change during rematerialization must also postpone the seal.
  INSERT INTO public.quiz_deleted_customer_tombstones(merchant_id, customer_id) VALUES (merchant_id, before_seal_id);
  response := public.seal_quiz_archive_activation_privacy_v3(fixture_event_id, version, 1);
  IF response IS DISTINCT FROM '{"sealed":false,"revision":2}'::jsonb
    OR (SELECT count(*) FROM private.quiz_archive_activation_privacy_items WHERE event_id = fixture_event_id) <> initial_count + 502
    OR NOT EXISTS(SELECT 1 FROM private.quiz_archive_activation_privacy_items
      WHERE event_id = fixture_event_id AND kind = 'deletedCustomer' AND subject = after_pin_id)
    OR NOT EXISTS(SELECT 1 FROM private.quiz_archive_activation_privacy_items
      WHERE event_id = fixture_event_id AND kind = 'deletedCustomer' AND subject = before_seal_id)
    THEN RAISE EXCEPTION 'late changes did not force another archive revision'; END IF;

  response := public.seal_quiz_archive_activation_privacy_v3(fixture_event_id, version, 2);
  SELECT pin.sealed_at INTO recorded_cutoff FROM private.quiz_archive_activation_privacy pin
  WHERE pin.event_id = fixture_event_id;
  IF response IS DISTINCT FROM '{"sealed":true,"revision":2}'::jsonb OR recorded_cutoff IS NULL
    THEN RAISE EXCEPTION 'caught-up archive revision did not seal'; END IF;
  IF response IS DISTINCT FROM public.seal_quiz_archive_activation_privacy_v3(fixture_event_id, version, 2)
    OR public.seal_quiz_archive_activation_privacy_v3(fixture_event_id, version, 1)
      IS DISTINCT FROM '{"sealed":false,"revision":2}'::jsonb
    OR NOT EXISTS(SELECT 1 FROM private.quiz_archive_activation_privacy pin
      WHERE pin.event_id = fixture_event_id AND pin.sealed_at = recorded_cutoff)
    THEN RAISE EXCEPTION 'unchanged seal retry moved the cutoff'; END IF;

  -- Simulate a positive seal reply lost before the publication marker.
  INSERT INTO public.quiz_deleted_customer_tombstones(merchant_id, customer_id) VALUES (merchant_id, after_seal_id);
  response := public.seal_quiz_archive_activation_privacy_v3(fixture_event_id, version, 2);
  IF response IS DISTINCT FROM '{"sealed":false,"revision":3}'::jsonb
    OR NOT EXISTS(SELECT 1 FROM private.quiz_archive_activation_privacy pin
      WHERE pin.event_id = fixture_event_id AND pin.sealed_at IS NULL)
    OR NOT EXISTS(SELECT 1 FROM private.quiz_archive_activation_privacy_items
      WHERE event_id = fixture_event_id AND subject = after_seal_id)
    THEN RAISE EXCEPTION 'seal retry omitted privacy changes after a lost reply'; END IF;
  response := public.seal_quiz_archive_activation_privacy_v3(fixture_event_id, version, 2);
  IF response IS DISTINCT FROM '{"sealed":false,"revision":3}'::jsonb
    THEN RAISE EXCEPTION 'stale revision was allowed to seal after a late restriction'; END IF;
  response := public.seal_quiz_archive_activation_privacy_v3(fixture_event_id, version, 3);
  IF response IS DISTINCT FROM '{"sealed":true,"revision":3}'::jsonb
    THEN RAISE EXCEPTION 'late restriction revision did not seal after applying it'; END IF;

  -- Start a fresh fixture pin over the larger authority set from the delta test.
  DELETE FROM private.quiz_archive_activation_privacy WHERE event_id = fixture_event_id;
  response := public.read_quiz_archive_activation_privacy_v3(fixture_event_id, version, NULL, 1);
  IF response->>'nextCursor' IS NULL OR response->'revision' IS DISTINCT FROM '0'::jsonb
    OR response IS DISTINCT FROM public.read_quiz_archive_activation_privacy_v3(fixture_event_id, version, NULL, 1)
    OR (SELECT count(*) FROM private.quiz_archive_activation_privacy_items WHERE event_id = fixture_event_id) <> 500
    THEN RAISE EXCEPTION 'initial activation privacy snapshot exceeded the bounded batch'; END IF;

  response := public.seal_quiz_archive_activation_privacy_v3(fixture_event_id, version, 0);
  IF response IS DISTINCT FROM '{"sealed":false,"revision":1}'::jsonb
    OR NOT EXISTS(SELECT 1 FROM private.quiz_archive_activation_privacy_items
      WHERE event_id = fixture_event_id AND subject = after_seal_id)
    THEN RAISE EXCEPTION 'publication did not catch up beyond the initial privacy batch'; END IF;
  response := public.seal_quiz_archive_activation_privacy_v3(fixture_event_id, version, 1);
  IF response IS DISTINCT FROM '{"sealed":true,"revision":1}'::jsonb
    THEN RAISE EXCEPTION 'caught-up initial batch could not seal'; END IF;

  IF to_regprocedure('public.commit_quiz_archive_publication_v3(uuid,text,integer)') IS NULL
    THEN RAISE EXCEPTION 'missing origin archive publication commit'; END IF;
  PERFORM set_config('request.path', '/rpc/commit_quiz_archive_publication_v3', true);
  PERFORM public.enforce_gigl_tracking_worker_request_scope();
  BEGIN
    PERFORM public.commit_quiz_archive_publication_v3(fixture_event_id, repeat('f',64), 1);
    RAISE EXCEPTION 'wrong publication version committed';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('request.jwt.claims', '{"role":"authenticated"}', true);
    PERFORM public.commit_quiz_archive_publication_v3(fixture_event_id, version, 1);
    RAISE EXCEPTION 'non-worker committed archive publication';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  INSERT INTO public.quiz_deleted_customer_tombstones(merchant_id, customer_id) VALUES (merchant_id, before_commit_id);
  response := public.commit_quiz_archive_publication_v3(fixture_event_id, version, 1);
  IF response IS DISTINCT FROM jsonb_build_object('eventId', fixture_event_id, 'publicationVersion', version,
      'revision', 2, 'committed', false)
    OR NOT EXISTS(SELECT 1 FROM private.quiz_archive_activation_privacy_items
      WHERE event_id = fixture_event_id AND subject = before_commit_id)
    THEN RAISE EXCEPTION 'origin publication commit ignored a newer restriction'; END IF;

  response := public.commit_quiz_archive_publication_v3(fixture_event_id, version, 2);
  SELECT pin.publication_committed_at INTO publication_cutoff FROM private.quiz_archive_activation_privacy pin
  WHERE pin.event_id = fixture_event_id;
  IF response IS DISTINCT FROM jsonb_build_object('eventId', fixture_event_id, 'publicationVersion', version,
      'revision', 2, 'committed', true) OR publication_cutoff IS NULL
    THEN RAISE EXCEPTION 'caught-up archive publication did not commit at origin'; END IF;

  INSERT INTO public.quiz_deleted_customer_tombstones(merchant_id, customer_id) VALUES (merchant_id, after_commit_id);
  IF response IS DISTINCT FROM public.commit_quiz_archive_publication_v3(fixture_event_id, version, 2)
    OR public.commit_quiz_archive_publication_v3(fixture_event_id, version, 1)->'committed' IS DISTINCT FROM 'false'::jsonb
    OR public.seal_quiz_archive_activation_privacy_v3(fixture_event_id, version, 2)
      IS DISTINCT FROM '{"sealed":true,"revision":2}'::jsonb
    OR NOT EXISTS(SELECT 1 FROM private.quiz_archive_activation_privacy pin
      WHERE pin.event_id = fixture_event_id AND pin.publication_committed_at = publication_cutoff)
    OR EXISTS(SELECT 1 FROM private.quiz_archive_activation_privacy_items
      WHERE event_id = fixture_event_id AND subject = after_commit_id)
    THEN RAISE EXCEPTION 'committed archive publication changed on retry'; END IF;
END;
$$;
