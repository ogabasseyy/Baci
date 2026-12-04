BEGIN;
SET LOCAL request.jwt.claim.role = 'service_role';
SET LOCAL request.jwt.claims = '{"role":"service_role"}';

DO $test$
DECLARE
  fixture_event_id uuid := gen_random_uuid();
  other_event_id uuid := gen_random_uuid();
  merchant_id uuid := gen_random_uuid();
  customer_id uuid := gen_random_uuid();
  actor_id uuid := gen_random_uuid();
  other_operator_id uuid := gen_random_uuid();
  visitor_id uuid := gen_random_uuid();
  canonical_id uuid := gen_random_uuid();
  nonwinner_id uuid := gen_random_uuid();
  publication_version text := repeat('a', 64);
  first_suppressed_at timestamptz;
  suppression_function regprocedure :=
    'private.suppress_quiz_manifest_identity_v3(uuid,text,uuid,uuid,text)'::regprocedure;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_index i
    WHERE i.indrelid = 'public.quiz_manifest_identity_suppressions'::regclass
      AND i.indexrelid = to_regclass('public.idx_quiz_manifest_identity_suppressions_suppressed_by')
      AND i.indisvalid AND i.indisready AND i.indpred IS NULL
      AND pg_catalog.pg_get_indexdef(i.indexrelid, 1, false) = 'suppressed_by'
  ) THEN RAISE EXCEPTION 'manifest suppression actor foreign key lacks its index'; END IF;

  IF has_function_privilege('anon', suppression_function, 'EXECUTE')
    OR has_function_privilege('authenticated', suppression_function, 'EXECUTE')
    OR has_function_privilege('quiz_edge_batch_worker', suppression_function, 'EXECUTE')
    OR NOT has_function_privilege('service_role', suppression_function, 'EXECUTE')
    OR NOT has_table_privilege('service_role','public.quiz_edge_effective_identity_suppressions','SELECT')
    OR has_table_privilege('authenticated','public.quiz_edge_effective_identity_suppressions','SELECT')
    OR has_table_privilege('service_role','public.quiz_manifest_identity_suppressions','INSERT')
  THEN RAISE EXCEPTION 'manifest suppression privileges exceed their operator scope'; END IF;

  SET LOCAL session_replication_role = replica;
  INSERT INTO auth.users(id,email) VALUES
    (actor_id,'manifest-operator@example.invalid'),
    (other_operator_id,'manifest-second-operator@example.invalid'),
    (visitor_id,'manifest-visitor@example.invalid');
  INSERT INTO public.platform_admin_memberships(user_id,role,reason) VALUES
    (actor_id,'operations','manifest suppression fixture'),
    (other_operator_id,'operations','manifest suppression fixture');
  INSERT INTO public.customers(id,merchant_id,email,first_name,last_name,user_id)
    VALUES(customer_id,merchant_id,'manifest-player@example.invalid','Manifest','Player',actor_id);
  INSERT INTO public.quiz_events(
    id,merchant_id,slug,title,status,mode,contract_version,rules_version,
    backend_mode,expected_room_count,admission_settlement_version,starts_at,ends_at,
    live_window_seconds,compliance_verified,regulatory_basis,regulatory_jurisdiction,
    regulatory_evidence_ref,edge_persisted_close_at
  ) VALUES (
    fixture_event_id,merchant_id,'manifest-suppression-fixture','Manifest suppression fixture',
    'active','live',2,'instant-v2','edge_rooms',1,'v2_edge_manifest',
    now()-interval '2 minutes',now()-interval '1 minute',60,true,
    'free_skill_competition','Nigeria','synthetic fixture',now()-interval '1 minute'
  );
  INSERT INTO private.quiz_edge_event_manifests VALUES
    (fixture_event_id,'v2_edge_manifest',ARRAY[fixture_event_id::text||':room-0000']);
  INSERT INTO private.quiz_edge_award_receipts(event_id,publication_version,outcome)
    VALUES(fixture_event_id,publication_version,'{"awardAttemptIds":[]}');
  INSERT INTO public.quiz_attempts(id,event_id,customer_id,status,score,started_at,submitted_at,rules_version,backend_mode)
    VALUES(canonical_id,fixture_event_id,customer_id,'scored',5,now()-interval '2 minutes',now()-interval '1 minute','instant-v2','edge_rooms');
  INSERT INTO public.quiz_leaderboard_identity_suppressions(event_id,attempt_id,customer_id,merchant_id,reason,suppressed_by)
    VALUES(fixture_event_id,canonical_id,customer_id,merchant_id,'existing suppression',actor_id);
  SET LOCAL session_replication_role = origin;

  BEGIN
    PERFORM private.suppress_quiz_manifest_identity_v3(fixture_event_id,publication_version,nonwinner_id,actor_id,'pending archive');
    RAISE EXCEPTION 'provisional publication allowed suppression';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  SET LOCAL session_replication_role = replica;
  UPDATE public.quiz_events event
    SET status='completed',results_published_at=now() WHERE event.id=fixture_event_id;
  UPDATE private.quiz_edge_award_receipts receipt
    SET activated_at=now() WHERE receipt.event_id=fixture_event_id;
  INSERT INTO private.quiz_archive_activation_privacy(event_id, sealed_at)
    VALUES (fixture_event_id, now());
  SET LOCAL session_replication_role = origin;

  BEGIN
    PERFORM private.suppress_quiz_manifest_identity_v3(fixture_event_id,repeat('b',64),nonwinner_id,actor_id,'wrong version');
    RAISE EXCEPTION 'wrong archive version allowed suppression';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM private.suppress_quiz_manifest_identity_v3(other_event_id,publication_version,nonwinner_id,actor_id,'wrong event');
    RAISE EXCEPTION 'wrong event allowed suppression';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  BEGIN
    PERFORM private.suppress_quiz_manifest_identity_v3(
      fixture_event_id,publication_version,nonwinner_id,actor_id,'privacy request');
    RAISE EXCEPTION 'non-service request allowed suppression';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM private.suppress_quiz_manifest_identity_v3(
      fixture_event_id,publication_version,nonwinner_id,visitor_id,'privacy request');
    RAISE EXCEPTION 'non-operator allowed suppression';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM private.suppress_quiz_manifest_identity_v3(
    fixture_event_id,publication_version,nonwinner_id,actor_id,'privacy request');
  SELECT s.suppressed_at INTO STRICT first_suppressed_at
    FROM public.quiz_manifest_identity_suppressions s WHERE s.attempt_id=nonwinner_id;
  PERFORM private.suppress_quiz_manifest_identity_v3(
    fixture_event_id,publication_version,nonwinner_id,actor_id,'  privacy request  ');
  BEGIN
    PERFORM private.suppress_quiz_manifest_identity_v3(
      fixture_event_id,publication_version,nonwinner_id,actor_id,'changed reason');
    RAISE EXCEPTION 'different suppression reason accepted as retry';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM private.suppress_quiz_manifest_identity_v3(
      fixture_event_id,publication_version,nonwinner_id,other_operator_id,'privacy request');
    RAISE EXCEPTION 'different suppression actor accepted as retry';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  IF (SELECT count(*) FROM public.quiz_edge_effective_identity_suppressions s
      WHERE s.event_id=fixture_event_id AND s.attempt_id IN (nonwinner_id,canonical_id)) <> 2
  THEN RAISE EXCEPTION 'privacy refresh cannot see both legacy and manifest suppressions'; END IF;
  RESET ROLE;

  IF EXISTS (SELECT 1 FROM public.quiz_attempts WHERE id=nonwinner_id) THEN
    RAISE EXCEPTION 'suppression materialized a canonical nonwinner attempt';
  END IF;
  IF (SELECT count(*) FROM public.quiz_manifest_identity_suppressions s WHERE s.attempt_id=nonwinner_id) <> 1
    OR NOT EXISTS (SELECT 1 FROM public.quiz_manifest_identity_suppressions s
      WHERE s.attempt_id=nonwinner_id AND s.reason='privacy request'
        AND s.suppressed_by=actor_id AND s.suppressed_at=first_suppressed_at)
  THEN RAISE EXCEPTION 'nonwinner suppression did not preserve the first audit entry'; END IF;
END;
$test$;

ROLLBACK;
