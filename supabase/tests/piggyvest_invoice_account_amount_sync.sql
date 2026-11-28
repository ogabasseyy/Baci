-- Rollback-only regression suite: an unpaid order whose outstanding balance
-- changes after a PiggyVest account was attached stops offering that account.
BEGIN;

SELECT pg_catalog.set_config('app.audit_actor_user_id', 'aa7a0000-0000-4000-8000-000000000001', true);
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);
SELECT pg_catalog.set_config('request.jwt.claims', '{"role":"service_role"}', true);

INSERT INTO auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
VALUES ('aa7a0000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'pv-sync@example.test', 'test', now(), now(), now(), '{}', '{}');

INSERT INTO public.merchants(id, user_id, email, business_name, slug)
VALUES ('aa7a0000-0000-4000-8000-000000000002', 'aa7a0000-0000-4000-8000-000000000001', 'pv-sync@example.test', 'PV Sync Merchant', 'pv-sync');

INSERT INTO public.orders(id, merchant_id, order_number, subtotal, total, currency, payment_status, payment_method, shipping_fee, discount_amount, amount_paid, wallet_amount_used, customer_email, tracking_token)
VALUES
  ('aa7a0000-0000-4000-8000-000000000010', 'aa7a0000-0000-4000-8000-000000000002', 'PV-SYNC-1', 50000, 50000, 'NGN', 'unpaid', 'bank_transfer', 0, 0, 0, 0, 'guest@example.test', 'pv-sync-track-1'),
  ('aa7a0000-0000-4000-8000-000000000011', 'aa7a0000-0000-4000-8000-000000000002', 'PV-SYNC-2', 50000, 50000, 'NGN', 'unpaid', 'bank_transfer', 0, 0, 0, 0, 'guest@example.test', 'pv-sync-track-2'),
  ('aa7a0000-0000-4000-8000-000000000012', 'aa7a0000-0000-4000-8000-000000000002', 'PV-SYNC-3', 50000, 50000, 'NGN', 'unpaid', 'bank_transfer', 0, 0, 0, 0, 'guest@example.test', 'pv-sync-track-3');

INSERT INTO public.piggyvest_order_account_requests(order_id, merchant_id, reference, wallet_id, expected_amount_kobo, expires_at, status)
VALUES
  ('aa7a0000-0000-4000-8000-000000000010', 'aa7a0000-0000-4000-8000-000000000002', 'pv-sync-1', 'wallet-1', 5000000, now() + interval '1 hour', 'requested'),
  ('aa7a0000-0000-4000-8000-000000000011', 'aa7a0000-0000-4000-8000-000000000002', 'pv-sync-2', 'wallet-1', 5000000, now() + interval '1 hour', 'requested'),
  ('aa7a0000-0000-4000-8000-000000000012', 'aa7a0000-0000-4000-8000-000000000002', 'pv-sync-3', 'wallet-1', 5000000, now() + interval '1 hour', 'requested');

DO $$
BEGIN
  IF public.attach_piggyvest_order_account('pv-sync-1', 'wallet-1', '5000000001', 'N', 'B', 'p1') <> 'attached'
    OR public.attach_piggyvest_order_account('pv-sync-2', 'wallet-1', '5000000002', 'N', 'B', 'p2') <> 'attached'
    OR public.attach_piggyvest_order_account('pv-sync-3', 'wallet-1', '5000000003', 'N', 'B', 'p3') <> 'attached' THEN
    RAISE EXCEPTION 'fixture attach failed';
  END IF;
  -- Order 3 has its exact payment claimed: received requests are never touched.
  IF public.claim_piggyvest_order_account_inflow('5000000003', 5000000, 'sync-ref-3', 'aa7a0000-0000-4000-8000-000000000002')->>'outcome' <> 'received' THEN
    RAISE EXCEPTION 'fixture claim failed';
  END IF;

  -- Unrelated column edit: untouched.
  UPDATE public.orders SET customer_email = 'other@example.test'
  WHERE id = 'aa7a0000-0000-4000-8000-000000000010';
  IF (SELECT status FROM public.piggyvest_order_account_requests WHERE reference = 'pv-sync-1') <> 'active'
    OR NOT EXISTS (SELECT 1 FROM public.order_payment_accounts
      WHERE order_id = 'aa7a0000-0000-4000-8000-000000000010' AND provider = 'piggyvest' AND expires_at > now() + interval '30 minutes') THEN
    RAISE EXCEPTION 'unrelated edit must leave the account alone';
  END IF;

  -- Editing the total changes the outstanding: account expired, request superseded.
  UPDATE public.orders SET total = 70000 WHERE id = 'aa7a0000-0000-4000-8000-000000000010';
  IF (SELECT status FROM public.piggyvest_order_account_requests WHERE reference = 'pv-sync-1') <> 'superseded' THEN
    RAISE EXCEPTION 'raised total must supersede the request';
  END IF;
  IF EXISTS (SELECT 1 FROM public.order_payment_accounts
      WHERE order_id = 'aa7a0000-0000-4000-8000-000000000010' AND provider = 'piggyvest' AND expires_at > now()) THEN
    RAISE EXCEPTION 'raised total must expire the piggyvest account';
  END IF;

  -- A total change that leaves the outstanding equal to the reserved amount is a no-op.
  UPDATE public.orders SET total = 50000, amount_paid = 0 WHERE id = 'aa7a0000-0000-4000-8000-000000000011';
  IF (SELECT status FROM public.piggyvest_order_account_requests WHERE reference = 'pv-sync-2') <> 'active' THEN
    RAISE EXCEPTION 'unchanged outstanding must not supersede';
  END IF;

  -- A received request stays received and its account is not expired.
  UPDATE public.orders SET total = 90000 WHERE id = 'aa7a0000-0000-4000-8000-000000000012';
  IF (SELECT status FROM public.piggyvest_order_account_requests WHERE reference = 'pv-sync-3') <> 'received' THEN
    RAISE EXCEPTION 'received request must be untouched';
  END IF;
END $$;

ROLLBACK;
