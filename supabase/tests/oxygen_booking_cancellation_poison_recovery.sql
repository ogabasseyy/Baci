BEGIN;
SET LOCAL search_path = pg_catalog, public, extensions;

-- Isolated test for booking_cancellation_jobs poison-job recovery, head-of-line
-- isolation, late-finish idempotency, and flag_paid_booking reconciliation.
INSERT INTO auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) VALUES
  (
    'c2000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000000000000',
    'authenticated',
    'authenticated',
    'poison-worker@example.test',
    'test',
    now(),
    now(),
    now(),
    '{}',
    '{}'
  ),
  (
    'c2000000-0000-4000-8000-000000000002',
    '00000000-0000-4000-8000-000000000000',
    'authenticated',
    'authenticated',
    'poison-cust@example.test',
    'test',
    now(),
    now(),
    now(),
    '{}',
    '{}'
  )
ON CONFLICT (id) DO NOTHING;

SELECT set_config('request.jwt.claim.sub', 'c2000000-0000-4000-8000-000000000001', true);

INSERT INTO public.merchants (id, user_id, business_name, slug, email)
VALUES (
  'c2000000-0000-4000-8000-000000000011',
  'c2000000-0000-4000-8000-000000000001',
  'Poison Test Merchant',
  'poison-store',
  'poison-worker@example.test'
);

INSERT INTO public.customers (id, merchant_id, user_id, first_name, last_name, email)
VALUES (
  'c2000000-0000-4000-8000-000000000021',
  'c2000000-0000-4000-8000-000000000011',
  'c2000000-0000-4000-8000-000000000002',
  'Poison',
  'Customer',
  'poison-cust@example.test'
);

INSERT INTO oxygen_private.partner_workers (partner_reference, worker_user_id)
VALUES ('poison-partner', 'c2000000-0000-4000-8000-000000000001');

INSERT INTO oxygen_private.runtime_bindings (
  merchant_id, worker_user_id, partner_reference, merchant_reference, environment, enabled
) VALUES (
  'c2000000-0000-4000-8000-000000000011',
  'c2000000-0000-4000-8000-000000000001',
  'poison-partner',
  'poison-merch-ref',
  'production',
  true
);

INSERT INTO public.orders (
  id, merchant_id, customer_id, customer_email, order_number, total, amount_paid,
  currency, payment_status, payment_method, shipping_status, tracking_token
) VALUES
  (
    'c2000000-0000-4000-8000-000000000101',
    'c2000000-0000-4000-8000-000000000011',
    'c2000000-0000-4000-8000-000000000021',
    'poison-cust@example.test',
    'POISON-01',
    100000,
    0,
    'NGN',
    'unpaid',
    'oxygen',
    'pending',
    'poison-tok-101'
  ),
  (
    'c2000000-0000-4000-8000-000000000102',
    'c2000000-0000-4000-8000-000000000011',
    'c2000000-0000-4000-8000-000000000021',
    'poison-cust@example.test',
    'HEALTHY-02',
    100000,
    0,
    'NGN',
    'unpaid',
    'oxygen',
    'pending',
    'poison-tok-102'
  ),
  (
    'c2000000-0000-4000-8000-000000000103',
    'c2000000-0000-4000-8000-000000000011',
    'c2000000-0000-4000-8000-000000000021',
    'poison-cust@example.test',
    'PAID-BOOKING-03',
    100000,
    0,
    'NGN',
    'unpaid',
    'oxygen',
    'pending',
    'poison-tok-103'
  );

INSERT INTO public.oxygen_workflows (
  id, order_id, merchant_id, customer_id, created_channel, environment, stage, version
) VALUES
  (
    'c2000000-0000-4000-8000-000000000301',
    'c2000000-0000-4000-8000-000000000101',
    'c2000000-0000-4000-8000-000000000011',
    'c2000000-0000-4000-8000-000000000021',
    'web',
    'production',
    'booked',
    1
  ),
  (
    'c2000000-0000-4000-8000-000000000302',
    'c2000000-0000-4000-8000-000000000102',
    'c2000000-0000-4000-8000-000000000011',
    'c2000000-0000-4000-8000-000000000021',
    'web',
    'production',
    'booked',
    1
  ),
  (
    'c2000000-0000-4000-8000-000000000303',
    'c2000000-0000-4000-8000-000000000103',
    'c2000000-0000-4000-8000-000000000011',
    'c2000000-0000-4000-8000-000000000021',
    'web',
    'production',
    'booked',
    1
  );

INSERT INTO oxygen_private.provider_states (workflow_id, state) VALUES
  ('c2000000-0000-4000-8000-000000000301', '{"bookingReference":"c2000000-0000-4000-8000-000000000901","booking":{"loan_reference":"c2000000-0000-4000-8000-000000000901","product_amount":100000}}'::jsonb),
  ('c2000000-0000-4000-8000-000000000302', '{"bookingReference":"c2000000-0000-4000-8000-000000000902","booking":{"loan_reference":"c2000000-0000-4000-8000-000000000902","product_amount":100000}}'::jsonb),
  ('c2000000-0000-4000-8000-000000000303', '{"bookingReference":"c2000000-0000-4000-8000-000000000903","booking":{"loan_reference":"c2000000-0000-4000-8000-000000000903","product_amount":100000}}'::jsonb);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'c2000000-0000-4000-8000-000000000001', true);
SELECT public.oxygen_booking_cancellation_background(
  'record_precheck', 'poison-partner', 'production',
  '{"workflowId":"c2000000-0000-4000-8000-000000000301","workflowVersion":1,"bookingReference":"c2000000-0000-4000-8000-000000000901"}'::jsonb
);
SELECT public.oxygen_booking_cancellation_background(
  'record_precheck', 'poison-partner', 'production',
  '{"workflowId":"c2000000-0000-4000-8000-000000000302","workflowVersion":1,"bookingReference":"c2000000-0000-4000-8000-000000000902"}'::jsonb
);
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'c2000000-0000-4000-8000-000000000002', true);
DO $$
BEGIN
  IF NOT public.cancel_order_as_customer('c2000000-0000-4000-8000-000000000101', 'Poison test') THEN
    RAISE EXCEPTION 'Cancel 0101 returned false';
  END IF;
  IF NOT public.cancel_order_as_customer('c2000000-0000-4000-8000-000000000102', 'Healthy test') THEN
    RAISE EXCEPTION 'Cancel 0102 returned false';
  END IF;
END $$;
RESET ROLE;

-- Poison workflow 0301 so runtime('reconcile') throws on claim while 0302 drains.
DELETE FROM oxygen_private.payment_rail_origins
 WHERE order_id = 'c2000000-0000-4000-8000-000000000101';

UPDATE oxygen_private.booking_cancellation_jobs
   SET next_retry_at = pg_catalog.now() - interval '10 minutes',
       status = 'pending'
 WHERE workflow_id = 'c2000000-0000-4000-8000-000000000301';

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'c2000000-0000-4000-8000-000000000001', true);

DO $$
DECLARE
  v_claim jsonb;
  v_finish jsonb;
  v_flag jsonb;
BEGIN
  v_claim := public.oxygen_booking_cancellation_background('claim', 'poison-partner', 'production', '{}'::jsonb);
  IF v_claim IS NULL OR (v_claim->>'workflowId')::uuid <> 'c2000000-0000-4000-8000-000000000302' THEN
    RAISE EXCEPTION 'Expected healthy job 0302 to drain past poison job 0301, got %', v_claim;
  END IF;

  v_finish := public.oxygen_booking_cancellation_background(
    'finish',
    'poison-partner',
    'production',
    jsonb_build_object('workflowId', 'c2000000-0000-4000-8000-000000000302', 'outcome', 'completed')
  );
  IF COALESCE((v_finish->>'recorded')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Expected completed finish on 0302 to record, got %', v_finish;
  END IF;

  -- A late failed finish arriving after completion must not reset status to pending.
  v_finish := public.oxygen_booking_cancellation_background(
    'finish',
    'poison-partner',
    'production',
    jsonb_build_object('workflowId', 'c2000000-0000-4000-8000-000000000302', 'outcome', 'failed', 'error', 'late retry')
  );
  IF COALESCE((v_finish->>'recorded')::boolean, false) IS NOT FALSE THEN
    RAISE EXCEPTION 'Expected late failed finish on completed 0302 to be ignored, got %', v_finish;
  END IF;

  -- Flagging a paid booked workflow persists paymentComplete + reconciliation_required.
  v_flag := public.oxygen_booking_cancellation_background(
    'flag_paid_booking',
    'poison-partner',
    'production',
    jsonb_build_object('workflowId', 'c2000000-0000-4000-8000-000000000303', 'setupComplete', true)
  );
  IF COALESCE((v_flag->>'recorded')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Expected flag_paid_booking on 0303 to record, got %', v_flag;
  END IF;
END $$;

RESET ROLE;

DO $$
DECLARE
  v_poison oxygen_private.booking_cancellation_jobs%ROWTYPE;
  v_healthy oxygen_private.booking_cancellation_jobs%ROWTYPE;
  v_paid_stage text;
  v_paid_state jsonb;
BEGIN
  SELECT * INTO v_poison
  FROM oxygen_private.booking_cancellation_jobs
  WHERE workflow_id = 'c2000000-0000-4000-8000-000000000301';
  IF v_poison.attempts IS DISTINCT FROM 1
     OR v_poison.status IS DISTINCT FROM 'pending'
     OR v_poison.next_retry_at <= pg_catalog.now()
     OR v_poison.last_error IS NULL THEN
    RAISE EXCEPTION 'Expected poison job 0301 backoff/attempts=1/error, got %', row_to_json(v_poison);
  END IF;

  SELECT * INTO v_healthy
  FROM oxygen_private.booking_cancellation_jobs
  WHERE workflow_id = 'c2000000-0000-4000-8000-000000000302';
  IF NOT FOUND OR v_healthy.status IS DISTINCT FROM 'completed' THEN
    RAISE EXCEPTION 'Healthy job 0302 must stay completed, got %', v_healthy.status;
  END IF;

  SELECT stage INTO v_paid_stage FROM public.oxygen_workflows WHERE id = 'c2000000-0000-4000-8000-000000000303';
  SELECT state INTO v_paid_state FROM oxygen_private.provider_states WHERE workflow_id = 'c2000000-0000-4000-8000-000000000303';
  IF v_paid_stage IS DISTINCT FROM 'reconciliation_required' OR COALESCE(v_paid_state->>'paymentComplete', '') IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Expected 0303 in reconciliation_required with paymentComplete=true, got stage=%, state=%', v_paid_stage, v_paid_state;
  END IF;
END $$;

ROLLBACK;
