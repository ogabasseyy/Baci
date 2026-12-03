-- Rollback-only regression suite for the staff-facing PiggyVest order-account
-- request RPCs (request / fail / status). Grants are asserted through the
-- catalog; behaviour runs as an authenticated owner via JWT claims.
BEGIN;

SELECT pg_catalog.set_config('app.audit_actor_user_id', 'aa780000-0000-4000-8000-000000000001', true);
-- Fixture rows are seeded as the service role (order guards refuse other
-- callers); behaviour below switches to an authenticated staff session.
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);
SELECT pg_catalog.set_config('request.jwt.claims', '{"role":"service_role"}', true);

INSERT INTO auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
VALUES
  ('aa780000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'pv-staff-req-owner@example.test', 'test', now(), now(), now(), '{}', '{}'),
  ('aa780000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'pv-staff-req-other@example.test', 'test', now(), now(), now(), '{}', '{}'),
  ('aa780000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'pv-staff-req-stranger@example.test', 'test', now(), now(), now(), '{}', '{}');

-- The Ogabassey merchant id is hard-coded in the RPC (apps/web/src/config/ogabassey.ts).
INSERT INTO public.merchants(id, user_id, email, business_name, slug)
VALUES
  ('6b5cb8a4-5575-456c-b936-8cdfae30db74', 'aa780000-0000-4000-8000-000000000001', 'pv-staff-req-owner@example.test', 'PV Staff Req Ogabassey', 'pv-staff-req-oga'),
  ('aa780000-0000-4000-8000-000000000002', 'aa780000-0000-4000-8000-000000000003', 'pv-staff-req-other@example.test', 'PV Staff Req Other', 'pv-staff-req-other');

INSERT INTO public.orders(id, merchant_id, order_number, subtotal, total, currency, payment_status, payment_method, shipping_fee, discount_amount, amount_paid, wallet_amount_used, customer_email, tracking_token)
VALUES
  ('aa780000-0000-4000-8000-000000000010', '6b5cb8a4-5575-456c-b936-8cdfae30db74', 'PV-REQ-1', 50000, 50000, 'NGN', 'unpaid', 'bank_transfer', 0, 0, 10000, 0, 'guest@example.test', 'pv-req-track-1'),
  ('aa780000-0000-4000-8000-000000000011', '6b5cb8a4-5575-456c-b936-8cdfae30db74', 'PV-REQ-2', 50000, 50000, 'NGN', 'paid', 'bank_transfer', 0, 0, 50000, 0, 'guest@example.test', 'pv-req-track-2'),
  ('aa780000-0000-4000-8000-000000000012', 'aa780000-0000-4000-8000-000000000002', 'PV-REQ-3', 50000, 50000, 'NGN', 'unpaid', 'bank_transfer', 0, 0, 0, 0, 'guest@example.test', 'pv-req-track-3');

-- Authority through the catalog, never by call-and-catch.
DO $$
DECLARE
  fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.request_piggyvest_order_account(uuid)',
    'public.fail_piggyvest_order_account_request(text)',
    'public.get_piggyvest_order_account_status(uuid)'
  ] LOOP
    IF NOT has_function_privilege('authenticated', fn, 'EXECUTE') THEN
      RAISE EXCEPTION '% must be executable by authenticated', fn;
    END IF;
    IF has_function_privilege('anon', fn, 'EXECUTE') THEN
      RAISE EXCEPTION '% must not be executable by anon', fn;
    END IF;
    IF has_function_privilege('public', fn, 'EXECUTE') THEN
      RAISE EXCEPTION '% must not be executable by PUBLIC', fn;
    END IF;
    IF NOT (SELECT p.prosecdef FROM pg_proc AS p WHERE p.oid = fn::regprocedure) THEN
      RAISE EXCEPTION '% must be SECURITY DEFINER', fn;
    END IF;
  END LOOP;
END $$;

-- Behaviour as the Ogabassey owner.
SELECT pg_catalog.set_config('request.jwt.claim.sub', 'aa780000-0000-4000-8000-000000000001', true);
SELECT pg_catalog.set_config('request.jwt.claim.role', 'authenticated', true);
SELECT pg_catalog.set_config('request.jwt.claims', '{"role":"authenticated","sub":"aa780000-0000-4000-8000-000000000001"}', true);

DO $$
DECLARE
  r jsonb;
  ref text;
  denied boolean;
BEGIN
  r := public.request_piggyvest_order_account('aa780000-0000-4000-8000-000000000010');
  IF r->>'outcome' <> 'created' THEN RAISE EXCEPTION 'expected created, got %', r; END IF;
  -- Outstanding = total 50000 - amount_paid 10000 = 40000 NGN = 4,000,000 kobo.
  IF (r->>'amount_kobo')::bigint <> 4000000 OR (r->>'expiry_minutes')::int <> 4320
     OR r->>'wallet_id' <> '01KANDA7A3TBX63MW1HXH7CPRF'
     OR left(r->>'reference', 11) <> 'BACI-PVINV-' THEN
    RAISE EXCEPTION 'created payload wrong: %', r;
  END IF;
  ref := r->>'reference';

  IF public.request_piggyvest_order_account('aa780000-0000-4000-8000-000000000010')->>'outcome' <> 'pending' THEN
    RAISE EXCEPTION 'a fresh requested row must answer pending';
  END IF;
  IF public.get_piggyvest_order_account_status('aa780000-0000-4000-8000-000000000010')->>'status' <> 'pending' THEN
    RAISE EXCEPTION 'status must be pending';
  END IF;

  -- Webhook attaches the number; the next request returns it as active.
  IF public.attach_piggyvest_order_account(ref, '01KANDA7A3TBX63MW1HXH7CPRF', '3000000001', 'Acme/Ogabassey', 'POCKET', 'p1') <> 'attached' THEN
    RAISE EXCEPTION 'attach failed';
  END IF;
  r := public.request_piggyvest_order_account('aa780000-0000-4000-8000-000000000010');
  IF r->>'outcome' <> 'active' OR r->>'account_number' <> '3000000001' THEN
    RAISE EXCEPTION 'expected active, got %', r;
  END IF;
  IF public.get_piggyvest_order_account_status('aa780000-0000-4000-8000-000000000010')->>'status' <> 'active' THEN
    RAISE EXCEPTION 'status must be active';
  END IF;

  -- A changed outstanding amount creates a new request instead.
  UPDATE public.orders SET amount_paid = 20000 WHERE id = 'aa780000-0000-4000-8000-000000000010';
  r := public.request_piggyvest_order_account('aa780000-0000-4000-8000-000000000010');
  IF r->>'outcome' <> 'created' OR (r->>'amount_kobo')::bigint <> 3000000 THEN
    RAISE EXCEPTION 'amount change must create a new request, got %', r;
  END IF;
  IF NOT public.fail_piggyvest_order_account_request(r->>'reference') THEN
    RAISE EXCEPTION 'requested row must be failable';
  END IF;
  IF public.fail_piggyvest_order_account_request(r->>'reference') THEN
    RAISE EXCEPTION 'second fail must be a no-op';
  END IF;

  -- Paid order is ineligible.
  IF public.request_piggyvest_order_account('aa780000-0000-4000-8000-000000000011')->>'outcome' <> 'ineligible' THEN
    RAISE EXCEPTION 'paid order must be ineligible';
  END IF;

  -- A non-Ogabassey merchant order is forbidden.
  denied := false;
  BEGIN
    PERFORM public.request_piggyvest_order_account('aa780000-0000-4000-8000-000000000012');
  EXCEPTION WHEN insufficient_privilege THEN
    denied := true;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'non-Ogabassey order must be forbidden'; END IF;
END $$;

-- A stranger (no ownership, no staff row) is forbidden on the Ogabassey order.
SELECT pg_catalog.set_config('request.jwt.claim.sub', 'aa780000-0000-4000-8000-000000000005', true);
SELECT pg_catalog.set_config('request.jwt.claims', '{"role":"authenticated","sub":"aa780000-0000-4000-8000-000000000005"}', true);

DO $$
DECLARE
  denied boolean := false;
BEGIN
  BEGIN
    PERFORM public.request_piggyvest_order_account('aa780000-0000-4000-8000-000000000010');
  EXCEPTION WHEN insufficient_privilege THEN
    denied := true;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'stranger must be forbidden (request)'; END IF;
  denied := false;
  BEGIN
    PERFORM public.get_piggyvest_order_account_status('aa780000-0000-4000-8000-000000000010');
  EXCEPTION WHEN insufficient_privilege THEN
    denied := true;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'stranger must be forbidden (status)'; END IF;
END $$;

ROLLBACK;
