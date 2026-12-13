BEGIN;
DO $test$
DECLARE
  access_role text;
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'oxygen_private.provider_states'::regclass) THEN
    RAISE EXCEPTION 'Provider state RLS is disabled';
  END IF;
  FOREACH access_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF has_column_privilege(access_role, 'oxygen_private.provider_states', 'eligibility_failure_explanation', 'SELECT,INSERT,UPDATE') THEN
      RAISE EXCEPTION 'Role % has direct eligibility_failure_explanation access', access_role;
    END IF;
  END LOOP;
END $test$;

INSERT INTO auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
VALUES
  ('efac0000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'explanation-owner@example.test', 'test', now(), now(), now(), '{}', '{}'),
  ('efac0000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'explanation-worker@example.test', 'test', now(), now(), now(), '{}', '{}');

SELECT set_config('request.jwt.claim.sub', 'efac0000-0000-4000-8000-000000000003', true);
INSERT INTO public.merchants(id, user_id, email, business_name, slug)
VALUES ('efac0000-0000-4000-8000-000000000011', 'efac0000-0000-4000-8000-000000000003', 'explanation-merchant@example.test', 'Explanation fixture', 'oxygen-explanation-rls-fixture');

INSERT INTO public.customers(id, merchant_id, user_id, first_name, last_name, email)
VALUES ('efac0000-0000-4000-8000-000000000021', 'efac0000-0000-4000-8000-000000000011', 'efac0000-0000-4000-8000-000000000001', 'Test', 'Customer', 'explanation-owner@example.test');

INSERT INTO public.orders(id, merchant_id, customer_id, order_number, total, currency, payment_status, payment_method)
VALUES ('efac0000-0000-4000-8000-000000000031', 'efac0000-0000-4000-8000-000000000011', 'efac0000-0000-4000-8000-000000000021', 'OXYGEN-EXPLANATION-RLS', 400000, 'NGN', 'unpaid', 'oxygen');

INSERT INTO public.oxygen_workflows(id, order_id, merchant_id, customer_id, stage, version)
VALUES ('efac0000-0000-4000-8000-000000000041', 'efac0000-0000-4000-8000-000000000031', 'efac0000-0000-4000-8000-000000000011', 'efac0000-0000-4000-8000-000000000021', 'eligibility_required', 0);

INSERT INTO oxygen_private.partner_workers(partner_reference, worker_user_id)
VALUES ('explanation-partner', 'efac0000-0000-4000-8000-000000000003');

INSERT INTO oxygen_private.runtime_bindings(merchant_id, worker_user_id, partner_reference, enabled)
VALUES ('efac0000-0000-4000-8000-000000000011', 'efac0000-0000-4000-8000-000000000003', 'explanation-partner', true);

INSERT INTO oxygen_private.commands(id, workflow_id, expected_version, idempotency_key, channel, command, status)
VALUES ('efac0000-0000-4000-8000-000000000051', 'efac0000-0000-4000-8000-000000000041', 0, 'efac0000-0000-4000-8000-000000000061', 'web', '{"action":"refresh_eligibility"}', 'executing');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'efac0000-0000-4000-8000-000000000003', true);
SELECT public.oxygen_runtime('finish', 'efac0000-0000-4000-8000-000000000051',
  '{"commandId":"efac0000-0000-4000-8000-000000000051","outcome":"succeeded","stage":"eligibility_required","state":{"eligibilityStatus":"failed","eligibilityFailureExplanation":"Bank statement must cover at least 3 months.","validated":true}}');

DO $$ BEGIN
  IF (SELECT public.oxygen_runtime('worker_status', 'efac0000-0000-4000-8000-000000000041', '{"includeEligibilityFailureExplanation":true}')->'state' ? 'eligibilityFailureExplanation') THEN
    RAISE EXCEPTION 'worker_status exposed explanation';
  END IF;
END $$;

SELECT set_config('request.jwt.claim.sub', 'efac0000-0000-4000-8000-000000000001', true);
DO $$ BEGIN
  IF (SELECT public.oxygen_runtime('status', 'efac0000-0000-4000-8000-000000000041')->'state' ? 'eligibilityFailureExplanation') THEN
    RAISE EXCEPTION 'Legacy status exposed explanation';
  END IF;
  IF (SELECT public.oxygen_runtime('status', 'efac0000-0000-4000-8000-000000000041', '{"includeEligibilityFailureExplanation":true}')->'state'->>'eligibilityFailureExplanation')
     IS DISTINCT FROM 'Bank statement must cover at least 3 months.' THEN
    RAISE EXCEPTION 'Opted-in status lost explanation';
  END IF;
END $$;

RESET ROLE;
INSERT INTO oxygen_private.commands(id, workflow_id, expected_version, idempotency_key, channel, command, status)
VALUES ('efac0000-0000-4000-8000-000000000052', 'efac0000-0000-4000-8000-000000000041', 1, 'efac0000-0000-4000-8000-000000000062', 'web', '{"action":"refresh_kyc"}', 'executing');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'efac0000-0000-4000-8000-000000000003', true);
SELECT public.oxygen_runtime('finish', 'efac0000-0000-4000-8000-000000000052',
  '{"commandId":"efac0000-0000-4000-8000-000000000052","outcome":"succeeded","stage":"eligibility_required","state":{"eligibilityStatus":"failed","validated":true}}');

SELECT set_config('request.jwt.claim.sub', 'efac0000-0000-4000-8000-000000000001', true);
DO $$ BEGIN
  IF (SELECT public.oxygen_runtime('status', 'efac0000-0000-4000-8000-000000000041', '{"includeEligibilityFailureExplanation":true}')->'state'->>'eligibilityFailureExplanation')
     IS DISTINCT FROM 'Bank statement must cover at least 3 months.' THEN
    RAISE EXCEPTION 'Unrelated action cleared stored explanation';
  END IF;
END $$;

RESET ROLE;
INSERT INTO oxygen_private.commands(id, workflow_id, expected_version, idempotency_key, channel, command, status)
VALUES ('efac0000-0000-4000-8000-000000000053', 'efac0000-0000-4000-8000-000000000041', 2, 'efac0000-0000-4000-8000-000000000063', 'web', '{"action":"refresh_eligibility"}', 'executing');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'efac0000-0000-4000-8000-000000000003', true);
SELECT public.oxygen_runtime('finish', 'efac0000-0000-4000-8000-000000000053',
  '{"commandId":"efac0000-0000-4000-8000-000000000053","outcome":"succeeded","stage":"eligibility_required","state":{"eligibilityStatus":"pending","validated":true}}');

SELECT set_config('request.jwt.claim.sub', 'efac0000-0000-4000-8000-000000000001', true);
DO $$ BEGIN
  IF (SELECT public.oxygen_runtime('status', 'efac0000-0000-4000-8000-000000000041', '{"includeEligibilityFailureExplanation":true}')->'state' ? 'eligibilityFailureExplanation') THEN
    RAISE EXCEPTION 'Pending refresh kept stale explanation';
  END IF;
END $$;

RESET ROLE;
INSERT INTO oxygen_private.commands(id, workflow_id, expected_version, idempotency_key, channel, command, status)
VALUES ('efac0000-0000-4000-8000-000000000059', 'efac0000-0000-4000-8000-000000000041', 3, 'efac0000-0000-4000-8000-000000000069', 'web', '{"action":"refresh_eligibility"}', 'executing');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'efac0000-0000-4000-8000-000000000003', true);
DO $$
DECLARE invalid jsonb;
BEGIN
  FOREACH invalid IN ARRAY ARRAY[
    '{"eligibilityStatus":"pending","eligibilityFailureExplanation":"Too short"}'::jsonb,
    '{"eligibilityStatus":"failed","eligible":true,"eligibilityFailureExplanation":"Too short"}'::jsonb,
    '{"eligibilityStatus":"failed","eligibilityFailureExplanation":123}'::jsonb,
    '{"eligibilityStatus":"failed","eligibilityFailureExplanation":""}'::jsonb,
    jsonb_build_object('eligibilityStatus', 'failed', 'eligibilityFailureExplanation', repeat('x', 301)),
    jsonb_build_object('eligibilityStatus', 'failed', 'eligibilityFailureExplanation', E'line\nbreak')
  ] LOOP
    BEGIN
      PERFORM public.oxygen_runtime('finish', 'efac0000-0000-4000-8000-000000000059',
        jsonb_build_object('commandId', 'efac0000-0000-4000-8000-000000000059', 'outcome', 'succeeded', 'stage', 'eligibility_required', 'state', invalid));
      RAISE EXCEPTION 'Invalid explanation accepted: %', invalid;
    EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
    END;
  END LOOP;
END $$;

RESET ROLE;
DO $$ BEGIN
  IF (SELECT state ? 'eligibilityFailureExplanation' FROM oxygen_private.provider_states WHERE workflow_id='efac0000-0000-4000-8000-000000000041') THEN
    RAISE EXCEPTION 'Explanation leaked into legacy state JSON';
  END IF;
END $$;
ROLLBACK;
