-- Exercise owner, merchant, environment and terminal-state filters.
BEGIN;
INSERT INTO auth.users(id, aud, role, email)
VALUES
 ('efaf0000-0000-4000-8000-000000000001','authenticated','authenticated','oxygen-home-owner@example.test'),
 ('efaf0000-0000-4000-8000-000000000002','authenticated','authenticated','oxygen-home-other@example.test'),
 ('efaf0000-0000-4000-8000-000000000003','authenticated','authenticated','oxygen-home-merchant@example.test');
SELECT set_config('request.jwt.claim.sub','efaf0000-0000-4000-8000-000000000003',true);
INSERT INTO public.merchants(id,user_id,email,business_name,slug)
VALUES ('efaf0000-0000-4000-8000-000000000011','efaf0000-0000-4000-8000-000000000003','oxygen-home-merchant@example.test','Oxygen Home Test','oxygen-home-resume-fixture');
INSERT INTO public.customers(id,merchant_id,user_id,first_name,last_name,email)
VALUES ('efaf0000-0000-4000-8000-000000000021','efaf0000-0000-4000-8000-000000000011','efaf0000-0000-4000-8000-000000000001','Test','Customer','oxygen-home-owner@example.test');
INSERT INTO public.orders(id,merchant_id,customer_id,order_number,total,currency,payment_status,payment_method,shipping_status)
VALUES ('efaf0000-0000-4000-8000-000000000031','efaf0000-0000-4000-8000-000000000011','efaf0000-0000-4000-8000-000000000021','OXYGEN-HOME-RESUME',350000,'NGN','unpaid','oxygen','pending');
INSERT INTO public.oxygen_workflows(id,order_id,merchant_id,customer_id,environment,stage)
VALUES ('efaf0000-0000-4000-8000-000000000041','efaf0000-0000-4000-8000-000000000031','efaf0000-0000-4000-8000-000000000011','efaf0000-0000-4000-8000-000000000021','production','eligibility_required');
INSERT INTO oxygen_private.commands(id,workflow_id,idempotency_key,expected_version,channel,command,status,completed_at)
VALUES ('efaf0000-0000-4000-8000-000000000051','efaf0000-0000-4000-8000-000000000041','efaf0000-0000-4000-8000-000000000061',0,'mobile','{"action":"refresh_eligibility"}','failed',now()-interval '1 minute');
INSERT INTO oxygen_private.attempt_diagnostics(command_id,workflow_id,diagnostic)
VALUES ('efaf0000-0000-4000-8000-000000000051','efaf0000-0000-4000-8000-000000000041',
 '{"httpStatus":400,"operation":"eligibility","outcome":"rejected","providerMessage":" We have sent the account linking details to link your account to your email. "}');
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','efaf0000-0000-4000-8000-000000000001',true);
DO $$
DECLARE m uuid := 'efaf0000-0000-4000-8000-000000000011';
BEGIN
  IF public.oxygen_home_resume(m,'production') IS DISTINCT FROM
    '{"orderId":"efaf0000-0000-4000-8000-000000000031","needsBankLink":true}'::jsonb
  THEN RAISE EXCEPTION 'Expected same saved order and known bank-link instruction'; END IF;
  IF public.oxygen_home_resume(m,'staging') IS NOT NULL
    OR public.oxygen_home_resume(m,'PRODUCTION') IS NOT NULL
    OR public.oxygen_home_resume(m,NULL) IS NOT NULL
    OR public.oxygen_home_resume('efaf0000-0000-4000-8000-000000000012','production') IS NOT NULL
  THEN RAISE EXCEPTION 'Wrong environment or merchant received an application'; END IF;
  PERFORM set_config('request.jwt.claim.sub','efaf0000-0000-4000-8000-000000000002',true);
  IF public.oxygen_home_resume(m,'production') IS NOT NULL
  THEN RAISE EXCEPTION 'Another customer received an application'; END IF;
END $$;
RESET ROLE;
-- oxygen_finish_failure commits failure completion and its diagnostic together.
-- A newer successful check has no failure diagnostic and clears the older reminder.
INSERT INTO oxygen_private.commands(id,workflow_id,idempotency_key,expected_version,channel,command,status,completed_at)
VALUES ('efaf0000-0000-4000-8000-000000000052','efaf0000-0000-4000-8000-000000000041','efaf0000-0000-4000-8000-000000000062',1,'mobile','{"action":"refresh_eligibility"}','succeeded',now());
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','efaf0000-0000-4000-8000-000000000001',true);
DO $$ BEGIN
  IF public.oxygen_home_resume('efaf0000-0000-4000-8000-000000000011','production') IS DISTINCT FROM
    '{"orderId":"efaf0000-0000-4000-8000-000000000031","needsBankLink":false}'::jsonb
  THEN RAISE EXCEPTION 'New eligibility response should clear stale bank-link instruction'; END IF;
END $$;
RESET ROLE;
UPDATE public.oxygen_workflows SET stage='ready_for_activation'
WHERE id='efaf0000-0000-4000-8000-000000000041';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  IF public.oxygen_home_resume('efaf0000-0000-4000-8000-000000000011','production') IS DISTINCT FROM
    '{"orderId":"efaf0000-0000-4000-8000-000000000031","needsBankLink":false}'::jsonb
  THEN RAISE EXCEPTION 'Unpaid activation-ready order must remain resumable'; END IF;
END $$;
RESET ROLE;
UPDATE public.orders SET payment_status='pending'
WHERE id='efaf0000-0000-4000-8000-000000000031';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  IF public.oxygen_home_resume('efaf0000-0000-4000-8000-000000000011','production') IS DISTINCT FROM
    '{"orderId":"efaf0000-0000-4000-8000-000000000031","needsBankLink":false}'::jsonb
  THEN RAISE EXCEPTION 'Pending Oxygen payment must remain resumable'; END IF;
END $$;
RESET ROLE;
UPDATE public.oxygen_workflows SET stage='reconciliation_required'
WHERE id='efaf0000-0000-4000-8000-000000000041';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  IF public.oxygen_home_resume('efaf0000-0000-4000-8000-000000000011','production') IS DISTINCT FROM
    '{"orderId":"efaf0000-0000-4000-8000-000000000031","needsBankLink":false}'::jsonb
  THEN RAISE EXCEPTION 'Workflow awaiting reconciliation must remain resumable'; END IF;
END $$;
RESET ROLE;
UPDATE public.orders SET cancelled_at=now()
WHERE id='efaf0000-0000-4000-8000-000000000031';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  IF public.oxygen_home_resume('efaf0000-0000-4000-8000-000000000011','production') IS NOT NULL
  THEN RAISE EXCEPTION 'Cancellation timestamp must exclude the order'; END IF;
END $$;
RESET ROLE;
UPDATE public.orders SET cancelled_at=NULL
WHERE id='efaf0000-0000-4000-8000-000000000031';
UPDATE public.orders SET shipping_status='cancelled'
WHERE id='efaf0000-0000-4000-8000-000000000031';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  IF public.oxygen_home_resume('efaf0000-0000-4000-8000-000000000011','production') IS NOT NULL
  THEN RAISE EXCEPTION 'Cancelled order is not resumable'; END IF;
  IF has_function_privilege('anon','public.oxygen_home_resume(uuid,text)','EXECUTE')
  THEN RAISE EXCEPTION 'Anonymous execute granted'; END IF;
END $$;
ROLLBACK;
