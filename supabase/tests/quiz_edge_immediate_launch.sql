BEGIN;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users(id,email)
VALUES ('ae030000-0000-4000-8000-000000000001','quiz-immediate@example.invalid'),
  ('ae030000-0000-4000-8000-000000000003','quiz-immediate-outsider@example.invalid');
INSERT INTO public.merchants(id,user_id,email,business_name,slug,payout_currency)
VALUES ('ae030000-0000-4000-8000-000000000002','ae030000-0000-4000-8000-000000000001',
  'quiz-immediate@example.invalid','Quiz Immediate Fixture','quiz-immediate-fixture','NGN');
INSERT INTO private.quiz_edge_archive_signing_keys VALUES (true,repeat('x',32))
ON CONFLICT (id) DO UPDATE SET secret=excluded.secret;

DO $test$
DECLARE
  actor uuid := 'ae030000-0000-4000-8000-000000000001';
  merchant uuid := 'ae030000-0000-4000-8000-000000000002';
  outsider uuid := 'ae030000-0000-4000-8000-000000000003';
  immediate uuid := gen_random_uuid();
  legacy uuid := gen_random_uuid();
  expires uuid := gen_random_uuid();
  pilot uuid := gen_random_uuid();
  archive_only uuid := gen_random_uuid();
  event_id uuid;
  slot uuid;
  variant integer;
  first jsonb;
  token uuid;
  starts timestamptz;
  ends timestamptz;
  before_prepare timestamptz;
BEGIN
  FOREACH event_id IN ARRAY ARRAY[immediate,legacy,expires,pilot,archive_only] LOOP
    INSERT INTO public.quiz_events(
      id,merchant_id,slug,title,status,mode,contract_version,rules_version,starts_at,ends_at,
      question_count,time_per_question_seconds,maximum_play_seconds,live_window_seconds,max_attempts,
      compliance_verified,regulatory_basis,regulatory_jurisdiction,regulatory_evidence_ref
    ) VALUES(event_id,merchant,'quiz-immediate-'||event_id,'Quiz Immediate','draft','live',2,
      'live-v1',now()+interval '1 hour',now()+interval '65 minutes',1,10,10,300,1,
      true,'free_skill_competition','Nigeria','Synthetic launch evidence');
    INSERT INTO public.quiz_question_slots(id,event_id,slot_index,active)
    VALUES(gen_random_uuid(),event_id,1,true) RETURNING id INTO slot;
    FOR variant IN 1..3 LOOP
      INSERT INTO public.quiz_question_variants(id,slot_id,variant_key,prompt,options,answer_key_hash,active)
      VALUES(gen_random_uuid(),slot,'variant-'||variant,'Question '||variant,
        '[{"id":"a","text":"A"},{"id":"b","text":"B"}]',public.quiz_answer_key_hash('a'),true);
    END LOOP;
  END LOOP;
  INSERT INTO private.quiz_edge_manifest_launch_approvals(event_id,decision_ref,edge_admission_entrant_cap)
  VALUES(pilot,'Synthetic Pilot Immediate',50), (archive_only,'Synthetic Archive Immediate',NULL);

  SET LOCAL session_replication_role=origin;
  IF has_function_privilege('anon',
      'public.prepare_quiz_edge_immediate_launch_v3(uuid,uuid,integer,integer,text,integer,integer,integer,text,text,boolean,uuid)','EXECUTE')
    OR has_function_privilege('service_role',
      'public.prepare_quiz_edge_immediate_launch_v3(uuid,uuid,integer,integer,text,integer,integer,integer,text,text,boolean,uuid)','EXECUTE')
    OR has_function_privilege('authenticated',
      'private.prepare_quiz_edge_rooms_v3(uuid,uuid,integer,timestamptz,timestamptz,text,text,integer,integer,integer,text,text)','EXECUTE')
  THEN RAISE EXCEPTION 'immediate preparation has an unsafe execute grant'; END IF;
  PERFORM set_config('request.jwt.claim.sub',outsider::text,true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.prepare_quiz_edge_immediate_launch_v3(immediate,merchant,300);
    RAISE EXCEPTION 'outsider prepared an immediate launch';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);

  BEGIN
    PERFORM public.prepare_quiz_edge_immediate_launch_v3(immediate,merchant,300,
      p_expected_launch_token=>gen_random_uuid());
    RAISE EXCEPTION 'stale acknowledgement created a pin';
  EXCEPTION WHEN SQLSTATE 'QZ060' THEN NULL;
  END;
  before_prepare := date_trunc('milliseconds',clock_timestamp());
  first := public.prepare_quiz_edge_immediate_launch_v3(immediate,merchant,300);
  token := (first->>'immediateLaunchToken')::uuid;
  starts := to_timestamp((first#>>'{config,startsAtMs}')::numeric/1000);
  ends := to_timestamp((first#>>'{config,endsAtMs}')::numeric/1000);
  IF token IS NULL OR first#>>'{config,status}' IS DISTINCT FROM 'active'
    OR starts < before_prepare OR starts > clock_timestamp()
    OR ends-starts IS DISTINCT FROM interval '300 seconds'
  THEN RAISE EXCEPTION 'immediate preparation used an invalid origin window'; END IF;
  PERFORM pg_sleep(0.005);
  IF first IS DISTINCT FROM public.prepare_quiz_edge_immediate_launch_v3(immediate,merchant,300)
    OR first IS DISTINCT FROM public.prepare_quiz_edge_immediate_launch_v3(immediate,merchant,300,
      p_expected_launch_token=>token)
  THEN RAISE EXCEPTION 'immediate retry changed the pinned payload'; END IF;

  BEGIN
    PERFORM public.prepare_quiz_edge_immediate_launch_v3(immediate,merchant,301);
    RAISE EXCEPTION 'retry changed duration';
  EXCEPTION WHEN SQLSTATE 'QZ060' THEN NULL;
  END;
  BEGIN
    PERFORM public.prepare_quiz_edge_immediate_launch_v3(immediate,merchant,300,
      p_time_per_question_seconds=>11);
    RAISE EXCEPTION 'retry changed room configuration';
  EXCEPTION WHEN SQLSTATE 'QZ060' THEN NULL;
  END;
  BEGIN
    PERFORM public.prepare_quiz_edge_immediate_launch_v3(immediate,merchant,300,
      p_expected_launch_token=>gen_random_uuid());
    RAISE EXCEPTION 'different preparation token acknowledged this draft';
  EXCEPTION WHEN SQLSTATE 'QZ060' THEN NULL;
  END;
  BEGIN
    PERFORM public.prepare_quiz_edge_rooms_v3(immediate,merchant,p_target_status=>'scheduled');
    RAISE EXCEPTION 'scheduled preparation replaced an immediate pin';
  EXCEPTION WHEN SQLSTATE 'QZ060' THEN NULL;
  END;
  BEGIN
    PERFORM public.reset_quiz_edge_rooms_draft_v2(immediate,merchant);
    RAISE EXCEPTION 'unscoped reset removed an immediate pin';
  EXCEPTION WHEN SQLSTATE 'QZ060' THEN NULL;
  END;
  IF first IS DISTINCT FROM public.prepare_quiz_edge_immediate_launch_v3(immediate,merchant,300)
  THEN RAISE EXCEPTION 'conflicting preparation/reset moved the window'; END IF;

  PERFORM public.prepare_quiz_edge_rooms_v3(legacy,merchant,p_target_status=>'scheduled');
  BEGIN
    PERFORM public.prepare_quiz_edge_immediate_launch_v3(legacy,merchant,300);
    RAISE EXCEPTION 'immediate preparation repinned a historical edge draft';
  EXCEPTION WHEN SQLSTATE 'QZ060' THEN NULL;
  END;
  PERFORM public.reset_quiz_edge_rooms_draft_v2(legacy,merchant);
  PERFORM public.prepare_quiz_edge_immediate_launch_v3(expires,merchant,300);

  BEGIN
    PERFORM public.prepare_quiz_edge_immediate_launch_v3(pilot,merchant,300,
      p_admission_settlement_version=>'v2_edge_manifest');
    RAISE EXCEPTION 'paused pilot was prepared';
  EXCEPTION WHEN SQLSTATE 'QZ077' THEN NULL;
  END;
  PERFORM public.prepare_quiz_edge_immediate_launch_v3(archive_only,merchant,300,
    p_admission_settlement_version=>'v2_edge_manifest');

  RESET ROLE;
  IF EXISTS (SELECT 1 FROM private.quiz_edge_event_manifests m WHERE m.event_id IN (legacy,pilot))
    OR EXISTS (SELECT 1 FROM public.quiz_events e WHERE e.id IN (legacy,pilot) AND e.backend_mode <> 'postgres')
  THEN RAISE EXCEPTION 'legacy reset or pilot veto left preparation behind'; END IF;

  BEGIN
    UPDATE public.quiz_events SET status='active',starts_at=starts+interval '1 second',ends_at=ends
      WHERE id=immediate;
    RAISE EXCEPTION 'launch accepted a shifted start';
  EXCEPTION WHEN SQLSTATE 'QZ060' THEN NULL;
  END;
  BEGIN
    UPDATE public.quiz_events SET status='scheduled',starts_at=starts,ends_at=ends WHERE id=immediate;
    RAISE EXCEPTION 'launch accepted a scheduled status for immediate pin';
  EXCEPTION WHEN SQLSTATE 'QZ060' THEN NULL;
  END;
  BEGIN
    UPDATE public.quiz_events SET status='active',starts_at=starts,ends_at=ends,rules_version='other'
      WHERE id=immediate;
    RAISE EXCEPTION 'launch accepted a changed runtime config';
  EXCEPTION WHEN SQLSTATE 'QZ060' THEN NULL;
  END;
  UPDATE public.quiz_events SET status='active',starts_at=starts,ends_at=ends WHERE id=immediate;
  UPDATE private.quiz_edge_event_manifests m
    SET immediate_starts_at=clock_timestamp()-interval '1 hour',
        immediate_ends_at=clock_timestamp()-interval '55 minutes'
    WHERE m.event_id=expires;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.prepare_quiz_edge_immediate_launch_v3(expires,merchant,300);
    RAISE EXCEPTION 'expired immediate launch was silently moved';
  EXCEPTION WHEN SQLSTATE 'QZ076' THEN NULL;
  END;
  RESET ROLE;

  BEGIN
    UPDATE public.quiz_events SET status='active' WHERE id=expires;
    RAISE EXCEPTION 'expired immediate launch was activated';
  EXCEPTION WHEN SQLSTATE 'QZ076' THEN NULL;
  END;
END;
$test$;
ROLLBACK;
