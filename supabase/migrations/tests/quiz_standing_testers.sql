BEGIN;

DO $$
DECLARE
  v_merchant uuid := gen_random_uuid();
  v_other_merchant uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
  v_customer uuid := gen_random_uuid();
  v_other_user uuid := gen_random_uuid();
  v_directly_revoked_user uuid := gen_random_uuid();
  v_overridden_user uuid := gen_random_uuid();
  v_event record;
  v_mode_changed_event uuid;
  v_held_event uuid;
  v_submitted_attempt uuid;
  v_held_attempt uuid;
  v_revoked_tester_keys jsonb;
  v_token text := repeat('fixture-token-', 4);
  v_start timestamptz := date_trunc('second', clock_timestamp());
BEGIN
  IF EXISTS (
    SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) AS app_role
    WHERE has_table_privilege(app_role, 'private.quiz_standing_testers', 'SELECT, INSERT, UPDATE, DELETE')
      OR has_function_privilege(app_role, 'private.set_quiz_standing_tester(uuid,uuid,boolean)', 'EXECUTE')
      OR has_function_privilege(app_role, 'private.materialize_quiz_standing_testers()', 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'Application roles can access SQL operator tools';
  END IF;

  SET LOCAL session_replication_role = replica;
  INSERT INTO auth.users (id, email) VALUES
    (v_user, 'standing-member@example.invalid'),
    (v_other_user, 'standing-other@example.invalid'),
    (v_directly_revoked_user, 'standing-directly-revoked@example.invalid'),
    (v_overridden_user, 'standing-overridden@example.invalid');
  INSERT INTO public.merchants (id, email, business_name, slug) VALUES
    (v_merchant, 'standing-first@example.invalid', 'Standing First', 'standing-first'),
    (v_other_merchant, 'standing-second@example.invalid', 'Standing Second', 'standing-second');
  INSERT INTO public.customers (id, merchant_id, user_id, email)
  VALUES (v_customer, v_merchant, v_user, 'standing-member@example.invalid');
  SET LOCAL session_replication_role = origin;

  FOR v_event IN SELECT * FROM (VALUES
    ('existing-draft', 'test', 'draft', 2, v_merchant),
    ('existing-scheduled', 'test', 'scheduled', 2, v_merchant),
    ('existing-active', 'test', 'active', 2, v_merchant),
    ('existing-independent', 'test', 'scheduled', 2, v_merchant),
    ('existing-revoked', 'test', 'draft', 2, v_merchant),
    ('existing-completed', 'test', 'completed', 2, v_merchant),
    ('completed-after-grant', 'test', 'active', 2, v_merchant),
    ('published-after-grant', 'test', 'active', 2, v_merchant),
    ('existing-legacy', 'test', 'draft', 1, v_merchant),
    ('existing-other', 'test', 'draft', 2, v_other_merchant),
    ('change-to-test', 'live', 'draft', 2, v_merchant),
    ('stay-live', 'live', 'draft', 2, v_merchant),
    ('future-scheduled', 'test', 'scheduled', 2, v_merchant),
    ('future-revoked', 'test', 'draft', 2, v_merchant)
  ) AS fixtures(slug, mode, status, version, merchant_id)
  LOOP
    -- Insert the future events only after enrolling twice to cover retry safety.
    IF v_event.slug = 'future-scheduled' THEN
      PERFORM private.set_quiz_standing_tester(v_merchant, v_user, true);
      PERFORM private.set_quiz_standing_tester(v_merchant, v_user, true);
    ELSIF v_event.slug = 'future-revoked' THEN
      EXIT;
    END IF;

    INSERT INTO public.quiz_events (
      merchant_id, slug, title, mode, status, contract_version, starts_at, ends_at,
      question_count, time_per_question_seconds, maximum_play_seconds,
      live_window_seconds, max_attempts, time_zone, rules_version,
      compliance_verified, regulatory_basis, regulatory_jurisdiction, regulatory_evidence_ref
    ) VALUES (
      v_event.merchant_id, v_event.slug, v_event.slug, v_event.mode, v_event.status,
      v_event.version, v_start, v_start + interval '5 minutes', 1, 10, 10, 300, 1,
      'Africa/Lagos', 'test-v1', true, 'free_skill_competition', 'Nigeria', 'test-ref'
    );
    IF v_event.slug IN ('existing-independent', 'existing-revoked') THEN
      INSERT INTO public.quiz_event_testers (event_id, merchant_id, user_id, revoked_at)
      SELECT id, merchant_id, v_user,
        CASE WHEN v_event.slug = 'existing-revoked' THEN v_start END
      FROM public.quiz_events WHERE merchant_id = v_merchant AND slug = v_event.slug;
    END IF;
  END LOOP;

  UPDATE public.quiz_events SET mode = 'test' WHERE merchant_id = v_merchant AND slug = 'change-to-test';

  IF (SELECT array_agg(event.slug ORDER BY event.slug)
      FROM public.quiz_event_testers AS tester
      JOIN public.quiz_events AS event ON event.id = tester.event_id
      WHERE tester.user_id = v_user AND tester.granted_by_standing_membership
        AND tester.revoked_at IS NULL)
    IS DISTINCT FROM ARRAY['change-to-test','completed-after-grant','existing-active','existing-draft','existing-scheduled','future-scheduled','published-after-grant'] THEN
    RAISE EXCEPTION 'Standing grants differ from the expected eligible test events';
  END IF;

  INSERT INTO public.quiz_attempts (event_id, customer_id)
  SELECT id, v_customer FROM public.quiz_events WHERE merchant_id = v_merchant AND slug = 'existing-active';

  INSERT INTO public.quiz_attempts (event_id, customer_id, status, score)
  SELECT id, v_customer, 'scored', 10 FROM public.quiz_events
  WHERE merchant_id = v_merchant AND slug IN ('completed-after-grant', 'published-after-grant');

  SET LOCAL session_replication_role = replica;
  UPDATE public.quiz_events SET status = 'completed',
    results_published_at = CASE WHEN slug = 'published-after-grant' THEN v_start END
  WHERE merchant_id = v_merchant AND slug IN ('completed-after-grant', 'published-after-grant');
  SET LOCAL session_replication_role = origin;

  -- Redeeming an independent invitation after automatic membership grants it
  -- replaces the source of authority for this event only.
  INSERT INTO public.quiz_test_invites (event_id, merchant_id, token_digest, created_by, expires_at)
  SELECT id, merchant_id, encode(extensions.digest(convert_to(v_token,'UTF8'), 'sha256'), 'hex'),
    v_other_user, now() + interval '5 minutes'
  FROM public.quiz_events WHERE merchant_id = v_merchant AND slug = 'future-scheduled';
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub',v_user)::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_user::text, true);
  PERFORM public.redeem_quiz_test_invite_v2(v_token);

  PERFORM private.set_quiz_standing_tester(v_merchant, v_user, false);
  PERFORM private.set_quiz_standing_tester(v_merchant, v_user, false);

  INSERT INTO public.quiz_events (
    merchant_id, slug, title, status, mode, contract_version, starts_at, ends_at,
    question_count, time_per_question_seconds, maximum_play_seconds, live_window_seconds,
    max_attempts, time_zone, rules_version
  ) VALUES (
    v_merchant, 'future-revoked', 'Future revoked', 'draft', 'test', 2, v_start,
    v_start + interval '5 minutes', 1, 10, 10, 300, 1, 'Africa/Lagos', 'test-v1'
  );

  IF (SELECT array_agg(event.slug ORDER BY event.slug)
      FROM public.quiz_event_testers AS tester
      JOIN public.quiz_events AS event ON event.id = tester.event_id
      WHERE tester.user_id = v_user AND tester.revoked_at IS NULL)
    IS DISTINCT FROM ARRAY['existing-independent','future-scheduled'] THEN
    RAISE EXCEPTION 'Revocation affected independent grants or left standing access';
  END IF;
  IF (SELECT array_agg(attempt.status ORDER BY event.slug)
      FROM public.quiz_attempts AS attempt
      JOIN public.quiz_events AS event ON event.id = attempt.event_id
      WHERE attempt.customer_id = v_customer)
    IS DISTINCT FROM ARRAY['tester_revoked','tester_revoked','scored'] THEN
    RAISE EXCEPTION 'Revocation did not preserve published results and void unpublished attempts';
  END IF;

  -- An operator can override a standing revocation with an explicit event
  -- hold before re-enrolling the user.
  UPDATE public.quiz_event_testers AS tester
  SET revoked_at = v_start, revoked_by = v_other_user
  FROM public.quiz_events AS event
  WHERE event.id = tester.event_id AND event.merchant_id = v_merchant
    AND event.slug = 'existing-draft' AND tester.user_id = v_user;

  PERFORM private.set_quiz_standing_tester(v_merchant, v_directly_revoked_user, true);
  PERFORM private.set_quiz_standing_tester(v_merchant, v_overridden_user, true);
  PERFORM private.set_quiz_standing_tester(v_merchant, v_overridden_user, false);
  SELECT id INTO v_mode_changed_event FROM public.quiz_events
  WHERE merchant_id = v_merchant AND slug = 'change-to-test';

  UPDATE public.quiz_event_testers SET revoked_at = v_start
  WHERE event_id = v_mode_changed_event AND user_id IN (v_directly_revoked_user, v_overridden_user);

  -- Existing live-edge responder controls still honor explicit removals. A
  -- prior test-only revocation cannot appear in a live coordinator snapshot.
  SET LOCAL session_replication_role = replica;
  UPDATE public.quiz_events
  SET mode = 'live', backend_mode = 'edge_rooms', expected_room_count = 1,
    admission_settlement_version = 'v2_edge_manifest'
  WHERE merchant_id = v_merchant AND slug = 'change-to-test'
  RETURNING id INTO v_mode_changed_event;
  INSERT INTO private.quiz_edge_event_manifests (
    event_id, admission_settlement_version, expected_room_ids
  ) VALUES (v_mode_changed_event, 'v2_edge_manifest', ARRAY['fixture-room']);
  INSERT INTO public.quiz_event_testers (event_id, merchant_id, user_id, revoked_at)
  VALUES (v_mode_changed_event, v_merchant, v_other_user, v_start);
  SET LOCAL session_replication_role = origin;

  v_revoked_tester_keys := public.read_quiz_edge_source_control_v2(v_mode_changed_event)->'revokedTesterKeys';
  IF v_revoked_tester_keys IS NULL OR NOT (v_revoked_tester_keys
      ?& ARRAY[v_mode_changed_event::text || ':' || v_other_user::text,
        v_mode_changed_event::text || ':' || v_directly_revoked_user::text,
        v_mode_changed_event::text || ':' || v_overridden_user::text])
    OR jsonb_array_length(v_revoked_tester_keys) <> 3 THEN
    RAISE EXCEPTION 'Live coordinator snapshot mixed standing and explicit revocations';
  END IF;

  PERFORM private.set_quiz_standing_tester(v_merchant, v_user, true);
  IF (SELECT array_agg(event.slug ORDER BY event.slug)
      FROM public.quiz_event_testers AS tester
      JOIN public.quiz_events AS event ON event.id = tester.event_id
      WHERE tester.user_id = v_user AND tester.revoked_at IS NULL)
    IS DISTINCT FROM ARRAY['existing-active','existing-independent','existing-scheduled','future-revoked','future-scheduled'] THEN
    RAISE EXCEPTION 'Re-enrollment did not restore eligible standing grants while preserving event overrides';
  END IF;

  SET LOCAL session_replication_role = replica;
  DELETE FROM private.quiz_edge_event_manifests WHERE event_id = v_mode_changed_event;
  UPDATE public.quiz_events
  SET backend_mode = 'postgres', admission_settlement_version = 'v1_pg_admissions'
  WHERE id = v_mode_changed_event;
  SET LOCAL session_replication_role = origin;
  UPDATE public.quiz_events SET mode = 'test' WHERE id = v_mode_changed_event;
  IF NOT EXISTS (
    SELECT 1 FROM public.quiz_event_testers
    WHERE event_id = v_mode_changed_event AND user_id = v_user AND revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'A standing grant was not restored when the event returned to test mode';
  END IF;

  -- A same-value rewrite of revoked_at/revoked_by must not strip standing
  -- revocation provenance from a standing-revoked row.
  PERFORM private.set_quiz_standing_tester(v_merchant, v_user, false);
  UPDATE public.quiz_event_testers
  SET revoked_at = revoked_at, revoked_by = revoked_by
  WHERE event_id = v_mode_changed_event AND user_id = v_user;
  IF NOT EXISTS (
    SELECT 1 FROM public.quiz_event_testers
    WHERE event_id = v_mode_changed_event AND user_id = v_user
      AND revoked_by_standing_membership
  ) THEN
    RAISE EXCEPTION 'Same-value rewrite stripped standing revocation provenance';
  END IF;

  -- Explicit revocation (setting revoked_by) followed by re-granting via
  -- revoked_at = NULL leaves a stale revoked_by on an active standing row;
  -- subsequent standing removal must clear revoked_by and satisfy the CHECK.
  UPDATE public.quiz_event_testers
  SET revoked_at = v_start, revoked_by = v_other_user
  WHERE event_id = v_mode_changed_event AND user_id = v_user;
  UPDATE public.quiz_event_testers
  SET revoked_at = NULL
  WHERE event_id = v_mode_changed_event AND user_id = v_user;
  PERFORM private.set_quiz_standing_tester(v_merchant, v_user, true);

  -- A submitted attempt with a populated provisional standing must be voided
  -- (remaining in quiz_attempts with status tester_revoked) and removed from
  -- quiz_live_standings_v2 both for active standing rows and for standing rows
  -- that already carry an explicit hold.
  INSERT INTO public.quiz_attempts (
    event_id, customer_id, status, score, submitted_at
  ) VALUES (
    v_mode_changed_event, v_customer, 'submitted', 5, v_start
  )
  RETURNING id INTO v_submitted_attempt;
  INSERT INTO public.quiz_live_standings_v2 (
    event_id, customer_id, attempt_id, score, total_time_milliseconds,
    submitted_at, attempt_status
  ) VALUES (
    v_mode_changed_event, v_customer, v_submitted_attempt, 5, 12000, v_start, 'submitted'
  )
  ON CONFLICT (event_id, customer_id) DO UPDATE
  SET attempt_id = EXCLUDED.attempt_id,
      score = EXCLUDED.score,
      attempt_status = EXCLUDED.attempt_status;

  INSERT INTO public.quiz_events (
    merchant_id, slug, title, mode, status, contract_version, starts_at, ends_at,
    question_count, time_per_question_seconds, maximum_play_seconds,
    live_window_seconds, max_attempts, time_zone, rules_version,
    compliance_verified, regulatory_basis, regulatory_jurisdiction, regulatory_evidence_ref
  ) VALUES (
    v_merchant, 'explicit-hold-submitted', 'explicit-hold-submitted', 'test', 'active', 2,
    v_start, v_start + interval '5 minutes', 1, 10, 10, 300, 1,
    'Africa/Lagos', 'test-v1', true, 'free_skill_competition', 'Nigeria', 'test-ref'
  )
  RETURNING id INTO v_held_event;

  INSERT INTO public.quiz_attempts (
    event_id, customer_id, status, score, submitted_at
  ) VALUES (
    v_held_event, v_customer, 'submitted', 4, v_start
  )
  RETURNING id INTO v_held_attempt;
  INSERT INTO public.quiz_live_standings_v2 (
    event_id, customer_id, attempt_id, score, total_time_milliseconds,
    submitted_at, attempt_status
  ) VALUES (
    v_held_event, v_customer, v_held_attempt, 4, 15000, v_start, 'submitted'
  )
  ON CONFLICT (event_id, customer_id) DO UPDATE
  SET attempt_id = EXCLUDED.attempt_id,
      score = EXCLUDED.score,
      attempt_status = EXCLUDED.attempt_status;

  -- Apply an explicit hold before removing standing membership.
  UPDATE public.quiz_event_testers
  SET revoked_at = v_start, revoked_by = v_other_user
  WHERE event_id = v_held_event AND user_id = v_user;

  PERFORM private.set_quiz_standing_tester(v_merchant, v_user, false);
  IF NOT EXISTS (
    SELECT 1 FROM public.quiz_event_testers
    WHERE event_id = v_mode_changed_event AND user_id = v_user
      AND revoked_by_standing_membership
      AND revoked_by IS NULL
      AND revoked_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Standing removal did not clear stale revoked_by on re-granted row';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.quiz_live_standings_v2
    WHERE attempt_id = v_submitted_attempt
  ) THEN
    RAISE EXCEPTION 'Standing removal left a provisional standing for a voided attempt';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.quiz_attempts
    WHERE id = v_submitted_attempt AND status = 'tester_revoked'
  ) THEN
    RAISE EXCEPTION 'Standing removal did not retain submitted attempt as tester_revoked';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.quiz_event_testers
    WHERE event_id = v_held_event AND user_id = v_user
      AND revoked_at = v_start
      AND revoked_by = v_other_user
      AND NOT revoked_by_standing_membership
  ) THEN
    RAISE EXCEPTION 'Standing removal overwrote explicit hold on event with submitted attempt';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.quiz_attempts
    WHERE id = v_held_attempt AND status = 'tester_revoked'
  ) THEN
    RAISE EXCEPTION 'Standing removal did not void submitted attempt on explicitly held row';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.quiz_live_standings_v2
    WHERE attempt_id = v_held_attempt
  ) THEN
    RAISE EXCEPTION 'Standing removal left a provisional standing on explicitly held row';
  END IF;
END;
$$;

ROLLBACK;
