-- Rollback-only regression suite for PiggyVest one-time invoice account
-- precedence (stage 3): provider rank piggyvest > paystack > others in the
-- manual-document SQL selector mirror, NULL-expiry ineligibility, expiry on
-- inflow claim, and the opaque customer-facing provider label.
BEGIN;

SELECT pg_catalog.set_config('app.audit_actor_user_id', 'aa780000-0000-4000-8000-000000000001', true);
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);
SELECT pg_catalog.set_config('request.jwt.claims', '{"role":"service_role"}', true);

CREATE FUNCTION pg_temp.assert_true(p_ok boolean, p_msg text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN RAISE EXCEPTION '%', p_msg; END IF;
END;
$$;

INSERT INTO auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
VALUES ('aa780000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'pv-precedence@example.test', 'test', now(), now(), now(), '{}', '{}');

INSERT INTO public.merchants(id, user_id, email, business_name, slug)
VALUES ('aa780000-0000-4000-8000-000000000002', 'aa780000-0000-4000-8000-000000000001', 'pv-precedence@example.test', 'PV Precedence Merchant', 'pv-precedence');

INSERT INTO public.orders(id, merchant_id, order_number, subtotal, total, currency, payment_status, payment_method, shipping_fee, discount_amount, amount_paid, wallet_amount_used, customer_email, tracking_token)
VALUES
  ('aa780000-0000-4000-8000-000000000010', 'aa780000-0000-4000-8000-000000000002', 'PV-PREC-A', 50000, 50000, 'NGN', 'unpaid', 'bank_transfer', 0, 0, 0, 0, 'guest@example.test', 'pv-prec-track-a'),
  ('aa780000-0000-4000-8000-000000000011', 'aa780000-0000-4000-8000-000000000002', 'PV-PREC-B', 50000, 50000, 'NGN', 'unpaid', 'bank_transfer', 0, 0, 0, 0, 'guest@example.test', 'pv-prec-track-b'),
  ('aa780000-0000-4000-8000-000000000012', 'aa780000-0000-4000-8000-000000000002', 'PV-PREC-C', 50000, 50000, 'NGN', 'unpaid', 'bank_transfer', 0, 0, 0, 0, 'guest@example.test', 'pv-prec-track-c');

-- Order A: the one-time account is OLDER than the Paystack alias, so only
-- the provider rank (not recency) can make it win.
INSERT INTO public.order_payment_accounts(id, order_id, account_number, bank_name, account_name, provider, expires_at, created_at, assigned_at)
VALUES
  ('aa780000-0000-4000-8000-0000000000a1', 'aa780000-0000-4000-8000-000000000010', '2000000001', 'POCKET', 'Acme/Store', 'piggyvest', now() + interval '2 hours', now() - interval '2 hours', now() - interval '2 hours'),
  ('aa780000-0000-4000-8000-0000000000a2', 'aa780000-0000-4000-8000-000000000010', '2000000002', 'Paystack-Titan', 'Shop Ltd/ORD', 'paystack', now() + interval '2 hours', now() - interval '1 hour', now() - interval '1 hour');

SELECT pg_temp.assert_true((SELECT s.account_number = '2000000001' FROM private.manual_document_payment_account_snapshot('aa780000-0000-4000-8000-000000000010') AS s), 'active one-time account outranks Paystack');
SELECT pg_temp.assert_true((SELECT private.manual_document_renders_payment_account('aa780000-0000-4000-8000-000000000010', (SELECT o FROM public.order_payment_accounts AS o WHERE o.id = 'aa780000-0000-4000-8000-0000000000a1'))), 'one-time account renders');
SELECT pg_temp.assert_true((SELECT NOT private.manual_document_renders_payment_account('aa780000-0000-4000-8000-000000000010', (SELECT o FROM public.order_payment_accounts AS o WHERE o.id = 'aa780000-0000-4000-8000-0000000000a2'))), 'Paystack row renders nothing while a one-time account is live');

-- Inside the 15-minute buffer the one-time account reads as expired.
UPDATE public.order_payment_accounts SET expires_at = now() + interval '10 minutes' WHERE id = 'aa780000-0000-4000-8000-0000000000a1';
SELECT pg_temp.assert_true((SELECT s.account_number = '2000000002' FROM private.manual_document_payment_account_snapshot('aa780000-0000-4000-8000-000000000010') AS s), 'one-time account inside the expiry buffer falls back to Paystack');

-- Past expiry falls back to Paystack.
UPDATE public.order_payment_accounts SET expires_at = now() - interval '1 minute' WHERE id = 'aa780000-0000-4000-8000-0000000000a1';
SELECT pg_temp.assert_true((SELECT s.account_number = '2000000002' FROM private.manual_document_payment_account_snapshot('aa780000-0000-4000-8000-000000000010') AS s), 'expired one-time account falls back to Paystack');
SELECT pg_temp.assert_true((SELECT private.manual_document_renders_payment_account('aa780000-0000-4000-8000-000000000010', (SELECT o FROM public.order_payment_accounts AS o WHERE o.id = 'aa780000-0000-4000-8000-0000000000a2'))), 'Paystack renders once the one-time account expired');

-- A NULL expiry is never "always valid" for a one-time account.
UPDATE public.order_payment_accounts SET expires_at = NULL WHERE id = 'aa780000-0000-4000-8000-0000000000a1';
SELECT pg_temp.assert_true((SELECT s.account_number = '2000000002' FROM private.manual_document_payment_account_snapshot('aa780000-0000-4000-8000-000000000010') AS s), 'NULL-expiry one-time account is ineligible');
SELECT pg_temp.assert_true((SELECT NOT private.manual_document_renders_payment_account('aa780000-0000-4000-8000-000000000010', (SELECT o FROM public.order_payment_accounts AS o WHERE o.id = 'aa780000-0000-4000-8000-0000000000a1'))), 'NULL-expiry one-time account renders nothing');

-- A one-time account alone with NULL expiry yields no instructions at all.
INSERT INTO public.order_payment_accounts(order_id, account_number, bank_name, account_name, provider, expires_at, created_at)
VALUES ('aa780000-0000-4000-8000-000000000012', '2000000005', 'POCKET', 'Acme/Store', 'piggyvest', NULL, now() - interval '1 hour');
SELECT pg_temp.assert_true(NOT EXISTS (SELECT 1 FROM private.manual_document_payment_account_snapshot('aa780000-0000-4000-8000-000000000012')), 'lone NULL-expiry one-time account yields no snapshot');

-- Order B: claiming the exact payment expires the one-time account.
INSERT INTO public.piggyvest_order_account_requests(order_id, merchant_id, reference, wallet_id, expected_amount_kobo, expires_at, status, account_number)
VALUES ('aa780000-0000-4000-8000-000000000011', 'aa780000-0000-4000-8000-000000000002', 'pv-prec-req-b', 'wallet-1', 5000000, now() + interval '2 hours', 'active', '2000000003');
INSERT INTO public.order_payment_accounts(order_id, account_number, bank_name, account_name, provider, expires_at, created_at, assigned_at)
VALUES
  ('aa780000-0000-4000-8000-000000000011', '2000000003', 'POCKET', 'Acme/Store', 'piggyvest', now() + interval '2 hours', now() - interval '2 hours', now() - interval '2 hours'),
  ('aa780000-0000-4000-8000-000000000011', '2000000004', 'Paystack-Titan', 'Shop Ltd/ORD', 'paystack', now() + interval '2 hours', now() - interval '1 hour', now() - interval '1 hour');
SELECT pg_temp.assert_true((SELECT s.account_number = '2000000003' FROM private.manual_document_payment_account_snapshot('aa780000-0000-4000-8000-000000000011') AS s), 'unused one-time account is offered');
SELECT pg_temp.assert_true((public.claim_piggyvest_order_account_inflow('2000000003', 5000000, 'pv-prec-ref', 'aa780000-0000-4000-8000-000000000002')->>'outcome') = 'received', 'exact payment is received');
SELECT pg_temp.assert_true((SELECT expires_at <= now() FROM public.order_payment_accounts WHERE order_id = 'aa780000-0000-4000-8000-000000000011' AND provider = 'piggyvest'), 'claim expires the used one-time account');
SELECT pg_temp.assert_true((SELECT s.account_number = '2000000004' FROM private.manual_document_payment_account_snapshot('aa780000-0000-4000-8000-000000000011') AS s), 'used one-time account is never offered again');
-- A replay of the same inflow keeps the (already expired) account untouched.
SELECT pg_temp.assert_true((public.claim_piggyvest_order_account_inflow('2000000003', 5000000, 'pv-prec-ref', 'aa780000-0000-4000-8000-000000000002')->>'outcome') = 'duplicate', 'replay is a duplicate');

-- Non-PiggyVest ordering is unchanged: another provider (provider is NOT
-- NULL, default korapay) still loses to Paystack.
INSERT INTO public.order_payment_accounts(order_id, account_number, bank_name, account_name, provider, expires_at, created_at)
VALUES ('aa780000-0000-4000-8000-000000000012', '2000000006', 'Other', 'Other/ORD', 'korapay', NULL, now() - interval '1 minute'),
       ('aa780000-0000-4000-8000-000000000012', '2000000007', 'Paystack-Titan', 'Shop Ltd/ORD', 'paystack', NULL, now() - interval '3 hours');
SELECT pg_temp.assert_true((SELECT s.account_number = '2000000007' FROM private.manual_document_payment_account_snapshot('aa780000-0000-4000-8000-000000000012') AS s), 'Paystack still outranks other providers');

-- Customer privacy: the tracking projection never names the provider.
DO $$
DECLARE
  v_accounts jsonb;
BEGIN
  SELECT t.payment_accounts INTO v_accounts
  FROM public.get_order_tracking('pv-precedence', NULL, NULL, NULL, 'pv-prec-track-a') AS t;
  IF v_accounts IS NULL OR jsonb_array_length(v_accounts) <> 2 THEN
    RAISE EXCEPTION 'tracking must project both accounts, got %', v_accounts;
  END IF;
  IF v_accounts::text LIKE '%piggyvest%' THEN
    RAISE EXCEPTION 'tracking payment accounts leak the provider name: %', v_accounts;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_accounts) AS a WHERE a->>'provider' = 'one_time')
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_accounts) AS a WHERE a->>'provider' = 'paystack') THEN
    RAISE EXCEPTION 'tracking must label one-time accounts opaquely and keep paystack, got %', v_accounts;
  END IF;
END $$;

-- The customer receipt projection maps the provider in its definition
-- (checked through the catalog; it needs an authenticated customer session).
SELECT pg_temp.assert_true(
  pg_get_functiondef('public.get_customer_order_payment_accounts(uuid[])'::regprocedure) LIKE '%''one_time''%'
  AND has_function_privilege('authenticated', 'public.get_customer_order_payment_accounts(uuid[])', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.get_customer_order_payment_accounts(uuid[])', 'EXECUTE'),
  'customer payment-account RPC maps the provider and keeps its grants');

ROLLBACK;
