-- Rollback-only regression suite: get_storefront_piggyvest_invoice_account_status
-- preserves the received/review payment guard so callers checking status while
-- storefront PiggyVest auto-provisioning is disabled never fall back to a
-- competing Paystack DVA after a PiggyVest payment has already arrived or been
-- held for review.
BEGIN;

SELECT pg_catalog.set_config('app.audit_actor_user_id', 'ab8c0000-0000-4000-8000-000000000001', true);
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);
SELECT pg_catalog.set_config('request.jwt.claims', '{"role":"service_role"}', true);

INSERT INTO auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
VALUES ('ab8c0000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'pv-status-guard@example.test', 'test', now(), now(), now(), '{}', '{}')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.merchants(id, user_id, email, business_name, slug)
VALUES ('6b5cb8a4-5575-456c-b936-8cdfae30db74', 'ab8c0000-0000-4000-8000-000000000001', 'ogabassey-status-guard@example.test', 'Ogabassey', 'ogabassey-status-guard')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.orders(id, merchant_id, order_number, subtotal, total, currency, payment_status, payment_method, shipping_fee, discount_amount, amount_paid, wallet_amount_used, customer_email, tracking_token)
VALUES
  ('ab8c0000-0000-4000-8000-000000000010', '6b5cb8a4-5575-456c-b936-8cdfae30db74', 'PV-STAT-1', 50000, 50000, 'NGN', 'unpaid', 'invoice', 0, 0, 0, 0, 'guest@example.test', 'pv-stat-track-1'),
  ('ab8c0000-0000-4000-8000-000000000011', '6b5cb8a4-5575-456c-b936-8cdfae30db74', 'PV-STAT-2', 50000, 50000, 'NGN', 'unpaid', 'invoice', 0, 0, 0, 0, 'guest@example.test', 'pv-stat-track-2'),
  ('ab8c0000-0000-4000-8000-000000000012', '6b5cb8a4-5575-456c-b936-8cdfae30db74', 'PV-STAT-3', 50000, 50000, 'NGN', 'unpaid', 'invoice', 0, 0, 0, 0, 'guest@example.test', 'pv-stat-track-3');

INSERT INTO public.piggyvest_order_account_requests(order_id, merchant_id, reference, wallet_id, expected_amount_kobo, expires_at, status)
VALUES
  ('ab8c0000-0000-4000-8000-000000000010', '6b5cb8a4-5575-456c-b936-8cdfae30db74', 'pv-stat-received', 'wallet-1', 5000000, now() + interval '1 day', 'requested'),
  ('ab8c0000-0000-4000-8000-000000000012', '6b5cb8a4-5575-456c-b936-8cdfae30db74', 'pv-stat-failed', 'wallet-1', 5000000, now() + interval '1 day', 'failed');

SET LOCAL session_replication_role = replica;
INSERT INTO public.piggyvest_order_account_requests(order_id, merchant_id, reference, wallet_id, expected_amount_kobo, expires_at, status, account_number, received_reference, received_amount_kobo, received_at)
VALUES
  ('ab8c0000-0000-4000-8000-000000000011', '6b5cb8a4-5575-456c-b936-8cdfae30db74', 'pv-stat-review', 'wallet-1', 5000000, now() + interval '1 day', 'review', '2000000099', 'pv-stat-review-ref', 5000000, now());
SET LOCAL session_replication_role = origin;

DO $$
DECLARE
  attach_outcome text;
  claim jsonb;
  status_result jsonb;
BEGIN
  attach_outcome := public.attach_piggyvest_order_account('pv-stat-received', 'wallet-1', '1000000201', 'Ogabassey/Store', 'POCKET', 'p-stat-1');
  IF attach_outcome <> 'attached' THEN
    RAISE EXCEPTION 'account must attach, got %', attach_outcome;
  END IF;

  claim := public.claim_piggyvest_order_account_inflow('1000000201', 5000000, 'pv-stat-pay-1', '6b5cb8a4-5575-456c-b936-8cdfae30db74');
  IF claim->>'outcome' <> 'received' THEN
    RAISE EXCEPTION 'payment must be claimed as received, got %', claim;
  END IF;

  status_result := public.get_storefront_piggyvest_invoice_account_status('ab8c0000-0000-4000-8000-000000000010', 'pv-stat-track-1');
  IF status_result->>'status' <> 'received' THEN
    RAISE EXCEPTION 'received payment must return status=received, got %', status_result;
  END IF;

  status_result := public.get_storefront_piggyvest_invoice_account_status('ab8c0000-0000-4000-8000-000000000011', 'pv-stat-track-2');
  IF status_result->>'status' <> 'received' THEN
    RAISE EXCEPTION 'payment in review must return status=received, got %', status_result;
  END IF;

  status_result := public.get_storefront_piggyvest_invoice_account_status('ab8c0000-0000-4000-8000-000000000012', 'pv-stat-track-3');
  IF status_result->>'status' <> 'none' THEN
    RAISE EXCEPTION 'failed-only control order must return status=none, got %', status_result;
  END IF;
END $$;

ROLLBACK;
