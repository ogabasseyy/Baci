-- Rollback-only regression suite: an order total raised after the reservation
-- is reviewed at claim time, and a request moved to review files exactly one
-- reconciliation review row.
BEGIN;

SELECT pg_catalog.set_config('app.audit_actor_user_id', 'aa790000-0000-4000-8000-000000000001', true);
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);
SELECT pg_catalog.set_config('request.jwt.claims', '{"role":"service_role"}', true);

INSERT INTO auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
VALUES ('aa790000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'pv-integrity@example.test', 'test', now(), now(), now(), '{}', '{}');

INSERT INTO public.merchants(id, user_id, email, business_name, slug)
VALUES ('aa790000-0000-4000-8000-000000000002', 'aa790000-0000-4000-8000-000000000001', 'pv-integrity@example.test', 'PV Integrity Merchant', 'pv-integrity');

INSERT INTO public.orders(id, merchant_id, order_number, subtotal, total, currency, payment_status, payment_method, shipping_fee, discount_amount, amount_paid, wallet_amount_used, customer_email, tracking_token)
VALUES
  ('aa790000-0000-4000-8000-000000000010', 'aa790000-0000-4000-8000-000000000002', 'PV-INT-1', 50000, 50000, 'NGN', 'unpaid', 'bank_transfer', 0, 0, 0, 0, 'guest@example.test', 'pv-int-track-1'),
  ('aa790000-0000-4000-8000-000000000011', 'aa790000-0000-4000-8000-000000000002', 'PV-INT-2', 50000, 50000, 'NGN', 'unpaid', 'bank_transfer', 0, 0, 0, 0, 'guest@example.test', 'pv-int-track-2'),
  ('aa790000-0000-4000-8000-000000000012', 'aa790000-0000-4000-8000-000000000002', 'PV-INT-3', 50000, 50000, 'NGN', 'unpaid', 'bank_transfer', 0, 0, 0, 0, 'guest@example.test', 'pv-int-track-3');

INSERT INTO public.piggyvest_order_account_requests(order_id, merchant_id, reference, wallet_id, expected_amount_kobo, expires_at, status, account_number)
VALUES
  ('aa790000-0000-4000-8000-000000000010', 'aa790000-0000-4000-8000-000000000002', 'pv-int-1', 'wallet-1', 5000000, now() + interval '1 hour', 'active', '2000000001'),
  ('aa790000-0000-4000-8000-000000000011', 'aa790000-0000-4000-8000-000000000002', 'pv-int-2', 'wallet-1', 5000000, now() + interval '1 hour', 'active', '2000000002'),
  ('aa790000-0000-4000-8000-000000000012', 'aa790000-0000-4000-8000-000000000002', 'pv-int-3', 'wallet-1', 5000000, now() + interval '1 hour', 'active', '2000000003');

-- The outstanding balance moves without the amount-sync trigger noticing
-- (triggers off here; e.g. a payment recorded elsewhere): the claim-time
-- recheck is the last line of defence. The trigger path is covered by
-- piggyvest_invoice_account_amount_sync.sql and by order 3 below.
SET LOCAL session_replication_role = replica;
UPDATE public.orders SET total = 70000
WHERE id = 'aa790000-0000-4000-8000-000000000010';
SET LOCAL session_replication_role = origin;

DO $$
DECLARE
  claim jsonb;
BEGIN
  -- Paying the reserved amount after the balance moved must be reviewed,
  -- never claimed as an exact payment.
  claim := public.claim_piggyvest_order_account_inflow('2000000001', 5000000, 'int-ref-raised', 'aa790000-0000-4000-8000-000000000002');
  IF claim->>'outcome' <> 'review' OR claim->>'reason' <> 'outstanding_changed' THEN
    RAISE EXCEPTION 'raised total must be reviewed, got %', claim;
  END IF;
  IF EXISTS (SELECT 1 FROM public.piggyvest_order_account_requests
      WHERE reference = 'pv-int-1' AND status = 'received') THEN
    RAISE EXCEPTION 'raised-total payment must not be received';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.reconciliation_review WHERE paystack_ref = 'piggyvest:int-ref-raised') THEN
    RAISE EXCEPTION 'raised-total review row missing';
  END IF;

  -- Unchanged total: still received.
  claim := public.claim_piggyvest_order_account_inflow('2000000002', 5000000, 'int-ref-ok', 'aa790000-0000-4000-8000-000000000002');
  IF claim->>'outcome' <> 'received' THEN
    RAISE EXCEPTION 'unchanged total must be received, got %', claim;
  END IF;

  -- Staff raise the total through a normal edit: the amount-sync trigger
  -- retires the reserved account, and a late payment to it is reviewed
  -- (never received, never passed on to wallet handling).
  UPDATE public.orders SET total = 70000
  WHERE id = 'aa790000-0000-4000-8000-000000000012';
  IF (SELECT status FROM public.piggyvest_order_account_requests WHERE reference = 'pv-int-3') <> 'superseded' THEN
    RAISE EXCEPTION 'a raised total must supersede the reserved account';
  END IF;
  claim := public.claim_piggyvest_order_account_inflow('2000000003', 5000000, 'int-ref-superseded', 'aa790000-0000-4000-8000-000000000002');
  IF claim->>'outcome' <> 'review' OR claim->>'reason' <> 'not_active' THEN
    RAISE EXCEPTION 'a payment to a superseded account must be reviewed, got %', claim;
  END IF;

  -- Moving the received request to review files exactly one review row.
  UPDATE public.piggyvest_order_account_requests SET status = 'review'
  WHERE reference = 'pv-int-2';
  IF (SELECT count(*) FROM public.reconciliation_review
      WHERE paystack_ref = 'piggyvest:int-ref-ok') <> 1 THEN
    RAISE EXCEPTION 'review transition must file exactly one review row';
  END IF;
END $$;

-- Staff-facing: REDVAULT orders are ineligible.
INSERT INTO auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
VALUES
  ('aa790000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'pv-integrity-oga@example.test', 'test', now(), now(), now(), '{}', '{}'),
  ('aa790000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'pv-integrity-stranger@example.test', 'test', now(), now(), now(), '{}', '{}');

-- The Ogabassey merchant id is hard-coded in the RPC (apps/web/src/config/ogabassey.ts).
INSERT INTO public.merchants(id, user_id, email, business_name, slug)
VALUES ('6b5cb8a4-5575-456c-b936-8cdfae30db74', 'aa790000-0000-4000-8000-000000000003', 'pv-integrity-oga@example.test', 'PV Integrity Ogabassey', 'pv-integrity-oga');

-- REDVAULT orders are created by their own checkout flow, whose guards
-- refuse a bare insert; the fixture seeds the row with triggers off.
SET LOCAL session_replication_role = replica;
INSERT INTO public.orders(id, merchant_id, order_number, subtotal, total, currency, payment_status, payment_method, shipping_fee, discount_amount, amount_paid, wallet_amount_used, customer_email, tracking_token)
VALUES
  ('aa790000-0000-4000-8000-000000000020', '6b5cb8a4-5575-456c-b936-8cdfae30db74', 'PV-INT-RV', 50000, 50000, 'NGN', 'unpaid', 'uba_redvault', 0, 0, 0, 0, 'guest@example.test', 'pv-int-track-rv'),
  ('aa790000-0000-4000-8000-000000000021', '6b5cb8a4-5575-456c-b936-8cdfae30db74', 'PV-INT-OK', 50000, 50000, 'NGN', 'unpaid', 'bank_transfer', 0, 0, 0, 0, 'guest@example.test', 'pv-int-track-ok');
SET LOCAL session_replication_role = origin;

SELECT pg_catalog.set_config('request.jwt.claim.sub', 'aa790000-0000-4000-8000-000000000003', true);
SELECT pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
SELECT pg_catalog.set_config('request.jwt.claims', '{"role":"authenticated","sub":"aa790000-0000-4000-8000-000000000003"}', true);

DO $$
DECLARE
  r jsonb;
BEGIN
  r := public.request_piggyvest_order_account('aa790000-0000-4000-8000-000000000020');
  IF r->>'outcome' <> 'ineligible' OR r->>'reason' <> 'payment_method' THEN
    RAISE EXCEPTION 'REDVAULT order must be ineligible, got %', r;
  END IF;

  r := public.request_piggyvest_order_account('aa790000-0000-4000-8000-000000000021');
  IF r->>'outcome' <> 'created' THEN RAISE EXCEPTION 'expected created, got %', r; END IF;
END $$;

ROLLBACK;
