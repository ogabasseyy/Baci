BEGIN;
SET LOCAL session_replication_role = replica;
INSERT INTO auth.users(id,email)
VALUES ('ae031000-0000-4000-8000-000000000001','quiz-immediate-question@example.invalid');
INSERT INTO public.merchants(id,user_id,email,business_name,slug,payout_currency)
VALUES ('ae031000-0000-4000-8000-000000000002','ae031000-0000-4000-8000-000000000001',
  'quiz-immediate-question@example.invalid','Immediate Question Fixture','quiz-immediate-question','NGN');

DO $test$
DECLARE
  actor uuid := 'ae031000-0000-4000-8000-000000000001';
  merchant uuid := 'ae031000-0000-4000-8000-000000000002';
  immediate uuid := gen_random_uuid();
  ordinary uuid := gen_random_uuid();
  pinned_slot uuid := gen_random_uuid();
  ordinary_slot uuid := gen_random_uuid();
  pinned_variant uuid := gen_random_uuid();
  ordinary_variant uuid := gen_random_uuid();
  event_id uuid;
  first jsonb;
  changed_answer_hash text := public.quiz_answer_key_hash('b');
BEGIN
  FOREACH event_id IN ARRAY ARRAY[immediate,ordinary] LOOP
    INSERT INTO public.quiz_events(
      id,merchant_id,slug,title,status,mode,contract_version,rules_version,starts_at,ends_at,
      question_count,time_per_question_seconds,maximum_play_seconds,live_window_seconds,max_attempts
    ) VALUES(event_id,merchant,'quiz-immediate-questions-'||event_id,'Question Guard','draft','test',2,
      'test-v1',now()+interval '1 hour',now()+interval '65 minutes',1,10,10,300,1);
  END LOOP;
  INSERT INTO public.quiz_question_slots(id,event_id,slot_index,active)
  VALUES(pinned_slot,immediate,1,true),(ordinary_slot,ordinary,1,true);
  INSERT INTO public.quiz_question_variants(id,slot_id,variant_key,prompt,options,answer_key_hash,active)
  VALUES(pinned_variant,pinned_slot,'pinned','Question','[{"id":"a","text":"A"},{"id":"b","text":"B"}]',
      public.quiz_answer_key_hash('a'),true),
    (ordinary_variant,ordinary_slot,'ordinary','Question','[{"id":"a","text":"A"},{"id":"b","text":"B"}]',
      public.quiz_answer_key_hash('a'),true);
  SET LOCAL session_replication_role=origin;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  SET LOCAL ROLE authenticated;
  first := public.prepare_quiz_edge_immediate_launch_v3(immediate,merchant,300);

  BEGIN
    UPDATE public.quiz_question_variants SET answer_key_hash=changed_answer_hash
      WHERE id=pinned_variant;
    RAISE EXCEPTION 'authoring unexpectedly bypassed the original column ACL';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'permission denied for table quiz_events' THEN RAISE; END IF;
  END;
  RESET ROLE;

  -- The existing variant SELECT policy references quiz_events.contract_version.
  -- Supply that prerequisite only inside this rolled-back authoring fixture.
  GRANT SELECT (contract_version) ON public.quiz_events TO authenticated;
  SET LOCAL ROLE authenticated;

  BEGIN
    UPDATE public.quiz_question_variants SET answer_key_hash=changed_answer_hash
      WHERE id=pinned_variant;
    RAISE EXCEPTION 'a prepared question answer key was writable';
  EXCEPTION WHEN SQLSTATE 'QZ060' THEN NULL;
  END;
  BEGIN
    UPDATE public.quiz_question_variants SET slot_id=pinned_slot WHERE id=ordinary_variant;
    RAISE EXCEPTION 'a variant moved into the pinned question pool';
  EXCEPTION WHEN SQLSTATE 'QZ060' THEN NULL;
  END;
  BEGIN
    UPDATE public.quiz_question_variants SET slot_id=ordinary_slot WHERE id=pinned_variant;
    RAISE EXCEPTION 'a variant moved out of the pinned question pool';
  EXCEPTION WHEN SQLSTATE 'QZ060' THEN NULL;
  END;
  BEGIN
    DELETE FROM public.quiz_question_variants WHERE id=pinned_variant;
    RAISE EXCEPTION 'a prepared variant was deleted';
  EXCEPTION WHEN SQLSTATE 'QZ060' THEN NULL;
  END;
  BEGIN
    INSERT INTO public.quiz_question_variants(slot_id,variant_key,prompt,active)
      VALUES(pinned_slot,'extra','Question 2',true);
    RAISE EXCEPTION 'a variant was inserted into the pinned pool';
  EXCEPTION WHEN SQLSTATE 'QZ060' THEN NULL;
  END;
  BEGIN
    UPDATE public.quiz_question_slots SET active=false WHERE id=pinned_slot;
    RAISE EXCEPTION 'a prepared question slot was deactivated';
  EXCEPTION WHEN SQLSTATE 'QZ060' THEN NULL;
  END;
  BEGIN
    DELETE FROM public.quiz_question_slots WHERE id=pinned_slot;
    RAISE EXCEPTION 'a prepared question slot was deleted';
  EXCEPTION WHEN SQLSTATE 'QZ060' THEN NULL;
  END;
  BEGIN
    INSERT INTO public.quiz_question_slots(event_id,slot_index) VALUES(immediate,2);
    RAISE EXCEPTION 'a slot was inserted into the pinned pool';
  EXCEPTION WHEN SQLSTATE 'QZ060' THEN NULL;
  END;
  UPDATE public.quiz_question_variants SET explanation='Cosmetic' WHERE id=pinned_variant;
  IF NOT FOUND THEN RAISE EXCEPTION 'pinned question explanation edit failed'; END IF;
  UPDATE public.quiz_question_slots SET category='Cosmetic' WHERE id=pinned_slot;
  IF NOT FOUND THEN RAISE EXCEPTION 'pinned question category edit failed'; END IF;
  UPDATE public.quiz_question_variants SET prompt='Still editable' WHERE id=ordinary_variant;
  IF NOT FOUND THEN RAISE EXCEPTION 'unpinned question edit failed'; END IF;

  IF first IS DISTINCT FROM public.prepare_quiz_edge_immediate_launch_v3(immediate,merchant,300)
  THEN RAISE EXCEPTION 'question edits changed the pinned preparation'; END IF;
END;
$test$;
ROLLBACK;
