-- Rollback-only regression suite: a GIGL order whose shipping the customer
-- prepays at checkout cannot take a PiggyVest invoice account (the transfer
-- lands in the merchant's wallet, so Baci never retains the tariff and the
-- booking would be refused after payment). Wallet-funded GIGL orders and
-- non-GIGL orders still get an account.
BEGIN;

SELECT pg_catalog.set_config('app.audit_actor_user_id', 'aa7a0000-0000-4000-8000-000000000001', true);
-- Fixture rows are seeded as the service role (order guards refuse other
-- callers); behaviour below switches to an authenticated staff session.
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);
SELECT pg_catalog.set_config('request.jwt.claims', '{"role":"service_role"}', true);

INSERT INTO auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
VALUES ('aa7a0000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'pv-gigl-guard@example.test', 'test', now(), now(), now(), '{}', '{}');

-- The Ogabassey merchant id is hard-coded in the RPC (apps/web/src/config/ogabassey.ts).
INSERT INTO public.merchants(id, user_id, email, business_name, slug)
VALUES ('6b5cb8a4-5575-456c-b936-8cdfae30db74', 'aa7a0000-0000-4000-8000-000000000001', 'pv-gigl-guard@example.test', 'PV GIGL Guard Ogabassey', 'pv-gigl-guard-oga');

INSERT INTO public.orders(id, merchant_id, order_number, subtotal, total, currency, payment_status, payment_method, shipping_fee, discount_amount, amount_paid, wallet_amount_used, customer_email, tracking_token)
VALUES
  ('aa7a0000-0000-4000-8000-000000000010', '6b5cb8a4-5575-456c-b936-8cdfae30db74', 'PV-GIGL-1', 50000, 52500, 'NGN', 'unpaid', 'invoice', 2500, 0, 0, 0, 'guest@example.test', 'pv-gigl-track-1'),
  ('aa7a0000-0000-4000-8000-000000000011', '6b5cb8a4-5575-456c-b936-8cdfae30db74', 'PV-GIGL-2', 50000, 52500, 'NGN', 'unpaid', 'invoice', 2500, 0, 0, 0, 'guest@example.test', 'pv-gigl-track-2'),
  ('aa7a0000-0000-4000-8000-000000000012', '6b5cb8a4-5575-456c-b936-8cdfae30db74', 'PV-GIGL-3', 50000, 52500, 'NGN', 'unpaid', 'invoice', 2500, 0, 0, 0, 'guest@example.test', 'pv-gigl-track-3');

-- The GIGL economics are stamped from a selected quote by a trigger; the
-- fixture sets the stamped columns directly with triggers off.
SET LOCAL session_replication_role = replica;
UPDATE public.orders SET shipping_provider = 'GIGL', shipping_funding_source = 'customer_checkout', shipping_platform_retained_amount = 2500
WHERE id = 'aa7a0000-0000-4000-8000-000000000010';
UPDATE public.orders SET shipping_provider = 'GIGL', shipping_funding_source = 'merchant_wallet', shipping_platform_retained_amount = 0
WHERE id = 'aa7a0000-0000-4000-8000-000000000011';
UPDATE public.orders SET shipping_provider = 'Topship', shipping_funding_source = 'customer_checkout', shipping_platform_retained_amount = 2500
WHERE id = 'aa7a0000-0000-4000-8000-000000000012';
SET LOCAL session_replication_role = origin;

SELECT pg_catalog.set_config('request.jwt.claim.sub', 'aa7a0000-0000-4000-8000-000000000001', true);
SELECT pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
SELECT pg_catalog.set_config('request.jwt.claims', '{"role":"authenticated","sub":"aa7a0000-0000-4000-8000-000000000001"}', true);

DO $$
DECLARE
  r jsonb;
BEGIN
  r := public.request_piggyvest_order_account('aa7a0000-0000-4000-8000-000000000010');
  IF r->>'outcome' <> 'ineligible' OR r->>'reason' <> 'shipping_funding' THEN
    RAISE EXCEPTION 'prepaid GIGL shipping must be ineligible, got %', r;
  END IF;
  IF EXISTS (SELECT 1 FROM public.piggyvest_order_account_requests
      WHERE order_id = 'aa7a0000-0000-4000-8000-000000000010') THEN
    RAISE EXCEPTION 'an ineligible order must not get a request row';
  END IF;

  r := public.request_piggyvest_order_account('aa7a0000-0000-4000-8000-000000000011');
  IF r->>'outcome' <> 'created' THEN
    RAISE EXCEPTION 'wallet-funded GIGL order must get an account, got %', r;
  END IF;

  r := public.request_piggyvest_order_account('aa7a0000-0000-4000-8000-000000000012');
  IF r->>'outcome' <> 'created' THEN
    RAISE EXCEPTION 'non-GIGL order must get an account, got %', r;
  END IF;
END $$;

ROLLBACK;
