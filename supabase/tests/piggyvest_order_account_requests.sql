-- Rollback-only regression suite for PiggyVest order-account attach and the
-- inflow claim (reserve_virtual_account.success / bank-transfer.inflow.success).
BEGIN;

SELECT pg_catalog.set_config('app.audit_actor_user_id', 'aa770000-0000-4000-8000-000000000001', true);
SELECT pg_catalog.set_config('request.jwt.claim.role', 'service_role', true);
SELECT pg_catalog.set_config('request.jwt.claims', '{"role":"service_role"}', true);

INSERT INTO auth.users(id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
VALUES ('aa770000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'pv-order-account@example.test', 'test', now(), now(), now(), '{}', '{}');

INSERT INTO public.merchants(id, user_id, email, business_name, slug)
VALUES ('aa770000-0000-4000-8000-000000000002', 'aa770000-0000-4000-8000-000000000001', 'pv-order-account@example.test', 'PV Order Account Merchant', 'pv-order-account');

INSERT INTO public.orders(id, merchant_id, order_number, subtotal, total, currency, payment_status, payment_method, shipping_fee, discount_amount, amount_paid, wallet_amount_used, customer_email, tracking_token)
VALUES
  ('aa770000-0000-4000-8000-000000000010', 'aa770000-0000-4000-8000-000000000002', 'PV-ACC-1', 50000, 50000, 'NGN', 'unpaid', 'bank_transfer', 0, 0, 0, 0, 'guest@example.test', 'pv-acc-track-1'),
  ('aa770000-0000-4000-8000-000000000011', 'aa770000-0000-4000-8000-000000000002', 'PV-ACC-2', 50000, 50000, 'NGN', 'unpaid', 'bank_transfer', 0, 0, 0, 0, 'guest@example.test', 'pv-acc-track-2');

INSERT INTO public.piggyvest_order_account_requests(order_id, merchant_id, reference, wallet_id, expected_amount_kobo, expires_at, status)
VALUES
  ('aa770000-0000-4000-8000-000000000010', 'aa770000-0000-4000-8000-000000000002', 'pv-req-1', 'wallet-1', 5000000, now() + interval '1 hour', 'requested'),
  ('aa770000-0000-4000-8000-000000000011', 'aa770000-0000-4000-8000-000000000002', 'pv-req-2', 'wallet-1', 5000000, now() + interval '1 hour', 'requested');

DO $$
DECLARE
  outcome text;
  claim jsonb;
BEGIN
  IF public.attach_piggyvest_order_account('missing', 'wallet-1', '1000000001', 'N', 'B', 'p1') <> 'unknown_reference' THEN
    RAISE EXCEPTION 'unknown reference must be acknowledged as unknown_reference';
  END IF;
  IF public.attach_piggyvest_order_account('pv-req-1', 'other-wallet', '1000000001', 'N', 'B', 'p1') <> 'wallet_mismatch' THEN
    RAISE EXCEPTION 'wallet mismatch must not attach';
  END IF;
  outcome := public.attach_piggyvest_order_account('pv-req-1', 'wallet-1', '1000000001', 'Acme/Store', 'POCKET', 'p1');
  IF outcome <> 'attached' THEN RAISE EXCEPTION 'expected attached, got %', outcome; END IF;
  IF public.attach_piggyvest_order_account('pv-req-1', 'wallet-1', '1000000001', 'Acme/Store', 'POCKET', 'p1') <> 'existing' THEN
    RAISE EXCEPTION 'replay must answer existing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.order_payment_accounts
      WHERE order_id = 'aa770000-0000-4000-8000-000000000010' AND provider = 'piggyvest'
        AND account_number = '1000000001' AND payable_amount = 50000) THEN
    RAISE EXCEPTION 'order_payment_accounts row not written';
  END IF;
  PERFORM public.attach_piggyvest_order_account('pv-req-2', 'wallet-1', '1000000002', 'Acme/Store', 'POCKET', 'p2');

  -- Unknown account: the only outcome that may fall through to wallets.
  IF public.claim_piggyvest_order_account_inflow('9999999999', 5000000, 'ref-x', 'aa770000-0000-4000-8000-000000000002')->>'outcome' <> 'none' THEN
    RAISE EXCEPTION 'unknown account must answer none';
  END IF;
  -- Wrong amount: review, nothing received.
  claim := public.claim_piggyvest_order_account_inflow('1000000001', 4000000, 'ref-bad', 'aa770000-0000-4000-8000-000000000002');
  IF claim->>'outcome' <> 'review' OR claim->>'reason' <> 'amount_mismatch' THEN
    RAISE EXCEPTION 'amount mismatch must file a review, got %', claim;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.reconciliation_review WHERE paystack_ref = 'piggyvest:ref-bad') THEN
    RAISE EXCEPTION 'review row missing';
  END IF;
  -- Wrong merchant: review.
  IF public.claim_piggyvest_order_account_inflow('1000000001', 5000000, 'ref-m', 'aa770000-0000-4000-8000-0000000000ff')->>'reason' <> 'merchant' THEN
    RAISE EXCEPTION 'foreign merchant must be reviewed';
  END IF;
  -- Exact amount: received, then duplicate on replay.
  claim := public.claim_piggyvest_order_account_inflow('1000000001', 5000000, 'ref-ok', 'aa770000-0000-4000-8000-000000000002');
  IF claim->>'outcome' <> 'received' THEN RAISE EXCEPTION 'exact amount must be received, got %', claim; END IF;
  IF public.claim_piggyvest_order_account_inflow('1000000001', 5000000, 'ref-ok', 'aa770000-0000-4000-8000-000000000002')->>'outcome' <> 'duplicate' THEN
    RAISE EXCEPTION 'replay must be duplicate';
  END IF;
  -- A second, different payment to the used account is reviewed, never received.
  IF public.claim_piggyvest_order_account_inflow('1000000001', 5000000, 'ref-2nd', 'aa770000-0000-4000-8000-000000000002')->>'outcome' <> 'review' THEN
    RAISE EXCEPTION 'second payment on a used account must be reviewed';
  END IF;
  -- Order already paid: review.
  UPDATE public.orders SET payment_status = 'paid' WHERE id = 'aa770000-0000-4000-8000-000000000011';
  IF public.claim_piggyvest_order_account_inflow('1000000002', 5000000, 'ref-paid', 'aa770000-0000-4000-8000-000000000002')->>'reason' <> 'order_not_payable' THEN
    RAISE EXCEPTION 'paid order must be reviewed';
  END IF;
END $$;

-- Authority through the catalog, never by call-and-catch.
DO $$
BEGIN
  IF has_function_privilege('piggyvest_webhook_intake',
      'public.attach_piggyvest_order_account(text,text,text,text,text,text)', 'EXECUTE')
    OR has_function_privilege('piggyvest_webhook_intake',
      'public.claim_piggyvest_order_account_inflow(text,bigint,text,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'intake group must reach order-account RPCs only through wrappers';
  END IF;
  IF has_function_privilege('anon', 'public.attach_piggyvest_order_account(text,text,text,text,text,text)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.claim_piggyvest_order_account_inflow(text,bigint,text,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'client roles must not execute order-account RPCs';
  END IF;
  IF has_table_privilege('authenticated', 'public.piggyvest_order_account_requests', 'SELECT,INSERT,UPDATE,DELETE')
    OR has_table_privilege('anon', 'public.piggyvest_order_account_requests', 'SELECT,INSERT,UPDATE,DELETE') THEN
    RAISE EXCEPTION 'client roles must hold no privilege on the request table';
  END IF;
END $$;

ROLLBACK;
