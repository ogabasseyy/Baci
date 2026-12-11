BEGIN;
SET LOCAL session_replication_role=replica;
INSERT INTO auth.users(id,email)
VALUES ('ae032000-0000-4000-8000-000000000001','quiz-activated-pin@example.invalid'),
  ('ae032000-0000-4000-8000-000000000004','quiz-activated-pin-other@example.invalid');
INSERT INTO public.merchants(id,user_id,email,business_name,slug,payout_currency)
VALUES ('ae032000-0000-4000-8000-000000000002','ae032000-0000-4000-8000-000000000001',
  'quiz-activated-pin@example.invalid','Activated Pin Fixture','quiz-activated-pin','NGN'),
  ('ae032000-0000-4000-8000-000000000003','ae032000-0000-4000-8000-000000000004',
  'quiz-activated-pin-other@example.invalid','Other Merchant','quiz-activated-pin-other','NGN');
-- The actor owns the first merchant and has authoring access to the second.
-- This lets the fixture prove the trigger rejects a move independently of RLS.
INSERT INTO public.staff_members(merchant_id,user_id,email,name,role,status,permissions)
VALUES ('ae032000-0000-4000-8000-000000000003','ae032000-0000-4000-8000-000000000001',
  'quiz-activated-pin@example.invalid','Quiz Pin Fixture Staff','manager','active',
  '{"marketing":{"edit":true,"view":true}}');

DO $test$
DECLARE
  actor uuid := 'ae032000-0000-4000-8000-000000000001';
  merchant uuid := 'ae032000-0000-4000-8000-000000000002';
  other_merchant uuid := 'ae032000-0000-4000-8000-000000000003';
  completed_event uuid := gen_random_uuid();
  cancelled_event uuid := gen_random_uuid();
  legacy_event uuid := gen_random_uuid();
  tested_event uuid;
  slot uuid;
  prepared jsonb;
  starts timestamptz;
  ends timestamptz;
  change text;
BEGIN
  FOREACH tested_event IN ARRAY ARRAY[completed_event,cancelled_event,legacy_event] LOOP
    INSERT INTO public.quiz_events(
      id,merchant_id,slug,title,status,mode,contract_version,rules_version,starts_at,ends_at,
      question_count,time_per_question_seconds,maximum_play_seconds,live_window_seconds,max_attempts
    ) VALUES(tested_event,merchant,'quiz-activated-pin-'||tested_event,'Activated Pin Fixture','draft',
      'test',2,'test-v1',now()+interval '1 hour',now()+interval '65 minutes',1,10,10,300,1);
    INSERT INTO public.quiz_question_slots(id,event_id,slot_index,active)
    VALUES(gen_random_uuid(),tested_event,1,true) RETURNING id INTO slot;
    INSERT INTO public.quiz_question_variants(id,slot_id,variant_key,prompt,options,answer_key_hash,active)
    VALUES(gen_random_uuid(),slot,'first','Question','[{"id":"a","text":"A"},{"id":"b","text":"B"}]',
      public.quiz_answer_key_hash('a'),true);
  END LOOP;
  SET LOCAL session_replication_role=origin;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  SET LOCAL ROLE authenticated;
  IF NOT public.has_merchant_access(merchant) OR NOT public.has_merchant_access(other_merchant)
  THEN RAISE EXCEPTION 'merchant reassignment test requires legitimate access to both stores'; END IF;
  FOREACH tested_event IN ARRAY ARRAY[completed_event,cancelled_event] LOOP
    prepared := public.prepare_quiz_edge_immediate_launch_v3(tested_event,merchant,300);
    starts := to_timestamp((prepared#>>'{config,startsAtMs}')::numeric/1000);
    ends := to_timestamp((prepared#>>'{config,endsAtMs}')::numeric/1000);
    UPDATE public.quiz_events SET status='active',starts_at=starts,ends_at=ends WHERE id=tested_event;
    IF NOT FOUND THEN RAISE EXCEPTION 'merchant could not activate the exact pin'; END IF;
  END LOOP;
  FOREACH change IN ARRAY ARRAY[
    'ends_at=ends_at+interval ''1 minute'',live_window_seconds=360',
    'starts_at=starts_at-interval ''1 minute''',
    'rules_version=''moved''',
    'time_per_question_seconds=11',
    'question_count=2',
    'max_attempts=2',
    'maximum_play_seconds=11',
    'live_window_seconds=301',
    'contract_version=1',
    'mode=''live''',
    'backend_mode=''postgres''',
    'status=''draft''',
    'status=''scheduled''',
    format('merchant_id=%L',other_merchant),
    format('id=%L',gen_random_uuid())
  ] LOOP
    BEGIN
      EXECUTE 'UPDATE public.quiz_events SET '||change||' WHERE id=$1' USING completed_event;
      RAISE EXCEPTION 'a merchant changed the activated pin: %',change;
    EXCEPTION WHEN SQLSTATE 'QZ060' THEN NULL;
    END;
  END LOOP;
  UPDATE public.quiz_events SET title='Edited title' WHERE id=completed_event;
  IF NOT FOUND THEN RAISE EXCEPTION 'cosmetic edit was denied'; END IF;
  UPDATE public.quiz_events SET ends_at=ends_at+interval '1 minute',live_window_seconds=360
    WHERE id=legacy_event;
  IF NOT FOUND THEN RAISE EXCEPTION 'legacy event timing edit was denied'; END IF;
  RESET ROLE;

  -- Simulate that wall time advanced past the pin, without waiting.
  UPDATE private.quiz_edge_event_manifests m
    SET immediate_starts_at=clock_timestamp()-interval '1 hour',
        immediate_ends_at=clock_timestamp()-interval '55 minutes'
    WHERE m.event_id IN (completed_event,cancelled_event);
  SET LOCAL ROLE authenticated;
  UPDATE public.quiz_events SET status='cancelled' WHERE id=cancelled_event;
  IF NOT FOUND THEN RAISE EXCEPTION 'ordinary cancellation failed'; END IF;
  UPDATE public.quiz_events SET status='completed' WHERE id=completed_event;
  IF NOT FOUND THEN RAISE EXCEPTION 'ordinary completion failed'; END IF;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.quiz_events WHERE id=cancelled_event AND status='cancelled')
    OR NOT EXISTS (SELECT 1 FROM public.quiz_events WHERE id=completed_event AND status='completed'
      AND title='Edited title') THEN RAISE EXCEPTION 'terminal lifecycle did not persist'; END IF;
END;
$test$;
ROLLBACK;
