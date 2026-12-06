BEGIN;
SET LOCAL TIME ZONE 'Africa/Lagos';
SET LOCAL session_replication_role = replica;

INSERT INTO auth.users (id, email) VALUES
  ('ce310000-0000-4000-8000-000000000001', 'quiz-schedule-owner@example.invalid'),
  ('ce310000-0000-4000-8000-000000000002', 'quiz-schedule-outsider@example.invalid');
INSERT INTO public.merchants (id, user_id, email, business_name, slug, payout_currency) VALUES
  ('ce310000-0000-4000-8000-000000000011', 'ce310000-0000-4000-8000-000000000001',
   'quiz-schedule-owner@example.invalid', 'Quiz Schedule', 'quiz-schedule-fixture', 'NGN'),
  ('ce310000-0000-4000-8000-000000000012', 'ce310000-0000-4000-8000-000000000002',
   'quiz-schedule-outsider@example.invalid', 'Other Shop', 'quiz-schedule-other-fixture', 'NGN');

INSERT INTO public.quiz_events (
  id, merchant_id, slug, title, mode, status, contract_version, starts_at, ends_at,
  rules_version, question_count, time_per_question_seconds, maximum_play_seconds,
  live_window_seconds, max_attempts, time_zone, compliance_verified, regulatory_basis,
  regulatory_jurisdiction, regulatory_evidence_ref, settings
)
SELECT
  fixture.id::uuid, fixture.merchant_id::uuid, fixture.slug, fixture.title, fixture.mode, 'active', fixture.contract_version,
  pg_catalog.now() + fixture.delta, pg_catalog.now() + fixture.delta + CASE WHEN fixture.mode = 'live' THEN interval '2 minutes' ELSE interval '15 minutes' END,
  'live-v1', 1, 10, 10, CASE WHEN fixture.mode = 'live' THEN 120 ELSE 900 END, 1, 'Africa/Lagos', fixture.approved, 'free_skill_competition',
  'Nigeria', 'synthetic-private-evidence',
  '{"prize_name":"Device","prize_product_id":"ce310000-0000-4000-8000-000000000101","prize_product_name":"Device",
    "prize_product_condition":"new","private_setting":"synthetic-private-setting"}'::jsonb
FROM (VALUES
  ('ce310000-0000-4000-8000-000000000021','ce310000-0000-4000-8000-000000000011','older','Older approved','live',interval '-30 minutes',true,2),
  ('ce310000-0000-4000-8000-000000000022','ce310000-0000-4000-8000-000000000011','newer','Newer approved','live',interval '-1 minute',true,2),
  ('ce310000-0000-4000-8000-000000000023','ce310000-0000-4000-8000-000000000011','private-test','Private tester quiz','test',interval '-1 minute',false,2),
  ('ce310000-0000-4000-8000-000000000024','ce310000-0000-4000-8000-000000000011','unapproved','Legacy unapproved','live',interval '-1 minute',false,1),
  ('ce310000-0000-4000-8000-000000000025','ce310000-0000-4000-8000-000000000012','other-merchant','Other merchant','live',interval '-1 minute',true,2)
) AS fixture(id, merchant_id, slug, title, mode, delta, approved, contract_version);

UPDATE public.quiz_events
SET backend_mode = 'edge_rooms',
    edge_admission_enabled = true,
    edge_admission_entrant_cap = 1,
    time_zone = 'America/New_York'
WHERE id = 'ce310000-0000-4000-8000-000000000022';

SET LOCAL session_replication_role = origin;

DO $test$
DECLARE
  merchant uuid := 'ce310000-0000-4000-8000-000000000011';
  other_merchant uuid := 'ce310000-0000-4000-8000-000000000012';
  response jsonb;
BEGIN
  IF has_function_privilege('anon', 'public.get_merchant_quiz_edge_schedule_v2(uuid)', 'EXECUTE')
    OR has_function_privilege('service_role', 'public.get_merchant_quiz_edge_schedule_v2(uuid)', 'EXECUTE')
    OR EXISTS (
      SELECT 1
      FROM unnest(ARRAY['compliance_verified', 'regulatory_basis', 'regulatory_jurisdiction', 'regulatory_evidence_ref']) AS protected(column_name)
      WHERE has_column_privilege('authenticated', 'public.quiz_events', column_name, 'SELECT')
    )
  THEN
    RAISE EXCEPTION 'unexpected merchant schedule grants';
  END IF;
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', 'ce310000-0000-4000-8000-000000000001', true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.get_merchant_quiz_edge_schedule_v2(other_merchant);
    RAISE EXCEPTION 'owner read another merchant schedule';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.get_merchant_quiz_edge_schedule_v2('ce310000-0000-4000-8000-000000000099');
    RAISE EXCEPTION 'unknown merchant read returned a distinguishing response';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  response := public.get_merchant_quiz_edge_schedule_v2(merchant);
  IF response->>'merchantSlug' IS DISTINCT FROM 'quiz-schedule-fixture'
    OR response->'hasActiveTestEvents' IS DISTINCT FROM 'true'::jsonb
    OR jsonb_array_length(response->'events') IS DISTINCT FROM 2
    OR response#>>'{events,0,title}' IS DISTINCT FROM 'Newer approved'
    OR response#>>'{events,1,title}' IS DISTINCT FROM 'Older approved'
    OR response#>>'{events,1,status}' IS DISTINCT FROM 'finalizing'
    OR response#>>'{events,0,backendMode}' IS DISTINCT FROM 'edge_rooms'
    OR response#>'{events,0,edgeAdmissionEnabled}' IS DISTINCT FROM 'true'::jsonb
    OR response#>>'{events,0,timeZone}' IS DISTINCT FROM 'America/New_York'
    OR (response#>>'{events,0,startsAt}')::timestamptz IS DISTINCT FROM (now() - interval '1 minute')
    OR (response#>>'{events,0,endsAt}')::timestamptz IS DISTINCT FROM (now() + interval '1 minute')
    OR response#>>'{events,1,backendMode}' IS DISTINCT FROM 'postgres'
    OR response#>>'{events,1,timeZone}' IS DISTINCT FROM 'Africa/Lagos'
    OR (response->'events'->1) ? 'edgeAdmissionEnabled'
    OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(response->'events') AS event(value)
      WHERE value ?| ARRAY[
        'settings', 'compliance_verified', 'complianceVerified',
        'regulatory_basis', 'regulatoryBasis', 'regulatory_jurisdiction', 'regulatoryJurisdiction',
        'regulatory_evidence_ref', 'regulatoryEvidenceRef'
      ]
    )
    OR response::text LIKE '%synthetic-private%'
  THEN
    RAISE EXCEPTION 'merchant schedule disclosed or omitted a field: %', response;
  END IF;
  RESET ROLE;
END;
$test$;

ROLLBACK;
