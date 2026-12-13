-- Verification & precheck proof guards for booked/approval_required Oxygen orders:
-- 1. Direct unverified customer/guest cancel RPC calls fail closed (with assertions outside exception block).
-- 2. Already-expired worker observedAt returns {recorded: false, reason: 'expired'}.
-- 3. Expired precheck proof fails closed.
-- 4. Fresh precheck with stale workflow_version fails closed.
-- 5. Fresh precheck within observation window allows customer & guest cancel and deletes consumed proof.
BEGIN;
SET LOCAL search_path = pg_catalog, public, extensions;

INSERT INTO auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) VALUES
  ('d1000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'oxp-worker@example.test', 'test', now(), now(), now(), '{}', '{}'),
  ('d1000000-0000-4000-8000-000000000002', '00000000-0000-0000-8000-000000000000', 'authenticated', 'authenticated', 'oxp-buyer@example.test', 'test', now(), now(), now(), '{}', '{}');

SELECT set_config('request.jwt.claim.sub', 'd1000000-0000-4000-8000-000000000001', true);

INSERT INTO public.merchants (id, user_id, email, business_name, slug, payout_currency)
VALUES ('d1000000-0000-4000-8000-000000000011', 'd1000000-0000-4000-8000-000000000001', 'oxp-merch@example.test', 'Oxp Store', 'oxp-store', 'NGN');

INSERT INTO public.customers (id, merchant_id, user_id, email, full_name) VALUES
  ('d1000000-0000-4000-8000-000000000021', 'd1000000-0000-4000-8000-000000000011', 'd1000000-0000-4000-8000-000000000002', 'oxp-buyer@example.test', 'Oxp Buyer'),
  ('d1000000-0000-4000-8000-000000000022', 'd1000000-0000-4000-8000-000000000011', NULL, 'oxp-guest@example.test', 'Oxp Guest');

INSERT INTO oxygen_private.partner_workers (partner_reference, worker_user_id)
VALUES ('oxp-partner', 'd1000000-0000-4000-8000-000000000001');

INSERT INTO oxygen_private.runtime_bindings (merchant_id, worker_user_id, partner_reference, merchant_reference, environment, enabled)
VALUES ('d1000000-0000-4000-8000-000000000011', 'd1000000-0000-4000-8000-000000000001', 'oxp-partner', 'oxp-merch-ref', 'production', true);

INSERT INTO public.orders (
  id, merchant_id, customer_id, customer_email, order_number, total, amount_paid, currency, payment_status, payment_method, shipping_status, tracking_token
) VALUES
  ('d1000000-0000-4000-8000-000000000101', 'd1000000-0000-4000-8000-000000000011', 'd1000000-0000-4000-8000-000000000021', 'oxp-buyer@example.test', 'OXP-101', 100000, 0, 'NGN', 'unpaid', 'oxygen', 'pending', 'oxp-tok-101'),
  ('d1000000-0000-4000-8000-000000000102', 'd1000000-0000-4000-8000-000000000011', 'd1000000-0000-4000-8000-000000000022', 'oxp-guest@example.test', 'OXP-102', 100000, 0, 'NGN', 'unpaid', 'oxygen', 'pending', 'oxp-tok-102');

INSERT INTO public.oxygen_workflows (id, order_id, merchant_id, customer_id, created_channel, environment, stage, version) VALUES
  ('d1000000-0000-4000-8000-000000000301', 'd1000000-0000-4000-8000-000000000101', 'd1000000-0000-4000-8000-000000000011', 'd1000000-0000-4000-8000-000000000021', 'web', 'production', 'booked', 1),
  ('d1000000-0000-4000-8000-000000000302', 'd1000000-0000-4000-8000-000000000102', 'd1000000-0000-4000-8000-000000000011', 'd1000000-0000-4000-8000-000000000022', 'web', 'production', 'approval_required', 2);

INSERT INTO oxygen_private.provider_states (workflow_id, state) VALUES
  ('d1000000-0000-4000-8000-000000000301', '{"bookingReference":"d1000000-0000-4000-8000-000000000901","booking":{"loan_reference":"d1000000-0000-4000-8000-000000000901"}}'::jsonb),
  ('d1000000-0000-4000-8000-000000000302', '{"bookingReference":"d1000000-0000-4000-8000-000000000902","booking":{"loan_reference":"d1000000-0000-4000-8000-000000000902"}}'::jsonb);

-- 1. Unverified customer/guest cancel calls fail closed.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'd1000000-0000-4000-8000-000000000002', true);
DO $$
DECLARE v_rejected boolean := false;
BEGIN
  BEGIN
    PERFORM public.cancel_order_as_customer('d1000000-0000-4000-8000-000000000101', 'Unverified customer');
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Booked Oxygen cancel without record_precheck must fail closed';
  END IF;
END $$;

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.sub', '', true);
DO $$
DECLARE v_rejected boolean := false;
BEGIN
  BEGIN
    PERFORM public.cancel_storefront_order_as_guest('d1000000-0000-4000-8000-000000000102', 'oxp-tok-102', 'Unverified guest');
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Guest booked Oxygen cancel without record_precheck must fail closed';
  END IF;
END $$;

-- 2. Already-expired provider observation fails to record precheck.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'd1000000-0000-4000-8000-000000000001', true);
DO $$
DECLARE v_res jsonb;
BEGIN
  v_res := public.oxygen_booking_cancellation_background(
    'record_precheck', 'oxp-partner', 'production',
    jsonb_build_object(
      'workflowId', 'd1000000-0000-4000-8000-000000000301',
      'workflowVersion', 1,
      'bookingReference', 'd1000000-0000-4000-8000-000000000901',
      'observedAt', (pg_catalog.clock_timestamp() - interval '35 seconds')::text
    )
  );
  IF v_res IS DISTINCT FROM '{"recorded":false,"reason":"expired"}'::jsonb THEN
    RAISE EXCEPTION 'Expected expired observation rejection, got %', v_res;
  END IF;
END $$;
RESET ROLE;

-- 3. Manually expired proof fails closed; fresh proof with stale workflow_version fails closed.
INSERT INTO oxygen_private.precheck_verifications (workflow_id, workflow_version, booking_reference, verified_at, expires_at) VALUES
  ('d1000000-0000-4000-8000-000000000301', 1, 'd1000000-0000-4000-8000-000000000901', now() - interval '60 seconds', now() - interval '30 seconds'),
  ('d1000000-0000-4000-8000-000000000302', 1, 'd1000000-0000-4000-8000-000000000902', pg_catalog.clock_timestamp(), pg_catalog.clock_timestamp() + interval '30 seconds');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'd1000000-0000-4000-8000-000000000002', true);
DO $$
DECLARE v_rejected boolean := false;
BEGIN
  BEGIN
    PERFORM public.cancel_order_as_customer('d1000000-0000-4000-8000-000000000101', 'Expired proof');
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Expired precheck must fail closed';
  END IF;
END $$;

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.sub', '', true);
DO $$
DECLARE v_rejected boolean := false;
BEGIN
  BEGIN
    PERFORM public.cancel_storefront_order_as_guest('d1000000-0000-4000-8000-000000000102', 'oxp-tok-102', 'Stale version proof');
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Fresh precheck with stale workflow_version must fail closed';
  END IF;
END $$;

-- 4. Fresh record_precheck with valid observedAt unlocks single-use customer & guest cancel and deletes proofs.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'd1000000-0000-4000-8000-000000000001', true);
SELECT public.oxygen_booking_cancellation_background(
  'record_precheck', 'oxp-partner', 'production',
  jsonb_build_object(
    'workflowId', 'd1000000-0000-4000-8000-000000000301',
    'workflowVersion', 1,
    'bookingReference', 'd1000000-0000-4000-8000-000000000901',
    'observedAt', (pg_catalog.clock_timestamp() - interval '5 seconds')::text
  )
);
RESET ROLE;
DO $$
DECLARE v_expires_first timestamptz;
BEGIN
  SELECT expires_at INTO v_expires_first FROM oxygen_private.precheck_verifications WHERE workflow_id = 'd1000000-0000-4000-8000-000000000301';
  IF v_expires_first IS NULL THEN
    RAISE EXCEPTION 'Expected newer record_precheck write to persist precheck_verifications row';
  END IF;
  PERFORM pg_catalog.set_config('baci.test_expires_first', v_expires_first::text, true);
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'd1000000-0000-4000-8000-000000000001', true);
SELECT public.oxygen_booking_cancellation_background(
  'record_precheck', 'oxp-partner', 'production',
  jsonb_build_object(
    'workflowId', 'd1000000-0000-4000-8000-000000000301',
    'workflowVersion', 1,
    'bookingReference', 'd1000000-0000-4000-8000-000000000901',
    'observedAt', (pg_catalog.clock_timestamp() - interval '20 seconds')::text
  )
);
RESET ROLE;
DO $$
DECLARE v_expires_second timestamptz;
BEGIN
  SELECT expires_at INTO v_expires_second FROM oxygen_private.precheck_verifications WHERE workflow_id = 'd1000000-0000-4000-8000-000000000301';
  IF v_expires_second::text IS DISTINCT FROM pg_catalog.current_setting('baci.test_expires_first', true) THEN
    RAISE EXCEPTION 'Older observedAt must not overwrite newer precheck expiry: expected %, got %',
      pg_catalog.current_setting('baci.test_expires_first', true), v_expires_second;
  END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'd1000000-0000-4000-8000-000000000001', true);
SELECT public.oxygen_booking_cancellation_background(
  'record_precheck', 'oxp-partner', 'production',
  jsonb_build_object(
    'workflowId', 'd1000000-0000-4000-8000-000000000302',
    'workflowVersion', 2,
    'bookingReference', 'd1000000-0000-4000-8000-000000000902',
    'observedAt', pg_catalog.clock_timestamp()::text
  )
);

SELECT set_config('request.jwt.claim.sub', 'd1000000-0000-4000-8000-000000000002', true);
DO $$
BEGIN
  IF NOT public.cancel_order_as_customer('d1000000-0000-4000-8000-000000000101', 'Verified customer cancel') THEN
    RAISE EXCEPTION 'Verified customer cancel failed';
  END IF;
END $$;

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claim.sub', '', true);
DO $$
BEGIN
  IF NOT public.cancel_storefront_order_as_guest('d1000000-0000-4000-8000-000000000102', 'oxp-tok-102', 'Verified guest cancel') THEN
    RAISE EXCEPTION 'Verified guest cancel failed';
  END IF;
END $$;

RESET ROLE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM oxygen_private.precheck_verifications WHERE workflow_id IN ('d1000000-0000-4000-8000-000000000301', 'd1000000-0000-4000-8000-000000000302')) THEN
    RAISE EXCEPTION 'Consumed precheck verifications must be deleted on cancel commit';
  END IF;
END $$;

ROLLBACK;
