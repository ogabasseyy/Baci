-- Rollback-only regression suite: set_storefront_order_payment_due_date enforces
-- allowed due-day presets (1, 3, 7, 14), invoice-only scope, 10-minute freshness,
-- write-once immutability + idempotent replay, and get_order_tracking projects
-- payment_due_date to anon and authenticated callers.
BEGIN;

SELECT pg_catalog.set_config('app.audit_actor_user_id', 'ab9d0000-0000-4000-8000-000000000001', true);
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);
SELECT pg_catalog.set_config('request.jwt.claims', '{"role":"service_role"}', true);

INSERT INTO auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
VALUES ('ab9d0000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'due-date-test@example.test', 'test', now(), now(), now(), '{}', '{}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.merchants(id, user_id, email, business_name, slug)
VALUES ('ab9d0000-0000-4000-8000-000000000002', 'ab9d0000-0000-4000-8000-000000000001', 'due-date-merchant@example.test', 'Due Date Store', 'due-date-store')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.orders(id, merchant_id, order_number, subtotal, total, currency, payment_status, payment_method, shipping_fee, discount_amount, amount_paid, wallet_amount_used, customer_email, tracking_token, created_at)
VALUES
  ('ab9d0000-0000-4000-8000-000000000010', 'ab9d0000-0000-4000-8000-000000000002', 'DUE-1', 50000, 50000, 'NGN', 'unpaid', 'invoice', 0, 0, 0, 0, 'buyer@example.test', 'due-track-1', now()),
  ('ab9d0000-0000-4000-8000-000000000011', 'ab9d0000-0000-4000-8000-000000000002', 'DUE-CARD', 50000, 50000, 'NGN', 'unpaid', 'paystack', 0, 0, 0, 0, 'buyer@example.test', 'due-track-card', now()),
  ('ab9d0000-0000-4000-8000-000000000012', 'ab9d0000-0000-4000-8000-000000000002', 'DUE-STALE', 50000, 50000, 'NGN', 'unpaid', 'invoice', 0, 0, 0, 0, 'buyer@example.test', 'due-track-stale', now() - interval '20 minutes');

DO $$
DECLARE
  v_created_at timestamptz;
  v_expected_date date;
  v_result date;
  v_tracked_due_date date;
BEGIN
  IF NOT has_function_privilege('anon', 'public.set_storefront_order_payment_due_date(uuid,uuid,text,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon must execute set_storefront_order_payment_due_date';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.set_storefront_order_payment_due_date(uuid,uuid,text,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated must execute set_storefront_order_payment_due_date';
  END IF;
  IF NOT has_function_privilege('anon', 'public.get_order_tracking(text,uuid,text,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon must execute get_order_tracking';
  END IF;

  -- Reject unsupported due-day presets.
  v_result := public.set_storefront_order_payment_due_date(
    'ab9d0000-0000-4000-8000-000000000010',
    'ab9d0000-0000-4000-8000-000000000002',
    'due-track-1',
    30
  );
  IF v_result IS NOT NULL THEN
    RAISE EXCEPTION 'unsupported due days (30) must return NULL, got %', v_result;
  END IF;

  -- Reject wrong tracking token.
  v_result := public.set_storefront_order_payment_due_date(
    'ab9d0000-0000-4000-8000-000000000010',
    'ab9d0000-0000-4000-8000-000000000002',
    'wrong-token',
    3
  );
  IF v_result IS NOT NULL THEN
    RAISE EXCEPTION 'wrong tracking token must return NULL, got %', v_result;
  END IF;

  -- Reject non-invoice orders.
  v_result := public.set_storefront_order_payment_due_date(
    'ab9d0000-0000-4000-8000-000000000011',
    'ab9d0000-0000-4000-8000-000000000002',
    'due-track-card',
    3
  );
  IF v_result IS NOT NULL THEN
    RAISE EXCEPTION 'non-invoice order must return NULL, got %', v_result;
  END IF;

  -- Reject stale invoice orders (> 10 minutes old).
  v_result := public.set_storefront_order_payment_due_date(
    'ab9d0000-0000-4000-8000-000000000012',
    'ab9d0000-0000-4000-8000-000000000002',
    'due-track-stale',
    3
  );
  IF v_result IS NOT NULL THEN
    RAISE EXCEPTION 'stale invoice order must return NULL, got %', v_result;
  END IF;

  -- Accept valid preset (3 days) on fresh invoice order.
  SELECT created_at INTO v_created_at
  FROM public.orders
  WHERE id = 'ab9d0000-0000-4000-8000-000000000010';
  v_expected_date := ((v_created_at + make_interval(days => 3)) AT TIME ZONE 'Africa/Lagos')::date;

  v_result := public.set_storefront_order_payment_due_date(
    'ab9d0000-0000-4000-8000-000000000010',
    'ab9d0000-0000-4000-8000-000000000002',
    'due-track-1',
    3
  );
  IF v_result IS DISTINCT FROM v_expected_date THEN
    RAISE EXCEPTION 'expected due date %, got %', v_expected_date, v_result;
  END IF;

  -- Write-once immutability + idempotent replay returns original due date.
  v_result := public.set_storefront_order_payment_due_date(
    'ab9d0000-0000-4000-8000-000000000010',
    'ab9d0000-0000-4000-8000-000000000002',
    'due-track-1',
    14
  );
  IF v_result IS DISTINCT FROM v_expected_date THEN
    RAISE EXCEPTION 'replayed call must preserve original due date %, got %', v_expected_date, v_result;
  END IF;

  -- get_order_tracking projects payment_due_date.
  SELECT payment_due_date INTO v_tracked_due_date
  FROM public.get_order_tracking(
    'due-date-store',
    NULL,
    NULL,
    NULL,
    'due-track-1'
  );
  IF v_tracked_due_date IS DISTINCT FROM v_expected_date THEN
    RAISE EXCEPTION 'get_order_tracking must project payment_due_date %, got %', v_expected_date, v_tracked_due_date;
  END IF;
END $$;

ROLLBACK;
