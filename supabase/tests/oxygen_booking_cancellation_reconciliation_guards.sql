-- Worker reconciliation & monotonic state guards for Oxygen booking cancellation:
-- 1. Exhausting reconciliation_required job retires executing command to indeterminate.
-- 2. Funded finish persists reconciliation_review + audit event BEFORE flag_paid_booking runs (idempotent).
-- 3. Stage-trigger already-exhausted job still allows finish to retire executing command.
-- 4. Stale refresh_details completion cannot overwrite paymentComplete or reconciliation_required.
-- 5. Monotonic setupComplete merge derives matching ready_for_activation stage without cross-booking bleed.
BEGIN;
SET LOCAL search_path = pg_catalog, public, extensions;

INSERT INTO auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) VALUES
  ('c3000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'oxg-worker@example.test', 'test', now(), now(), now(), '{}', '{}'),
  ('c3000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'oxg-buyer@example.test', 'test', now(), now(), now(), '{}', '{}');

SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);

INSERT INTO public.merchants (id, user_id, email, business_name, slug, payout_currency)
VALUES ('c3000000-0000-4000-8000-000000000011', 'c3000000-0000-4000-8000-000000000001', 'oxg-merch@example.test', 'Oxg Store', 'oxg-store', 'NGN');

INSERT INTO public.customers (id, merchant_id, user_id, email, full_name) VALUES
  ('c3000000-0000-4000-8000-000000000021', 'c3000000-0000-4000-8000-000000000011', 'c3000000-0000-4000-8000-000000000002', 'oxg-buyer@example.test', 'Oxg Buyer'),
  ('c3000000-0000-4000-8000-000000000022', 'c3000000-0000-4000-8000-000000000011', NULL, 'oxg-guest@example.test', 'Oxg Guest');

INSERT INTO oxygen_private.partner_workers (partner_reference, worker_user_id)
VALUES ('oxg-partner', 'c3000000-0000-4000-8000-000000000001');

INSERT INTO oxygen_private.runtime_bindings (merchant_id, worker_user_id, partner_reference, merchant_reference, environment, enabled)
VALUES ('c3000000-0000-4000-8000-000000000011', 'c3000000-0000-4000-8000-000000000001', 'oxg-partner', 'oxg-merch-ref', 'production', true);

INSERT INTO public.orders (
  id, merchant_id, customer_id, customer_email, order_number, total, amount_paid, currency, payment_status, payment_method, shipping_status, tracking_token
) VALUES
  ('c3000000-0000-4000-8000-000000000101', 'c3000000-0000-4000-8000-000000000011', 'c3000000-0000-4000-8000-000000000021', 'oxg-buyer@example.test', 'OXG-101', 100000, 0, 'NGN', 'unpaid', 'oxygen', 'pending', 'oxg-tok-101'),
  ('c3000000-0000-4000-8000-000000000102', 'c3000000-0000-4000-8000-000000000011', 'c3000000-0000-4000-8000-000000000022', 'oxg-guest@example.test', 'OXG-102', 100000, 0, 'NGN', 'unpaid', 'oxygen', 'pending', 'oxg-tok-102'),
  ('c3000000-0000-4000-8000-000000000103', 'c3000000-0000-4000-8000-000000000011', 'c3000000-0000-4000-8000-000000000021', 'oxg-buyer@example.test', 'OXG-103', 100000, 0, 'NGN', 'unpaid', 'oxygen', 'pending', 'oxg-tok-103'),
  ('c3000000-0000-4000-8000-000000000104', 'c3000000-0000-4000-8000-000000000011', 'c3000000-0000-4000-8000-000000000022', 'oxg-guest@example.test', 'OXG-104', 100000, 0, 'NGN', 'unpaid', 'oxygen', 'pending', 'oxg-tok-104'),
  ('c3000000-0000-4000-8000-000000000105', 'c3000000-0000-4000-8000-000000000011', 'c3000000-0000-4000-8000-000000000021', 'oxg-buyer@example.test', 'OXG-105', 100000, 0, 'NGN', 'unpaid', 'oxygen', 'pending', 'oxg-tok-105'),
  ('c3000000-0000-4000-8000-000000000106', 'c3000000-0000-4000-8000-000000000011', 'c3000000-0000-4000-8000-000000000021', 'oxg-buyer@example.test', 'OXG-106', 100000, 0, 'NGN', 'unpaid', 'oxygen', 'pending', 'oxg-tok-106'),
  ('c3000000-0000-4000-8000-000000000107', 'c3000000-0000-4000-8000-000000000011', 'c3000000-0000-4000-8000-000000000021', 'oxg-buyer@example.test', 'OXG-107', 100000, 0, 'NGN', 'unpaid', 'oxygen', 'pending', 'oxg-tok-107');

INSERT INTO public.oxygen_workflows (id, order_id, merchant_id, customer_id, created_channel, environment, stage, version) VALUES
  ('c3000000-0000-4000-8000-000000000301', 'c3000000-0000-4000-8000-000000000101', 'c3000000-0000-4000-8000-000000000011', 'c3000000-0000-4000-8000-000000000021', 'web', 'production', 'booked', 1),
  ('c3000000-0000-4000-8000-000000000302', 'c3000000-0000-4000-8000-000000000102', 'c3000000-0000-4000-8000-000000000011', 'c3000000-0000-4000-8000-000000000022', 'web', 'production', 'approval_required', 1),
  ('c3000000-0000-4000-8000-000000000303', 'c3000000-0000-4000-8000-000000000103', 'c3000000-0000-4000-8000-000000000011', 'c3000000-0000-4000-8000-000000000021', 'web', 'production', 'booked', 1),
  ('c3000000-0000-4000-8000-000000000304', 'c3000000-0000-4000-8000-000000000104', 'c3000000-0000-4000-8000-000000000011', 'c3000000-0000-4000-8000-000000000022', 'web', 'production', 'booked', 2),
  ('c3000000-0000-4000-8000-000000000305', 'c3000000-0000-4000-8000-000000000105', 'c3000000-0000-4000-8000-000000000011', 'c3000000-0000-4000-8000-000000000021', 'web', 'production', 'payment_required', 1),
  ('c3000000-0000-4000-8000-000000000306', 'c3000000-0000-4000-8000-000000000106', 'c3000000-0000-4000-8000-000000000011', 'c3000000-0000-4000-8000-000000000021', 'web', 'production', 'payment_required', 1),
  ('c3000000-0000-4000-8000-000000000307', 'c3000000-0000-4000-8000-000000000107', 'c3000000-0000-4000-8000-000000000011', 'c3000000-0000-4000-8000-000000000021', 'web', 'production', 'booked', 1);

INSERT INTO oxygen_private.provider_states (workflow_id, state) VALUES
  ('c3000000-0000-4000-8000-000000000301', '{"bookingReference":"c3000000-0000-4000-8000-000000000901","booking":{"loan_reference":"c3000000-0000-4000-8000-000000000901"}}'::jsonb),
  ('c3000000-0000-4000-8000-000000000302', '{"bookingReference":"c3000000-0000-4000-8000-000000000902","booking":{"loan_reference":"c3000000-0000-4000-8000-000000000902"}}'::jsonb),
  ('c3000000-0000-4000-8000-000000000303', '{"bookingReference":"c3000000-0000-4000-8000-000000000903","booking":{"loan_reference":"c3000000-0000-4000-8000-000000000903"}}'::jsonb),
  ('c3000000-0000-4000-8000-000000000304', '{"bookingReference":"c3000000-0000-4000-8000-000000000904","booking":{"loan_reference":"c3000000-0000-4000-8000-000000000904"}}'::jsonb),
  ('c3000000-0000-4000-8000-000000000305', '{"bookingReference":"c3000000-0000-4000-8000-000000000905","paymentComplete":false,"setupComplete":true}'::jsonb),
  ('c3000000-0000-4000-8000-000000000306', '{"bookingReference":"c3000000-0000-4000-8000-000000000906","paymentComplete":true,"setupComplete":true}'::jsonb),
  ('c3000000-0000-4000-8000-000000000307', '{"bookingReference":"c3000000-0000-4000-8000-000000000907","booking":{"loan_reference":"c3000000-0000-4000-8000-000000000907"}}'::jsonb);

-- 1. Exhausting reconciliation_required job transitions executing command to indeterminate.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
SELECT public.oxygen_booking_cancellation_background(
  'record_precheck', 'oxg-partner', 'production',
  '{"workflowId":"c3000000-0000-4000-8000-000000000303","workflowVersion":1,"bookingReference":"c3000000-0000-4000-8000-000000000903"}'::jsonb
);
SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000002', true);
SELECT public.cancel_order_as_customer('c3000000-0000-4000-8000-000000000103', 'Command cleanup cancel');

SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
DO $$
DECLARE v_claim jsonb; v_cmd uuid;
BEGIN
  v_claim := public.oxygen_booking_cancellation_background('claim', 'oxg-partner', 'production', '{}'::jsonb);
  IF v_claim IS NULL OR (v_claim->>'workflowId')::uuid <> 'c3000000-0000-4000-8000-000000000303'::uuid THEN
    RAISE EXCEPTION 'Expected claim of 0303, got %', v_claim;
  END IF;
  v_cmd := (v_claim->>'commandId')::uuid;
  PERFORM public.oxygen_runtime('claim', v_cmd, jsonb_build_object('commandId', v_cmd));
  PERFORM public.oxygen_booking_cancellation_background(
    'finish', 'oxg-partner', 'production',
    '{"workflowId":"c3000000-0000-4000-8000-000000000303","outcome":"failed","reconciliationRequired":true,"error":"failure RPC timed out"}'::jsonb
  );
END $$;
RESET ROLE;
DO $$
DECLARE v_cmd_status text; v_stage text;
BEGIN
  SELECT status INTO v_cmd_status FROM oxygen_private.commands WHERE workflow_id = 'c3000000-0000-4000-8000-000000000303' AND command->>'action' = 'cancel_booking';
  SELECT stage INTO v_stage FROM public.oxygen_workflows WHERE id = 'c3000000-0000-4000-8000-000000000303';
  IF v_cmd_status IS DISTINCT FROM 'indeterminate' OR v_stage IS DISTINCT FROM 'reconciliation_required' THEN
    RAISE EXCEPTION 'Expected retired command & reconciliation_required on 0303: cmd=%, stage=%', v_cmd_status, v_stage;
  END IF;
END $$;

-- 2. Funded finish persists reconciliation_review + audit BEFORE flag_paid_booking runs (idempotent).
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
SELECT public.oxygen_booking_cancellation_background(
  'record_precheck', 'oxg-partner', 'production',
  '{"workflowId":"c3000000-0000-4000-8000-000000000302","workflowVersion":1,"bookingReference":"c3000000-0000-4000-8000-000000000902"}'::jsonb
);
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.sub', '', true);
SELECT public.cancel_storefront_order_as_guest('c3000000-0000-4000-8000-000000000102', 'oxg-tok-102', 'Guest funded race');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
DO $$
DECLARE v_claim jsonb; v_cmd uuid;
BEGIN
  v_claim := public.oxygen_booking_cancellation_background('claim', 'oxg-partner', 'production', '{}'::jsonb);
  IF v_claim IS NULL OR (v_claim->>'workflowId')::uuid <> 'c3000000-0000-4000-8000-000000000302'::uuid THEN
    RAISE EXCEPTION 'Expected claim of 0302, got %', v_claim;
  END IF;
  v_cmd := (v_claim->>'commandId')::uuid;
  PERFORM public.oxygen_runtime('claim', v_cmd, jsonb_build_object('commandId', v_cmd));
  PERFORM public.oxygen_booking_cancellation_background(
    'finish', 'oxg-partner', 'production',
    '{"workflowId":"c3000000-0000-4000-8000-000000000302","outcome":"failed","reconciliationRequired":true,"funded":true,"setupComplete":true,"error":"funded race"}'::jsonb
  );
END $$;
RESET ROLE;
DO $$
DECLARE v_review_count integer; v_audit_count integer; v_stage text;
BEGIN
  SELECT count(*) INTO v_review_count FROM public.reconciliation_review WHERE order_id = 'c3000000-0000-4000-8000-000000000102' AND issue_type = 'payment_received_after_cancellation' AND resolved_at IS NULL;
  SELECT count(*) INTO v_audit_count FROM public.order_audit_events WHERE order_id = 'c3000000-0000-4000-8000-000000000102' AND change_category = 'internal' AND metadata->>'operation' = 'oxygen_funded_booking_after_cancellation';
  SELECT stage INTO v_stage FROM public.oxygen_workflows WHERE id = 'c3000000-0000-4000-8000-000000000302';
  IF v_review_count IS DISTINCT FROM 1 OR v_audit_count IS DISTINCT FROM 1 OR v_stage IS DISTINCT FROM 'reconciliation_required' THEN
    RAISE EXCEPTION 'finish(funded:true) must persist review + audit before flag_paid_booking: reviews=%, audits=%, stage=%', v_review_count, v_audit_count, v_stage;
  END IF;
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
SELECT public.oxygen_booking_cancellation_background('flag_paid_booking', 'oxg-partner', 'production', '{"workflowId":"c3000000-0000-4000-8000-000000000302","setupComplete":true}'::jsonb);
SELECT public.oxygen_booking_cancellation_background('flag_paid_booking', 'oxg-partner', 'production', '{"workflowId":"c3000000-0000-4000-8000-000000000302","setupComplete":true}'::jsonb);
RESET ROLE;
DO $$
DECLARE v_review_count integer; v_audit_count integer;
BEGIN
  SELECT count(*) INTO v_review_count FROM public.reconciliation_review WHERE order_id = 'c3000000-0000-4000-8000-000000000102' AND issue_type = 'payment_received_after_cancellation' AND resolved_at IS NULL;
  SELECT count(*) INTO v_audit_count FROM public.order_audit_events WHERE order_id = 'c3000000-0000-4000-8000-000000000102' AND change_category = 'internal' AND metadata->>'operation' = 'oxygen_funded_booking_after_cancellation';
  IF v_review_count IS DISTINCT FROM 1 OR v_audit_count IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'flag_paid_booking follow-up must stay idempotent: reviews=%, audits=%', v_review_count, v_audit_count;
  END IF;
END $$;

-- 3. Stage-trigger already-exhausted job still allows finish to retire executing command on 0301.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
SELECT public.oxygen_booking_cancellation_background('record_precheck', 'oxg-partner', 'production', '{"workflowId":"c3000000-0000-4000-8000-000000000301","workflowVersion":1,"bookingReference":"c3000000-0000-4000-8000-000000000901"}'::jsonb);
SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000002', true);
SELECT public.cancel_order_as_customer('c3000000-0000-4000-8000-000000000101', 'Exhausted job race');
SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
DO $$
DECLARE v_claim jsonb; v_cmd uuid;
BEGIN
  v_claim := public.oxygen_booking_cancellation_background('claim', 'oxg-partner', 'production', '{}'::jsonb);
  v_cmd := (v_claim->>'commandId')::uuid;
  PERFORM public.oxygen_runtime('claim', v_cmd, jsonb_build_object('commandId', v_cmd));
  PERFORM public.oxygen_booking_cancellation_background('flag_paid_booking', 'oxg-partner', 'production', '{"workflowId":"c3000000-0000-4000-8000-000000000301","setupComplete":true}'::jsonb);
END $$;
RESET ROLE;
DO $$
DECLARE v_job_status text;
BEGIN
  SELECT status INTO v_job_status FROM oxygen_private.booking_cancellation_jobs WHERE workflow_id = 'c3000000-0000-4000-8000-000000000301';
  IF v_job_status IS DISTINCT FROM 'exhausted' THEN
    RAISE EXCEPTION 'Expected stage trigger to exhaust 0301 job before finish, got %', v_job_status;
  END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
DO $$
DECLARE v_finish jsonb;
BEGIN
  v_finish := public.oxygen_booking_cancellation_background('finish', 'oxg-partner', 'production', '{"workflowId":"c3000000-0000-4000-8000-000000000301","outcome":"failed","reconciliationRequired":true,"funded":true,"setupComplete":true,"error":"exhausted race"}'::jsonb);
  IF COALESCE((v_finish->>'recorded')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Expected exhausted-job finish to retire executing command, got %', v_finish;
  END IF;
END $$;
RESET ROLE;

-- 4. Booking-ref mismatch leaves current booking clean & retires stale read cleanly while fencing stale mutation.
INSERT INTO oxygen_private.commands (id, workflow_id, idempotency_key, expected_version, channel, command, status, started_at)
VALUES ('c3000000-0000-4000-8000-000000000404', 'c3000000-0000-4000-8000-000000000304', 'c3000000-0000-4000-8000-000000000504', 2, 'web', '{"action":"refresh_details"}'::jsonb, 'executing', now());
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
SELECT public.oxygen_booking_cancellation_background('flag_paid_booking', 'oxg-partner', 'production', '{"workflowId":"c3000000-0000-4000-8000-000000000304","setupComplete":true,"bookingReference":"c3000000-0000-4000-8000-000000000998"}'::jsonb);
RESET ROLE;
DO $$
DECLARE v_st304 text; v_old_rev integer;
BEGIN
  SELECT stage INTO v_st304 FROM public.oxygen_workflows WHERE id = 'c3000000-0000-4000-8000-000000000304';
  SELECT count(*) INTO v_old_rev FROM public.reconciliation_review WHERE paystack_ref = 'c3000000-0000-4000-8000-000000000998';
  IF v_st304 IS DISTINCT FROM 'booked' OR v_old_rev IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'Ref mismatch must leave 0304 booked and review old ref: stage=%, reviews=%', v_st304, v_old_rev;
  END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
DO $$
DECLARE v_res jsonb;
BEGIN
  PERFORM public.oxygen_booking_cancellation_background('flag_paid_booking', 'oxg-partner', 'production', '{"workflowId":"c3000000-0000-4000-8000-000000000304","setupComplete":true,"bookingReference":"c3000000-0000-4000-8000-000000000904"}'::jsonb);
  v_res := public.oxygen_runtime('finish', 'c3000000-0000-4000-8000-000000000404', '{"commandId":"c3000000-0000-4000-8000-000000000404","outcome":"succeeded","stage":"booked","state":{"bookingReference":"c3000000-0000-4000-8000-000000000904"}}'::jsonb);
  IF COALESCE((v_res->>'stale')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Expected stale read finish to retire cleanly, got %', v_res;
  END IF;
END $$;
RESET ROLE;
INSERT INTO oxygen_private.commands (id, workflow_id, idempotency_key, expected_version, channel, command, status, started_at)
VALUES ('c3000000-0000-4000-8000-000000000407', 'c3000000-0000-4000-8000-000000000304', 'c3000000-0000-4000-8000-000000000507', 2, 'web', '{"action":"book"}'::jsonb, 'executing', now());
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
DO $$
DECLARE v_rejected boolean := false;
BEGIN
  BEGIN
    PERFORM public.oxygen_runtime('finish', 'c3000000-0000-4000-8000-000000000407', '{"commandId":"c3000000-0000-4000-8000-000000000407","outcome":"succeeded","stage":"booked","state":{"bookingReference":"c3000000-0000-4000-8000-000000000904"}}'::jsonb);
  EXCEPTION WHEN SQLSTATE '40001' THEN v_rejected := true; END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'Stale mutation must raise 40001'; END IF;
END $$;
RESET ROLE;

-- 5. Monotonic merge (0305), cross-booking isolation (0306), and ordinary retry-exhaustion handoff (0307).
INSERT INTO oxygen_private.commands (id, workflow_id, idempotency_key, expected_version, channel, command, status, started_at) VALUES
  ('c3000000-0000-4000-8000-000000000405', 'c3000000-0000-4000-8000-000000000305', 'c3000000-0000-4000-8000-000000000505', 1, 'web', '{"action":"refresh_payment_setup"}'::jsonb, 'executing', now()),
  ('c3000000-0000-4000-8000-000000000406', 'c3000000-0000-4000-8000-000000000306', 'c3000000-0000-4000-8000-000000000506', 1, 'web', '{"action":"book"}'::jsonb, 'executing', now());
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
SELECT public.oxygen_booking_cancellation_background('record_precheck', 'oxg-partner', 'production', '{"workflowId":"c3000000-0000-4000-8000-000000000307","workflowVersion":1,"bookingReference":"c3000000-0000-4000-8000-000000000907"}'::jsonb);
SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000002', true);
SELECT public.cancel_order_as_customer('c3000000-0000-4000-8000-000000000107', 'Retry exhaustion handoff');
RESET ROLE;
UPDATE oxygen_private.booking_cancellation_jobs SET attempts = 12 WHERE workflow_id = 'c3000000-0000-4000-8000-000000000307';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'c3000000-0000-4000-8000-000000000001', true);
SELECT public.oxygen_booking_cancellation_background('finish', 'oxg-partner', 'production', '{"workflowId":"c3000000-0000-4000-8000-000000000307","outcome":"failed","reconciliationRequired":false,"error":"12 failures"}'::jsonb);
SELECT public.oxygen_runtime('finish', 'c3000000-0000-4000-8000-000000000405', '{"commandId":"c3000000-0000-4000-8000-000000000405","outcome":"succeeded","stage":"payment_required","state":{"bookingReference":"c3000000-0000-4000-8000-000000000905","paymentComplete":true,"setupComplete":false}}'::jsonb);
SELECT public.oxygen_runtime('finish', 'c3000000-0000-4000-8000-000000000406', '{"commandId":"c3000000-0000-4000-8000-000000000406","outcome":"succeeded","stage":"payment_required","state":{"bookingReference":"c3000000-0000-4000-8000-000000000999","paymentComplete":false,"setupComplete":false}}'::jsonb);
RESET ROLE;
DO $$
DECLARE v_s305 jsonb; v_st305 text; v_s306 jsonb; v_st306 text; v_st304 text; v_ps304 jsonb; v_cmd301 text; v_cmd404 text; v_st307 text; v_rev307 integer;
BEGIN
  SELECT w.stage, s.state INTO v_st305, v_s305 FROM public.oxygen_workflows w JOIN oxygen_private.provider_states s ON s.workflow_id = w.id WHERE w.id = 'c3000000-0000-4000-8000-000000000305';
  SELECT w.stage, s.state INTO v_st306, v_s306 FROM public.oxygen_workflows w JOIN oxygen_private.provider_states s ON s.workflow_id = w.id WHERE w.id = 'c3000000-0000-4000-8000-000000000306';
  SELECT w.stage, s.state INTO v_st304, v_ps304 FROM public.oxygen_workflows w JOIN oxygen_private.provider_states s ON s.workflow_id = w.id WHERE w.id = 'c3000000-0000-4000-8000-000000000304';
  SELECT status INTO v_cmd301 FROM oxygen_private.commands WHERE workflow_id = 'c3000000-0000-4000-8000-000000000301' AND command->>'action' = 'cancel_booking';
  SELECT status INTO v_cmd404 FROM oxygen_private.commands WHERE id = 'c3000000-0000-4000-8000-000000000404';
  SELECT stage INTO v_st307 FROM public.oxygen_workflows WHERE id = 'c3000000-0000-4000-8000-000000000307';
  SELECT count(*) INTO v_rev307 FROM public.reconciliation_review WHERE order_id = 'c3000000-0000-4000-8000-000000000107' AND issue_type = 'gateway_payment_wedge_requires_review';
  IF v_st305 IS DISTINCT FROM 'ready_for_activation' OR COALESCE(v_s305->>'setupComplete','') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Expected 0305 ready_for_activation + setupComplete=true, got stage=%, state=%', v_st305, v_s305;
  END IF;
  IF v_st306 IS DISTINCT FROM 'payment_required' OR COALESCE(v_s306->>'paymentComplete','') IS DISTINCT FROM 'false' THEN
    RAISE EXCEPTION 'Expected new booking 0306 not to inherit old paymentComplete, got stage=%, state=%', v_st306, v_s306;
  END IF;
  IF v_st304 IS DISTINCT FROM 'reconciliation_required' OR COALESCE(v_ps304->>'paymentComplete','') IS DISTINCT FROM 'true' OR v_cmd404 IS DISTINCT FROM 'failed' OR v_cmd301 IS DISTINCT FROM 'indeterminate' THEN
    RAISE EXCEPTION 'Post-checks failed: 0304=(%, %), cmd404=%, cmd301=%', v_st304, v_ps304, v_cmd404, v_cmd301;
  END IF;
  IF v_st307 IS DISTINCT FROM 'reconciliation_required' OR v_rev307 IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'Attempt-exhaustion handoff failed: stage=%, rev=%', v_st307, v_rev307;
  END IF;
END $$;

ROLLBACK;
