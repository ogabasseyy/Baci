-- PiggyVest invoice accounts: payment-integrity follow-ups (review findings).
--
-- 1. claim_piggyvest_order_account_inflow (body copied from
--    20261128170000_piggyvest_invoice_account_precedence.sql) additionally
--    recomputes the order's live outstanding balance, using the same
--    computation as request_piggyvest_order_account, and files a review
--    instead of claiming when it no longer equals the received amount (staff
--    raised the total after the reservation). Signature, grants and the
--    expiry of the used account row are unchanged.
-- 2. A request moving to status 'review' files one reconciliation_review
--    row (idempotent per PiggyVest reference) from a trigger, so the
--    confirm cron needs no extra privileged call to make a held payment
--    visible to operators.

CREATE OR REPLACE FUNCTION public.claim_piggyvest_order_account_inflow(
  p_account_number text,
  p_amount_kobo bigint,
  p_reference text,
  p_merchant_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
  v_request public.piggyvest_order_account_requests%ROWTYPE;
  v_payment_status text;
  v_cancelled_at timestamptz;
  v_meta jsonb;
  v_total numeric;
  v_amount_paid numeric;
  v_wallet_amount_used numeric;
  v_transaction_paid numeric;
  v_wallet_transaction_paid numeric;
  v_savings_paid numeric;
  v_payable_kobo bigint;
BEGIN
  IF p_account_number IS NULL OR btrim(p_account_number) = ''
     OR p_reference IS NULL OR btrim(p_reference) = '' THEN
    RETURN jsonb_build_object('outcome', 'none');
  END IF;

  SELECT count(*) INTO v_count
  FROM public.piggyvest_order_account_requests
  WHERE account_number = p_account_number;
  IF v_count = 0 THEN
    RETURN jsonb_build_object('outcome', 'none');
  END IF;

  v_meta := jsonb_build_object(
    'account_number', p_account_number,
    'amount_kobo', p_amount_kobo,
    'piggyvest_reference', p_reference
  );

  IF v_count > 1 THEN
    PERFORM public.file_piggyvest_order_inflow_review(
      p_reference, NULL,
      'PiggyVest inflow matched more than one order account request', v_meta);
    RETURN jsonb_build_object('outcome', 'review', 'reason', 'ambiguous');
  END IF;

  SELECT * INTO v_request
  FROM public.piggyvest_order_account_requests
  WHERE account_number = p_account_number
  FOR UPDATE;

  IF v_request.received_reference IS NOT DISTINCT FROM p_reference THEN
    RETURN jsonb_build_object(
      'outcome', 'duplicate',
      'request_id', v_request.id,
      'order_id', v_request.order_id,
      'status', v_request.status);
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_order_payment:' || v_request.order_id::text, 0)
  );

  IF v_request.status <> 'active' THEN
    PERFORM public.file_piggyvest_order_inflow_review(
      p_reference, v_request.order_id,
      'PiggyVest inflow on an account that is not active (' || v_request.status || ')',
      v_meta);
    RETURN jsonb_build_object('outcome', 'review', 'reason', 'not_active');
  END IF;
  IF v_request.merchant_id IS DISTINCT FROM p_merchant_id THEN
    PERFORM public.file_piggyvest_order_inflow_review(
      p_reference, v_request.order_id,
      'PiggyVest inflow merchant is not the permitted merchant', v_meta);
    RETURN jsonb_build_object('outcome', 'review', 'reason', 'merchant');
  END IF;
  IF p_amount_kobo IS DISTINCT FROM v_request.expected_amount_kobo THEN
    PERFORM public.file_piggyvest_order_inflow_review(
      p_reference, v_request.order_id,
      'PiggyVest inflow amount differs from the expected amount',
      v_meta || jsonb_build_object('expected_amount_kobo', v_request.expected_amount_kobo));
    RETURN jsonb_build_object('outcome', 'review', 'reason', 'amount_mismatch');
  END IF;

  SELECT o.payment_status, o.cancelled_at, COALESCE(o.total, 0),
    COALESCE(o.amount_paid, 0), COALESCE(o.wallet_amount_used, 0)
  INTO v_payment_status, v_cancelled_at, v_total, v_amount_paid,
    v_wallet_amount_used
  FROM public.orders AS o
  WHERE o.id = v_request.order_id AND o.merchant_id = v_request.merchant_id;
  IF NOT FOUND
     OR lower(COALESCE(v_payment_status, '')) = 'paid'
     OR v_cancelled_at IS NOT NULL THEN
    PERFORM public.file_piggyvest_order_inflow_review(
      p_reference, v_request.order_id,
      'PiggyVest inflow on an order that is already paid or cancelled', v_meta);
    RETURN jsonb_build_object('outcome', 'review', 'reason', 'order_not_payable');
  END IF;

  -- Live outstanding, same computation as request_piggyvest_order_account:
  -- staff may have raised the total (or another payment landed) after the
  -- reservation, so the reserved amount no longer settles the order. Such a
  -- payment goes to review instead of being claimed as exact.
  SELECT
    COALESCE(sum(COALESCE(t.amount, 0)), 0)::numeric,
    COALESCE(sum(COALESCE(t.amount, 0)) FILTER (
      WHERE lower(COALESCE(t.gateway, '')) IN ('wallet', 'store_credit')
    ), 0)::numeric
  INTO v_transaction_paid, v_wallet_transaction_paid
  FROM public.transactions AS t
  WHERE t.order_id = v_request.order_id
    AND t.merchant_id = v_request.merchant_id
    AND t.transaction_type = 'payment'
    AND t.status IN ('success', 'completed');

  SELECT COALESCE(sum(COALESCE(r.amount, 0)), 0)::numeric
  INTO v_savings_paid
  FROM public.customer_savings_redemptions AS r
  WHERE r.order_id = v_request.order_id
    AND r.merchant_id = v_request.merchant_id
    AND r.metadata ->> 'reversed_at' IS NULL;

  v_payable_kobo := round(greatest(
    v_total - greatest(
      v_amount_paid,
      v_transaction_paid + greatest(
        0,
        v_wallet_amount_used - v_wallet_transaction_paid
      ) + v_savings_paid
    ),
    0
  ) * 100)::bigint;
  IF v_payable_kobo IS DISTINCT FROM p_amount_kobo THEN
    PERFORM public.file_piggyvest_order_inflow_review(
      p_reference, v_request.order_id,
      'PiggyVest inflow no longer matches the order outstanding balance',
      v_meta || jsonb_build_object('outstanding_kobo', v_payable_kobo));
    RETURN jsonb_build_object('outcome', 'review', 'reason', 'outstanding_changed');
  END IF;

  UPDATE public.piggyvest_order_account_requests
  SET status = 'received',
      received_reference = p_reference,
      received_amount_kobo = p_amount_kobo,
      received_at = now(),
      updated_at = now()
  WHERE id = v_request.id;

  -- The account is single use: once its payment is claimed, the order
  -- account row stops being offered for any new payment. Expiring it here
  -- makes every selector (TS and SQL) skip it without further changes; a
  -- paid document still reads it through the historical-expiry allowance.
  UPDATE public.order_payment_accounts
  SET expires_at = now()
  WHERE order_id = v_request.order_id
    AND provider = 'piggyvest'
    AND account_number = p_account_number
    AND (expires_at IS NULL OR expires_at > now());

  RETURN jsonb_build_object(
    'outcome', 'received',
    'request_id', v_request.id,
    'order_id', v_request.order_id,
    'merchant_id', v_request.merchant_id,
    'amount_kobo', p_amount_kobo);
END;
$$;


CREATE OR REPLACE FUNCTION public.file_piggyvest_order_request_review()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.file_piggyvest_order_inflow_review(
    COALESCE(NEW.received_reference, NEW.reference),
    NEW.order_id,
    'PiggyVest order payment held for review',
    jsonb_build_object(
      'request_id', NEW.id,
      'account_number', NEW.account_number,
      'amount_kobo', NEW.received_amount_kobo,
      'expected_amount_kobo', NEW.expected_amount_kobo
    )
  );
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.file_piggyvest_order_request_review()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS piggyvest_order_request_review_trg
  ON public.piggyvest_order_account_requests;
CREATE TRIGGER piggyvest_order_request_review_trg
  AFTER UPDATE OF status ON public.piggyvest_order_account_requests
  FOR EACH ROW
  WHEN (NEW.status = 'review' AND OLD.status IS DISTINCT FROM 'review')
  EXECUTE FUNCTION public.file_piggyvest_order_request_review();


-- 3. request_piggyvest_order_account (body copied from
--    20261128160000_piggyvest_order_account_staff_request.sql) rejects
--    REDVAULT orders.
-- 4. Confirm retry scheduling: attempts / next_attempt_at / last_error, so a
--    persistently failing 'received' request backs off instead of starving
--    newer payments, and is held for review after the attempt cap.

ALTER TABLE public.piggyvest_order_account_requests
  ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS last_error text;

DROP INDEX IF EXISTS public.piggyvest_order_account_requests_received_idx;
CREATE INDEX IF NOT EXISTS piggyvest_order_account_requests_received_idx
  ON public.piggyvest_order_account_requests (next_attempt_at)
  WHERE status = 'received';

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
  v_payment_method text;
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
    o.cancelled_at, o.currency, o.payment_method
  INTO v_merchant_id, v_total, v_amount_paid, v_wallet_amount_used,
    v_payment_status, v_shipping_status, v_cancelled_at, v_currency,
    v_payment_method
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
  -- REDVAULT orders are captured and held through Paystack evidence; a
  -- PiggyVest transfer can never satisfy that, so the order cannot take an
  -- account number payment.
  IF lower(COALESCE(v_payment_method, '')) = 'uba_redvault' THEN
    RETURN jsonb_build_object('outcome', 'ineligible', 'reason', 'payment_method');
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
