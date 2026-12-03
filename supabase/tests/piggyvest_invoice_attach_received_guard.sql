-- Rollback-only regression suite: a replacement PiggyVest account number is
-- never published while another account's payment for the same order is
-- received (or held for review) but not yet confirmed. The order still reads
-- unpaid in that window, so attaching would invite a second payment for the
-- same balance through a separate single-use account.
BEGIN;

SELECT pg_catalog.set_config('app.audit_actor_user_id', 'aa7b0000-0000-4000-8000-000000000001', true);
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);
SELECT pg_catalog.set_config('request.jwt.claims', '{"role":"service_role"}', true);

INSERT INTO auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
VALUES ('aa7b0000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'pv-attach-guard@example.test', 'test', now(), now(), now(), '{}', '{}');

INSERT INTO public.merchants(id, user_id, email, business_name, slug)
VALUES ('aa7b0000-0000-4000-8000-000000000002', 'aa7b0000-0000-4000-8000-000000000001', 'pv-attach-guard@example.test', 'PV Attach Guard Merchant', 'pv-attach-guard');

INSERT INTO public.orders(id, merchant_id, order_number, subtotal, total, currency, payment_status, payment_method, shipping_fee, discount_amount, amount_paid, wallet_amount_used, customer_email, tracking_token)
VALUES
  ('aa7b0000-0000-4000-8000-000000000010', 'aa7b0000-0000-4000-8000-000000000002', 'PV-ATT-1', 50000, 50000, 'NGN', 'unpaid', 'invoice', 0, 0, 0, 0, 'guest@example.test', 'pv-att-track-1'),
  ('aa7b0000-0000-4000-8000-000000000011', 'aa7b0000-0000-4000-8000-000000000002', 'PV-ATT-2', 50000, 50000, 'NGN', 'unpaid', 'invoice', 0, 0, 0, 0, 'guest@example.test', 'pv-att-track-2'),
  ('aa7b0000-0000-4000-8000-000000000012', 'aa7b0000-0000-4000-8000-000000000002', 'PV-ATT-3', 50000, 50000, 'NGN', 'unpaid', 'invoice', 0, 0, 0, 0, 'guest@example.test', 'pv-att-track-3');

INSERT INTO public.piggyvest_order_account_requests(order_id, merchant_id, reference, wallet_id, expected_amount_kobo, expires_at, status)
VALUES
  -- Order 1: the first account is attached below; its replacement request
  -- is raised only once that account is live and close to expiry.
  ('aa7b0000-0000-4000-8000-000000000010', 'aa7b0000-0000-4000-8000-000000000002', 'pv-att-first', 'wallet-1', 5000000, now() + interval '10 minutes', 'requested'),
  -- Order 3 (control): only a failed earlier request, so attaching still works.
  ('aa7b0000-0000-4000-8000-000000000012', 'aa7b0000-0000-4000-8000-000000000002', 'pv-att-old-failed', 'wallet-1', 5000000, now() + interval '1 day', 'failed'),
  ('aa7b0000-0000-4000-8000-000000000012', 'aa7b0000-0000-4000-8000-000000000002', 'pv-att-control', 'wallet-1', 5000000, now() + interval '1 day', 'requested');

-- Order 2: an earlier payment is held for review; seeded directly with
-- triggers off so the review trigger does not need its own fixtures.
SET LOCAL session_replication_role = replica;
INSERT INTO public.piggyvest_order_account_requests(order_id, merchant_id, reference, wallet_id, expected_amount_kobo, expires_at, status, account_number, received_reference, received_amount_kobo, received_at)
VALUES
  ('aa7b0000-0000-4000-8000-000000000011', 'aa7b0000-0000-4000-8000-000000000002', 'pv-att-in-review', 'wallet-1', 5000000, now() + interval '1 day', 'review', '2000000001', 'pv-att-review-ref', 5000000, now()),
  ('aa7b0000-0000-4000-8000-000000000011', 'aa7b0000-0000-4000-8000-000000000002', 'pv-att-after-review', 'wallet-1', 5000000, now() + interval '1 day', 'requested', NULL, NULL, NULL, NULL);
SET LOCAL session_replication_role = origin;

DO $$
DECLARE
  outcome text;
  claim jsonb;
BEGIN
  outcome := public.attach_piggyvest_order_account('pv-att-first', 'wallet-1', '1000000101', 'Acme/Store', 'POCKET', 'p-first');
  IF outcome <> 'attached' THEN RAISE EXCEPTION 'first account must attach, got %', outcome; END IF;
  claim := public.claim_piggyvest_order_account_inflow('1000000101', 5000000, 'pv-att-pay-1', 'aa7b0000-0000-4000-8000-000000000002');
  IF claim->>'outcome' <> 'received' THEN RAISE EXCEPTION 'first payment must be received, got %', claim; END IF;

  -- Staff asked for a replacement while the first account had under 15
  -- minutes left (the request RPC leaves that active account in place).
  INSERT INTO public.piggyvest_order_account_requests(order_id, merchant_id, reference, wallet_id, expected_amount_kobo, expires_at, status)
  VALUES ('aa7b0000-0000-4000-8000-000000000010', 'aa7b0000-0000-4000-8000-000000000002', 'pv-att-replacement', 'wallet-1', 5000000, now() + interval '1 day', 'requested');

  -- The replacement number arrives before the confirm job runs.
  outcome := public.attach_piggyvest_order_account('pv-att-replacement', 'wallet-1', '1000000102', 'Acme/Store', 'POCKET', 'p-repl');
  IF outcome <> 'order_closed' THEN
    RAISE EXCEPTION 'a received payment must block the replacement, got %', outcome;
  END IF;
  IF (SELECT status FROM public.piggyvest_order_account_requests WHERE reference = 'pv-att-replacement') <> 'failed' THEN
    RAISE EXCEPTION 'the blocked replacement request must be closed';
  END IF;
  IF (SELECT status FROM public.piggyvest_order_account_requests WHERE reference = 'pv-att-first') <> 'received' THEN
    RAISE EXCEPTION 'the received request must stay received';
  END IF;
  IF EXISTS (SELECT 1 FROM public.order_payment_accounts
      WHERE order_id = 'aa7b0000-0000-4000-8000-000000000010' AND account_number = '1000000102') THEN
    RAISE EXCEPTION 'the replacement number must never be published';
  END IF;

  outcome := public.attach_piggyvest_order_account('pv-att-after-review', 'wallet-1', '1000000103', 'Acme/Store', 'POCKET', 'p-review');
  IF outcome <> 'order_closed' THEN
    RAISE EXCEPTION 'a payment in review must block a new number, got %', outcome;
  END IF;
  IF EXISTS (SELECT 1 FROM public.order_payment_accounts
      WHERE order_id = 'aa7b0000-0000-4000-8000-000000000011') THEN
    RAISE EXCEPTION 'no number may be published while a payment is in review';
  END IF;

  outcome := public.attach_piggyvest_order_account('pv-att-control', 'wallet-1', '1000000104', 'Acme/Store', 'POCKET', 'p-control');
  IF outcome <> 'attached' THEN
    RAISE EXCEPTION 'an order with only failed earlier requests must still attach, got %', outcome;
  END IF;
END $$;

ROLLBACK;
