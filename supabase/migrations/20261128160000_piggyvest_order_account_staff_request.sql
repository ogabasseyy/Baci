-- PiggyVest one-time accounts on Ogabassey invoices, stage 2: staff request.
--
-- Three SECURITY DEFINER functions, granted to `authenticated` only. Each one
-- authorizes the caller itself with public.check_staff_permission (owner or
-- active staff of the order's merchant; the same helper the existing
-- merchant-authorized reservation RPC uses), so no service-role/admin client
-- is involved on the merchant-facing path.
--
-- 1. request_piggyvest_order_account(order): decides active | pending |
--    created | ineligible and, for created, inserts the 'requested' row the
--    webhook later attaches (stage 1 attach_piggyvest_order_account).
-- 2. fail_piggyvest_order_account_request(reference): marks a still-requested
--    row failed when the provider call is rejected.
-- 3. get_piggyvest_order_account_status(order): minimal read for polling.

CREATE OR REPLACE FUNCTION public.request_piggyvest_order_account(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  -- Ogabassey merchant id, mirrors OGABASSEY_MERCHANT_ID in
  -- apps/web/src/config/ogabassey.ts.
  c_merchant_id constant uuid := '6b5cb8a4-5575-456c-b936-8cdfae30db74';
  -- Ogabassey Expense Profile (Main) wallet, mirrors
  -- OGABASSEY_PIGGYVEST_INVOICE_WALLET_ID. Not a secret.
  c_wallet_id constant text := '01KANDA7A3TBX63MW1HXH7CPRF';
  -- Account lifetime in minutes. UNVERIFIED whether PiggyVest accepts 24h; the
  -- API route must surface a provider rejection and mark the request failed.
  c_expiry_minutes constant integer := 1440;
  v_merchant_id uuid;
  v_total numeric;
  v_amount_paid numeric;
  v_wallet_amount_used numeric;
  v_payment_status text;
  v_shipping_status text;
  v_cancelled_at timestamptz;
  v_currency text;
  v_transaction_paid numeric;
  v_wallet_transaction_paid numeric;
  v_savings_paid numeric;
  v_payable numeric;
  v_amount_kobo bigint;
  v_active public.piggyvest_order_account_requests%ROWTYPE;
  v_reference text;
BEGIN
  IF auth.uid() IS NULL OR p_order_id IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_order_payment:' || p_order_id::text, 0)
  );

  SELECT o.merchant_id, COALESCE(o.total, 0), COALESCE(o.amount_paid, 0),
    COALESCE(o.wallet_amount_used, 0), o.payment_status, o.shipping_status,
    o.cancelled_at, o.currency
  INTO v_merchant_id, v_total, v_amount_paid, v_wallet_amount_used,
    v_payment_status, v_shipping_status, v_cancelled_at, v_currency
  FROM public.orders AS o
  WHERE o.id = p_order_id;

  -- Not found, other merchant and unauthorized all answer the same way.
  IF NOT FOUND
     OR v_merchant_id IS DISTINCT FROM c_merchant_id
     OR NOT public.check_staff_permission(auth.uid(), v_merchant_id, 'orders', 'edit') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  IF v_cancelled_at IS NOT NULL
     OR v_shipping_status IN ('cancelled', 'canceled')
     OR lower(COALESCE(v_payment_status, '')) NOT IN ('pending', 'unpaid', 'partially_paid') THEN
    RETURN jsonb_build_object('outcome', 'ineligible', 'reason', 'order_closed');
  END IF;
  IF upper(COALESCE(v_currency, 'NGN')) <> 'NGN' THEN
    RETURN jsonb_build_object('outcome', 'ineligible', 'reason', 'currency');
  END IF;

  -- Outstanding amount: same computation as reserve_paystack_order_payment_account.
  SELECT
    COALESCE(sum(COALESCE(t.amount, 0)), 0)::numeric,
    COALESCE(sum(COALESCE(t.amount, 0)) FILTER (
      WHERE lower(COALESCE(t.gateway, '')) IN ('wallet', 'store_credit')
    ), 0)::numeric
  INTO v_transaction_paid, v_wallet_transaction_paid
  FROM public.transactions AS t
  WHERE t.order_id = p_order_id
    AND t.merchant_id = v_merchant_id
    AND t.transaction_type = 'payment'
    AND t.status IN ('success', 'completed');

  SELECT COALESCE(sum(COALESCE(r.amount, 0)), 0)::numeric
  INTO v_savings_paid
  FROM public.customer_savings_redemptions AS r
  WHERE r.order_id = p_order_id
    AND r.merchant_id = v_merchant_id
    AND r.metadata ->> 'reversed_at' IS NULL;

  v_payable := greatest(
    v_total - greatest(
      v_amount_paid,
      v_transaction_paid + greatest(
        0,
        v_wallet_amount_used - v_wallet_transaction_paid
      ) + v_savings_paid
    ),
    0
  );
  v_amount_kobo := round(v_payable * 100)::bigint;
  IF v_amount_kobo <= 0 THEN
    RETURN jsonb_build_object('outcome', 'ineligible', 'reason', 'nothing_due');
  END IF;

  -- An active account with enough life left for the same amount is reused.
  SELECT * INTO v_active
  FROM public.piggyvest_order_account_requests
  WHERE order_id = p_order_id
    AND status = 'active'
    AND account_number IS NOT NULL
    AND expected_amount_kobo = v_amount_kobo
    AND expires_at > now() + interval '15 minutes'
  ORDER BY created_at DESC
  LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'outcome', 'active',
      'account_number', v_active.account_number,
      'bank_name', v_active.bank_name,
      'account_name', v_active.account_name,
      'expires_at', v_active.expires_at);
  END IF;

  -- A very recent request is still waiting for its number: do not stack another.
  IF EXISTS (
    SELECT 1 FROM public.piggyvest_order_account_requests
    WHERE order_id = p_order_id
      AND status = 'requested'
      AND expected_amount_kobo = v_amount_kobo
      AND created_at > now() - interval '2 minutes'
  ) THEN
    RETURN jsonb_build_object('outcome', 'pending');
  END IF;

  -- Older unanswered requests can no longer attach (and so cannot supersede
  -- the new one when a late number finally arrives).
  UPDATE public.piggyvest_order_account_requests
  SET status = 'failed', updated_at = now()
  WHERE order_id = p_order_id AND status = 'requested';

  v_reference := 'BACI-PVINV-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 20));
  INSERT INTO public.piggyvest_order_account_requests (
    order_id, merchant_id, reference, wallet_id, expected_amount_kobo,
    expires_at, status
  ) VALUES (
    p_order_id, v_merchant_id, v_reference, c_wallet_id, v_amount_kobo,
    now() + pg_catalog.make_interval(mins => c_expiry_minutes), 'requested'
  );

  RETURN jsonb_build_object(
    'outcome', 'created',
    'reference', v_reference,
    'amount_kobo', v_amount_kobo,
    'expiry_minutes', c_expiry_minutes,
    'wallet_id', c_wallet_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.fail_piggyvest_order_account_request(p_reference text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_request public.piggyvest_order_account_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR p_reference IS NULL OR btrim(p_reference) = '' THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_request
  FROM public.piggyvest_order_account_requests
  WHERE reference = p_reference
  FOR UPDATE;
  -- Unknown reference and unauthorized look identical.
  IF NOT FOUND
     OR NOT public.check_staff_permission(auth.uid(), v_request.merchant_id, 'orders', 'edit') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  IF v_request.status <> 'requested' THEN
    RETURN false;
  END IF;
  UPDATE public.piggyvest_order_account_requests
  SET status = 'failed', updated_at = now()
  WHERE id = v_request.id;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_piggyvest_order_account_status(p_order_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_merchant_id uuid;
  v_request public.piggyvest_order_account_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR p_order_id IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT o.merchant_id INTO v_merchant_id
  FROM public.orders AS o WHERE o.id = p_order_id;
  IF NOT FOUND
     OR NOT public.check_staff_permission(auth.uid(), v_merchant_id, 'orders', 'view') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_request
  FROM public.piggyvest_order_account_requests
  WHERE order_id = p_order_id
  ORDER BY created_at DESC
  LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'none');
  END IF;

  IF v_request.status IN ('received', 'paid') THEN
    RETURN jsonb_build_object('status', 'received');
  END IF;
  IF v_request.status = 'active' AND v_request.expires_at > now() THEN
    RETURN jsonb_build_object(
      'status', 'active',
      'account_number', v_request.account_number,
      'bank_name', v_request.bank_name,
      'account_name', v_request.account_name,
      'expires_at', v_request.expires_at);
  END IF;
  IF v_request.status = 'requested'
     AND v_request.created_at > now() - interval '5 minutes' THEN
    RETURN jsonb_build_object('status', 'pending');
  END IF;
  RETURN jsonb_build_object('status', 'none');
END;
$$;

REVOKE ALL ON FUNCTION public.request_piggyvest_order_account(uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fail_piggyvest_order_account_request(text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_piggyvest_order_account_status(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_piggyvest_order_account(uuid)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.fail_piggyvest_order_account_request(text)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_piggyvest_order_account_status(uuid)
  TO authenticated;
