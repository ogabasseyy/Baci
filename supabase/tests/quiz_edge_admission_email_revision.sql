BEGIN;
SET LOCAL session_replication_role = replica;

INSERT INTO auth.users (id, email, email_confirmed_at)
VALUES
  ('ad310000-0000-4000-8000-000000000011','email-owner-one@example.invalid',now()),
  ('ad310000-0000-4000-8000-000000000012','email-owner-two@example.invalid',now()),
  ('ad310000-0000-4000-8000-000000000031','quiz.fixture@gmail.com',now()),
  ('ad310000-0000-4000-8000-000000000032','email-other@example.invalid',now());

INSERT INTO public.merchants (id, user_id, email, business_name, slug, payout_currency)
VALUES
  ('ad310000-0000-4000-8000-000000000001','ad310000-0000-4000-8000-000000000011',
    'email-owner-one@example.invalid','Email Fixture One','quiz-email-one','NGN'),
  ('ad310000-0000-4000-8000-000000000002','ad310000-0000-4000-8000-000000000012',
    'email-owner-two@example.invalid','Email Fixture Two','quiz-email-two','NGN');

INSERT INTO public.customers (id, merchant_id, user_id, email, username, date_of_birth)
VALUES
  ('ad310000-0000-4000-8000-000000000021','ad310000-0000-4000-8000-000000000001',
    'ad310000-0000-4000-8000-000000000031','quiz.fixture+checkout@gmail.com','EmailPlayer','1990-01-01'),
  ('ad310000-0000-4000-8000-000000000022','ad310000-0000-4000-8000-000000000002',
    'ad310000-0000-4000-8000-000000000032','email-other@example.invalid','OtherEmailPlayer','1990-01-01');

INSERT INTO public.quiz_events (
  id, merchant_id, slug, title, status, mode, contract_version, rules_version, settings,
  backend_mode, expected_room_count, admission_settlement_version, starts_at, ends_at,
  live_window_seconds, compliance_verified, regulatory_basis, regulatory_jurisdiction,
  regulatory_evidence_ref, edge_admission_enabled, edge_admission_entrant_cap
)
SELECT event_id, merchant_id, slug, 'Email Fixture', 'scheduled', 'live', 2, 'rules',
  '{"prize_product_id":"ad310000-0000-4000-8000-000000000099","prize_product_name":"Test","prize_name":"Test"}',
  'edge_rooms', 1, 'v2_edge_manifest', now()+interval '1 hour', now()+interval '65 minutes',
  300, true, 'free_skill_competition', 'Nigeria', 'Fixture', true, 20
FROM (VALUES
  ('ad310000-0000-4000-8000-000000000041'::uuid,'ad310000-0000-4000-8000-000000000001'::uuid,'quiz-email-one-event'),
  ('ad310000-0000-4000-8000-000000000042'::uuid,'ad310000-0000-4000-8000-000000000002'::uuid,'quiz-email-two-event')
) fixture(event_id, merchant_id, slug);

INSERT INTO private.quiz_edge_event_manifests VALUES
  ('ad310000-0000-4000-8000-000000000041','v2_edge_manifest',ARRAY['room-1']),
  ('ad310000-0000-4000-8000-000000000042','v2_edge_manifest',ARRAY['room-2']);
SET LOCAL session_replication_role = origin;
SET LOCAL request.jwt.claim.sub = 'ad310000-0000-4000-8000-000000000031';
SET LOCAL request.jwt.claim.role = 'authenticated';
SET LOCAL request.jwt.claims = '{"role":"authenticated","sub":"ad310000-0000-4000-8000-000000000031"}';

DO $test$
DECLARE
  player uuid := 'ad310000-0000-4000-8000-000000000021';
  player_user uuid := 'ad310000-0000-4000-8000-000000000031';
  other_user uuid := 'ad310000-0000-4000-8000-000000000032';
  player_event uuid := 'ad310000-0000-4000-8000-000000000041';
  other_event uuid := 'ad310000-0000-4000-8000-000000000042';
  subject jsonb;
  first_revision bigint;
  verified_revision bigint;
  latest_revision bigint;
  snapshot jsonb;
BEGIN
  SET LOCAL ROLE authenticated;
  subject := public.get_quiz_edge_pass_subject_v1(player_event);
  IF subject->>'normalizedEmail' IS DISTINCT FROM 'quizfixture@gmail.com'
    OR subject->'emailIdentityRevision' IS DISTINCT FROM '0'::jsonb
  THEN RAISE EXCEPTION 'verified admission pass did not pin its initial email revision'; END IF;
  RESET ROLE;

  UPDATE auth.users SET email = 'QUIZ.FIXTURE+new@gmail.com' WHERE id = player_user;
  SET LOCAL ROLE quiz_edge_batch_worker;
  IF public.read_quiz_edge_source_control_v2(player_event)->'admissionEmailRevisionByCustomer'
    IS DISTINCT FROM '{}'::jsonb
  THEN RAISE EXCEPTION 'equivalent normalized address invalidated a pass'; END IF;
  RESET ROLE;

  UPDATE auth.users SET email = 'email-corrected@example.invalid', email_confirmed_at = NULL
  WHERE id = player_user;
  SET LOCAL ROLE quiz_edge_batch_worker;
  snapshot := public.read_quiz_edge_source_control_v2(player_event);
  first_revision := (snapshot->'admissionEmailRevisionByCustomer'->>player::text)::bigint;
  IF COALESCE(first_revision, 0) <= 0 OR snapshot->'blockedCustomerKeys' IS DISTINCT FROM '[]'::jsonb
    OR snapshot->'admissionEmailRevisionByCustomer' IS DISTINCT FROM jsonb_build_object(player, first_revision)
    OR public.read_quiz_edge_source_control_v2(other_event)->'admissionEmailRevisionByCustomer'
       IS DISTINCT FROM '{}'::jsonb
  THEN RAISE EXCEPTION 'email correction escaped its admission and merchant scope'; END IF;
  RESET ROLE;

  UPDATE auth.users SET email_confirmed_at = clock_timestamp() WHERE id = player_user;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.get_quiz_edge_pass_subject_v1(player_event);
    RAISE EXCEPTION 'mismatched customer email allowed a replacement pass';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'verified_email_required' THEN RAISE; END IF;
  END;
  RESET ROLE;

  UPDATE public.customers SET email = 'email-corrected@example.invalid' WHERE id = player;
  SET LOCAL ROLE authenticated;
  subject := public.get_quiz_edge_pass_subject_v1(player_event);
  verified_revision := (subject->>'emailIdentityRevision')::bigint;
  IF subject->>'normalizedEmail' IS DISTINCT FROM 'email-corrected@example.invalid'
    OR COALESCE(verified_revision, 0) <= first_revision
  THEN RAISE EXCEPTION 'reverified pass did not bind the latest revision'; END IF;
  RESET ROLE;
  SET LOCAL ROLE quiz_edge_batch_worker;
  IF public.read_quiz_edge_source_control_v2(player_event)->'admissionEmailRevisionByCustomer'
    IS DISTINCT FROM jsonb_build_object(player, verified_revision)
  THEN RAISE EXCEPTION 'source and reverified pass disagree on email revision'; END IF;
  RESET ROLE;

  UPDATE auth.users SET email_confirmed_at = email_confirmed_at + interval '1 second' WHERE id = player_user;
  SET LOCAL ROLE quiz_edge_batch_worker;
  IF public.read_quiz_edge_source_control_v2(player_event)->'admissionEmailRevisionByCustomer'
    IS DISTINCT FROM jsonb_build_object(player, verified_revision)
  THEN RAISE EXCEPTION 'confirmation refresh changed a verified email revision'; END IF;
  RESET ROLE;

  UPDATE public.customers SET user_id = other_user WHERE id = player;
  SELECT revision INTO latest_revision FROM private.quiz_edge_admission_email_epochs WHERE customer_id = player;
  IF COALESCE(latest_revision, 0) <= verified_revision
  THEN RAISE EXCEPTION 'customer relink preserved the old pass revision'; END IF;
  UPDATE private.quiz_edge_admission_email_epochs SET changed_at = now() - interval '9 days'
  WHERE customer_id = player;
  SET LOCAL ROLE quiz_edge_batch_worker;
  IF public.read_quiz_edge_source_control_v2(player_event)->'admissionEmailRevisionByCustomer'
    IS DISTINCT FROM '{}'::jsonb
  THEN RAISE EXCEPTION 'obsolete email revision escaped the recent projection'; END IF;
  RESET ROLE;

  IF has_table_privilege('authenticated', 'private.quiz_edge_admission_email_epochs', 'SELECT')
    OR has_table_privilege('service_role', 'private.quiz_edge_admission_email_epochs', 'SELECT')
    OR has_table_privilege('quiz_edge_batch_worker', 'private.quiz_edge_admission_email_epochs', 'SELECT')
    OR has_sequence_privilege('quiz_edge_batch_worker', 'private.quiz_edge_admission_email_revision', 'USAGE')
    OR has_function_privilege('authenticated', 'public.read_quiz_edge_source_control_v2(uuid)', 'EXECUTE')
    OR has_function_privilege('service_role', 'public.read_quiz_edge_source_control_v2(uuid)', 'EXECUTE')
  THEN RAISE EXCEPTION 'email revisions escaped their scoped Worker RPC'; END IF;
END;
$test$;

ROLLBACK;
