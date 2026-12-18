-- Execute in a disposable migration test database.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL session_replication_role=replica;
INSERT INTO auth.users(id,email,email_confirmed_at) VALUES
 ('ad200000-0000-4000-8000-000000000001','quiz.fixture@gmail.com',now());
INSERT INTO public.merchants(id,user_id,email,business_name,slug,payout_currency) VALUES
 ('ad200000-0000-4000-8000-000000000003','ad200000-0000-4000-8000-000000000001',
  'quiz.fixture@gmail.com','Quiz Pass Fixture','quiz-pass-fixture','NGN');
INSERT INTO public.customers(id,merchant_id,user_id,email,username,date_of_birth) VALUES
 ('ad200000-0000-4000-8000-000000000002','ad200000-0000-4000-8000-000000000003','ad200000-0000-4000-8000-000000000001','quiz.fixture+tag@gmail.com','Player','1990-01-01');
INSERT INTO public.quiz_events(id,merchant_id,slug,title,status,starts_at,ends_at,live_window_seconds,compliance_verified,
mode,contract_version,rules_version,finalization_state,claim_window_seconds,regulatory_basis,regulatory_jurisdiction,
regulatory_evidence_ref,settings,backend_mode,expected_room_count,max_attempts,admission_settlement_version,
edge_admission_enabled,edge_admission_entrant_cap)
VALUES ('ad200000-0000-4000-8000-000000000004','ad200000-0000-4000-8000-000000000003','pass-fixture','Pass fixture','scheduled',
transaction_timestamp()+interval '1 hour',transaction_timestamp()+interval '1 hour 3720 seconds',3720,true,
'live',2,'rules-v1','pending',60,'free_skill_competition','Nigeria','fixture',
'{"prize_product_id":"ad200000-0000-4000-8000-000000000005","prize_product_name":"Test","prize_name":"Test"}',
'edge_rooms',2,1,'v2_edge_manifest',true,20);
INSERT INTO private.quiz_edge_event_manifests(event_id,admission_settlement_version,expected_room_ids)
VALUES ('ad200000-0000-4000-8000-000000000004','v2_edge_manifest',ARRAY['r0','r1']);
SET LOCAL session_replication_role=origin;
SELECT set_config('request.jwt.claims','{"sub":"ad200000-0000-4000-8000-000000000001","role":"authenticated"}',true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE v jsonb;
BEGIN
 IF NOT has_function_privilege('authenticated','public.get_quiz_edge_pass_subject_v1(uuid)','EXECUTE')
   OR has_function_privilege('anon','public.get_quiz_edge_pass_subject_v1(uuid)','EXECUTE')
   OR has_function_privilege('service_role','public.get_quiz_edge_pass_subject_v1(uuid)','EXECUTE')
   OR has_function_privilege('quiz_edge_batch_worker','public.get_quiz_edge_pass_subject_v1(uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'player pass projection must be restricted to authenticated players'; END IF;
 v:=public.get_quiz_edge_pass_subject_v1('ad200000-0000-4000-8000-000000000004');
 IF v->>'normalizedEmail' IS DISTINCT FROM 'quizfixture@gmail.com' OR v->>'customerId' IS DISTINCT FROM 'ad200000-0000-4000-8000-000000000002'
 OR v->>'roomId' IS DISTINCT FROM (ARRAY['r0','r1'])[(v->>'roomIndex')::int+1] THEN RAISE EXCEPTION 'incorrect pass projection'; END IF;
 IF public.get_quiz_edge_pass_subject_v1('ad200000-0000-4000-8000-000000000005') IS NOT NULL THEN RAISE EXCEPTION 'unmanifested pass'; END IF;
END $$;
RESET ROLE;
UPDATE auth.users SET email_confirmed_at=NULL WHERE id='ad200000-0000-4000-8000-000000000001';
SET LOCAL ROLE authenticated;
DO $$
BEGIN
 PERFORM public.get_quiz_edge_pass_subject_v1('ad200000-0000-4000-8000-000000000004');
 RAISE EXCEPTION 'unconfirmed email accepted';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
RESET ROLE;
DO $$
BEGIN
 INSERT INTO public.quiz_event_admissions(event_id) VALUES('ad200000-0000-4000-8000-000000000004');
 RAISE EXCEPTION 'duplicate ledger allowed';
EXCEPTION WHEN SQLSTATE 'QZ062' THEN NULL;
END $$;
ROLLBACK;
