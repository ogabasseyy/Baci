BEGIN;

INSERT INTO auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
VALUES ('ab9d1000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'tracking-source-owner@example.test', 'test', now(), now(), now(), '{}', '{}');

SELECT pg_catalog.set_config('app.audit_actor_user_id', 'ab9d1000-0000-4000-8000-000000000001', true);

INSERT INTO public.merchants(id, user_id, email, business_name, slug)
VALUES ('ab9d1000-0000-4000-8000-000000000002', 'ab9d1000-0000-4000-8000-000000000001', 'tracking-source-store@example.test', 'Tracking Source Store', 'tracking-source-store');

-- Fixture inserts must satisfy the production storefront route-context guard.
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);
SELECT pg_catalog.set_config('request.jwt.claims', '{"role":"service_role"}', true);

INSERT INTO public.orders(id, merchant_id, order_number, subtotal, total, currency, payment_status, payment_method, shipping_status, source, customer_email, tracking_token)
VALUES
  ('ab9d1000-0000-4000-8000-000000000010', 'ab9d1000-0000-4000-8000-000000000002', 'SRC-1', 50000, 50000, 'NGN', 'paid', 'card', 'pending', 'physical', 'buyer@example.test', 'tracking-source-token'),
  ('ab9d1000-0000-4000-8000-000000000011', 'ab9d1000-0000-4000-8000-000000000002', 'SRC-2', 50000, 50000, 'NGN', 'paid', 'card', 'pending', 'online_store', 'buyer@example.test', 'tracking-storefront-token');

SET LOCAL ROLE anon;
SELECT pg_catalog.set_config('request.jwt.claim.role', 'anon', true);
SELECT pg_catalog.set_config('request.jwt.claims', '{"role":"anon"}', true);

DO $test$
DECLARE
  v_row record;
BEGIN
  SELECT * INTO v_row FROM public.get_order_tracking('tracking-source-store', NULL, NULL, NULL, 'tracking-source-token');
  IF v_row.source IS DISTINCT FROM 'physical' OR v_row.payment_status IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION 'Tracking token did not project the persisted physical source';
  END IF;

  SELECT * INTO v_row FROM public.get_order_tracking('tracking-source-store', 'ab9d1000-0000-4000-8000-000000000011', NULL, 'buyer@example.test', NULL);
  IF v_row.source IS DISTINCT FROM 'online_store' OR v_row.customer_email IS DISTINCT FROM 'bu***@example.test' THEN
    RAISE EXCEPTION 'Email lookup did not project source while preserving email masking';
  END IF;

  IF EXISTS (
    SELECT FROM public.get_order_tracking('tracking-source-store', 'ab9d1000-0000-4000-8000-000000000011', NULL, 'wrong@example.test', NULL)
  ) OR EXISTS (
    SELECT FROM public.get_order_tracking('tracking-source-store', NULL, NULL, NULL, 'wrong-token')
  ) THEN
    RAISE EXCEPTION 'Tracking source leaked without the required proof';
  END IF;
END;
$test$;

ROLLBACK;
