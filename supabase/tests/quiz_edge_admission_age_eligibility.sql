BEGIN;
SET LOCAL session_replication_role = replica;

INSERT INTO auth.users (id, email)
VALUES
  ('ad300000-0000-4000-8000-000000000011','merchant-one@example.invalid'),
  ('ad300000-0000-4000-8000-000000000012','merchant-two@example.invalid'),
  ('ad300000-0000-4000-8000-000000000031','adult@example.invalid'),
  ('ad300000-0000-4000-8000-000000000032','other-adult@example.invalid'),
  ('ad300000-0000-4000-8000-000000000033','never-adult@example.invalid');

INSERT INTO public.merchants (id, user_id, email, business_name, slug, payout_currency)
VALUES
  ('ad300000-0000-4000-8000-000000000001','ad300000-0000-4000-8000-000000000011',
   'merchant-one@example.invalid','Age Fixture One','quiz-age-one','NGN'),
  ('ad300000-0000-4000-8000-000000000002','ad300000-0000-4000-8000-000000000012',
   'merchant-two@example.invalid','Age Fixture Two','quiz-age-two','NGN');

INSERT INTO public.customers (id, merchant_id, user_id, email, date_of_birth)
VALUES
  ('ad300000-0000-4000-8000-000000000021','ad300000-0000-4000-8000-000000000001',
   'ad300000-0000-4000-8000-000000000031','adult@example.invalid','1990-01-01'),
  ('ad300000-0000-4000-8000-000000000022','ad300000-0000-4000-8000-000000000002',
   'ad300000-0000-4000-8000-000000000032','other-adult@example.invalid','1990-01-01'),
  ('ad300000-0000-4000-8000-000000000023','ad300000-0000-4000-8000-000000000001',
   'ad300000-0000-4000-8000-000000000033','never-adult@example.invalid',NULL);

INSERT INTO public.quiz_events (
  id, merchant_id, slug, title, status, mode, contract_version, rules_version,
  backend_mode, expected_room_count, admission_settlement_version,
  starts_at, ends_at, live_window_seconds, compliance_verified, regulatory_basis,
  regulatory_jurisdiction, regulatory_evidence_ref, edge_admission_enabled, edge_admission_entrant_cap
)
VALUES
  ('ad300000-0000-4000-8000-000000000041','ad300000-0000-4000-8000-000000000001',
   'age-event-one','Age Event One','scheduled','live',2,'rules','edge_rooms',1,'v2_edge_manifest',
   now()+interval '1 hour',now()+interval '65 minutes',300,true,'free_skill_competition',
   'Nigeria','Fixture',true,20),
  ('ad300000-0000-4000-8000-000000000042','ad300000-0000-4000-8000-000000000002',
   'age-event-two','Age Event Two','scheduled','live',2,'rules','edge_rooms',1,'v2_edge_manifest',
   now()+interval '1 hour',now()+interval '65 minutes',300,true,'free_skill_competition',
   'Nigeria','Fixture',true,20);

INSERT INTO private.quiz_edge_event_manifests VALUES
  ('ad300000-0000-4000-8000-000000000041','v2_edge_manifest',ARRAY['room-1']),
  ('ad300000-0000-4000-8000-000000000042','v2_edge_manifest',ARRAY['room-2']);
SET LOCAL session_replication_role = origin;

DO $test$
DECLARE
  first_event uuid := 'ad300000-0000-4000-8000-000000000041';
  other_event uuid := 'ad300000-0000-4000-8000-000000000042';
  player uuid := 'ad300000-0000-4000-8000-000000000021';
  never_eligible uuid := 'ad300000-0000-4000-8000-000000000023';
  snapshot jsonb;
BEGIN
  UPDATE public.customers SET date_of_birth = (CURRENT_DATE - interval '17 years')::date
  WHERE id IN (player, never_eligible);

  SET LOCAL ROLE quiz_edge_batch_worker;
  snapshot := public.read_quiz_edge_source_control_v2(first_event);
  IF snapshot->'admissionAgeBlockedCustomerIds' IS DISTINCT FROM jsonb_build_array(player)
    OR snapshot->'blockedCustomerKeys' IS DISTINCT FROM '[]'::jsonb
    OR public.read_quiz_edge_source_control_v2(other_event)->'admissionAgeBlockedCustomerIds' IS DISTINCT FROM '[]'::jsonb
  THEN RAISE EXCEPTION 'corrected age is not restricted to exact cached admission scope'; END IF;
  RESET ROLE;

  -- Advancing the UTC day does not trigger a profile write. Simulate the
  -- birthday by changing the fixture DOB while leaving its age marker intact.
  SET LOCAL session_replication_role = replica;
  UPDATE public.customers
  SET date_of_birth = ((statement_timestamp() AT TIME ZONE 'UTC')::date - interval '18 years')::date
  WHERE id = player;
  SET LOCAL session_replication_role = origin;
  IF NOT EXISTS (SELECT 1 FROM private.quiz_edge_admission_age_blocks WHERE customer_id = player)
  THEN RAISE EXCEPTION 'birthday fixture did not retain the correction marker'; END IF;
  SET LOCAL ROLE quiz_edge_batch_worker;
  IF public.read_quiz_edge_source_control_v2(first_event)->'admissionAgeBlockedCustomerIds'
    IS DISTINCT FROM '[]'::jsonb
  THEN RAISE EXCEPTION 'recent correction marker still blocked an eligible birthday'; END IF;
  RESET ROLE;

  UPDATE public.customers SET date_of_birth = NULL WHERE id = player;
  SET LOCAL ROLE quiz_edge_batch_worker;
  IF public.read_quiz_edge_source_control_v2(first_event)->'admissionAgeBlockedCustomerIds'
    IS DISTINCT FROM jsonb_build_array(player)
  THEN RAISE EXCEPTION 'missing DOB renewed stale adult admission'; END IF;
  RESET ROLE;

  -- The pass can remain valid after seven days because signing happens after
  -- the origin subject read and the Worker tolerates up to 30 seconds of skew.
  UPDATE private.quiz_edge_admission_age_blocks
  SET blocked_at = statement_timestamp() - interval '7 days 30 seconds'
  WHERE customer_id = player;
  SET LOCAL ROLE quiz_edge_batch_worker;
  IF public.read_quiz_edge_source_control_v2(first_event)->'admissionAgeBlockedCustomerIds'
    IS DISTINCT FROM jsonb_build_array(player)
  THEN RAISE EXCEPTION 'age marker expired while a cached pass could still be valid'; END IF;
  RESET ROLE;

  UPDATE private.quiz_edge_admission_age_blocks
  SET blocked_at = statement_timestamp() - interval '8 days 1 second'
  WHERE customer_id = player;
  SET LOCAL ROLE quiz_edge_batch_worker;
  IF public.read_quiz_edge_source_control_v2(first_event)->'admissionAgeBlockedCustomerIds' IS DISTINCT FROM '[]'::jsonb
  THEN RAISE EXCEPTION 'obsolete marker remained beyond the pass window'; END IF;
  RESET ROLE;

  UPDATE public.customers SET date_of_birth = '1990-01-01' WHERE id = player;
  UPDATE public.customers SET date_of_birth = NULL WHERE id = player;
  SET LOCAL ROLE quiz_edge_batch_worker;
  IF public.read_quiz_edge_source_control_v2(first_event)->'admissionAgeBlockedCustomerIds'
    IS DISTINCT FROM jsonb_build_array(player)
  THEN RAISE EXCEPTION 'removed DOB did not invalidate recent cached admission'; END IF;
  RESET ROLE;

  UPDATE public.customers SET date_of_birth = '1990-01-01' WHERE id = player;
  SET LOCAL ROLE quiz_edge_batch_worker;
  IF public.read_quiz_edge_source_control_v2(first_event)->'admissionAgeBlockedCustomerIds' IS DISTINCT FROM '[]'::jsonb
  THEN RAISE EXCEPTION 'verified corrected adult remained blocked'; END IF;
  RESET ROLE;

  IF has_table_privilege('authenticated', 'private.quiz_edge_admission_age_blocks', 'SELECT')
    OR has_table_privilege('quiz_edge_batch_worker', 'private.quiz_edge_admission_age_blocks', 'SELECT')
    OR has_function_privilege('service_role', 'public.read_quiz_edge_source_control_v2(uuid)', 'EXECUTE')
  THEN RAISE EXCEPTION 'age markers escaped their scoped Worker RPC'; END IF;
END;
$test$;

ROLLBACK;
