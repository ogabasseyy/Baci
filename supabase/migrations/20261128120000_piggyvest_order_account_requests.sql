-- PiggyVest one-time (disposable) accounts on merchant order invoices, stage 1.
--
-- Money lands in the merchant's own PiggyVest wallet, so a paid transfer is a
-- DIRECT-to-merchant settlement (the PayPal BYOK precedent), never a Baci-held
-- balance. The webhook receiver only ever holds the restricted login
-- baci_piggyvest_webhook_intake, so every webhook-side write is a SECURITY
-- DEFINER function of the piggyvest_webhook_intake schema that delegates to a
-- public function granted to service_role only.
--
-- 1. piggyvest_order_account_requests: one row per reserve request.
-- 2. public.attach_piggyvest_order_account: reserve_virtual_account.success
--    -> order_payment_accounts row (provider = 'piggyvest').
-- 3. public.claim_piggyvest_order_account_inflow: bank-transfer.inflow.success
--    whose recipient account is an order account. Claims the delivery (so it
--    can never reach wallet crediting), validates the exact amount, merchant
--    and unpaid order, and records a durable 'received' receipt. A mismatch
--    files a reconciliation_review and credits nothing.
-- 4. merchant_settlements_gateway_check admits 'piggyvest' (every existing
--    value preserved, taken from 20260723000002).

CREATE TABLE IF NOT EXISTS public.piggyvest_order_account_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders (id) ON DELETE CASCADE,
  merchant_id uuid NOT NULL,
  reference text NOT NULL UNIQUE,
  wallet_id text NOT NULL,
  expected_amount_kobo bigint NOT NULL CHECK (expected_amount_kobo > 0),
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN (
    'requested', 'active', 'failed', 'superseded', 'received', 'review', 'paid'
  )),
  account_number text,
  account_name text,
  bank_name text,
  provider_reference text,
  -- Receipt of the exact payment (status 'received'), then the finalization.
  received_reference text,
  received_amount_kobo bigint,
  received_at timestamptz,
  transaction_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.piggyvest_order_account_requests IS
  'PiggyVest one-time account reservations for order invoices. received = exact payment seen by the webhook, order not yet finalized; paid = order finalized.';

CREATE INDEX IF NOT EXISTS piggyvest_order_account_requests_order_idx
  ON public.piggyvest_order_account_requests (order_id);
CREATE INDEX IF NOT EXISTS piggyvest_order_account_requests_account_idx
  ON public.piggyvest_order_account_requests (account_number)
  WHERE account_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS piggyvest_order_account_requests_received_idx
  ON public.piggyvest_order_account_requests (received_at)
  WHERE status = 'received';

ALTER TABLE public.piggyvest_order_account_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.piggyvest_order_account_requests
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.piggyvest_order_account_requests
  TO service_role;

-- Settlement ledger: admit the 'piggyvest' gateway for direct settlements.
ALTER TABLE public.merchant_settlements
  DROP CONSTRAINT IF EXISTS merchant_settlements_gateway_check;
ALTER TABLE public.merchant_settlements
  ADD CONSTRAINT merchant_settlements_gateway_check
  CHECK (gateway = ANY (ARRAY[
    'paystack',
    'korapay',
    'credit_direct',
    'kuda',
    'manual',
    'juicyway',
    'klump',
    'paypal',
    'piggyvest'
  ]));

-- Attach: reserve_virtual_account.success -> the order's invoice account.
-- Returns attached | existing | unknown_reference | not_requested |
-- wallet_mismatch | expired | order_closed. Never raises for a business
-- outcome, so a replayed or unmatched event is acknowledged.
CREATE OR REPLACE FUNCTION public.attach_piggyvest_order_account(
  p_reference text,
  p_wallet_identifier text,
  p_account_number text,
  p_account_name text,
  p_bank_name text,
  p_provider_reference text
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_request public.piggyvest_order_account_requests%ROWTYPE;
  v_payment_status text;
  v_cancelled_at timestamptz;
BEGIN
  IF p_reference IS NULL OR btrim(p_reference) = ''
     OR p_account_number IS NULL OR btrim(p_account_number) = '' THEN
    RETURN 'unknown_reference';
  END IF;

  SELECT * INTO v_request
  FROM public.piggyvest_order_account_requests
  WHERE reference = p_reference
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN 'unknown_reference';
  END IF;

  IF v_request.status = 'active'
     AND v_request.account_number IS NOT DISTINCT FROM p_account_number THEN
    RETURN 'existing';
  END IF;
  IF v_request.status <> 'requested' THEN
    RETURN 'not_requested';
  END IF;
  IF v_request.wallet_id IS DISTINCT FROM p_wallet_identifier THEN
    RETURN 'wallet_mismatch';
  END IF;
  IF v_request.expires_at <= now() THEN
    UPDATE public.piggyvest_order_account_requests
    SET status = 'failed', updated_at = now()
    WHERE id = v_request.id;
    RETURN 'expired';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_order_payment:' || v_request.order_id::text, 0)
  );
  SELECT o.payment_status, o.cancelled_at
  INTO v_payment_status, v_cancelled_at
  FROM public.orders AS o
  WHERE o.id = v_request.order_id;
  IF NOT FOUND
     OR lower(COALESCE(v_payment_status, '')) = 'paid'
     OR v_cancelled_at IS NOT NULL THEN
    UPDATE public.piggyvest_order_account_requests
    SET status = 'failed', updated_at = now()
    WHERE id = v_request.id;
    RETURN 'order_closed';
  END IF;

  UPDATE public.piggyvest_order_account_requests
  SET status = 'superseded', updated_at = now()
  WHERE order_id = v_request.order_id
    AND id <> v_request.id
    AND status IN ('requested', 'active');

  INSERT INTO public.order_payment_accounts (
    order_id, account_number, bank_name, account_name, provider,
    expires_at, payable_amount, assigned_at
  ) VALUES (
    v_request.order_id,
    p_account_number,
    COALESCE(NULLIF(btrim(p_bank_name), ''), 'Bank transfer'),
    COALESCE(NULLIF(btrim(p_account_name), ''), 'Account'),
    'piggyvest',
    v_request.expires_at,
    (v_request.expected_amount_kobo::numeric / 100),
    now()
  )
  ON CONFLICT (order_id, provider) WHERE provider <> 'paystack'
  DO UPDATE SET
    account_number = EXCLUDED.account_number,
    bank_name = EXCLUDED.bank_name,
    account_name = EXCLUDED.account_name,
    expires_at = EXCLUDED.expires_at,
    payable_amount = EXCLUDED.payable_amount,
    assigned_at = EXCLUDED.assigned_at;

  UPDATE public.piggyvest_order_account_requests
  SET status = 'active',
      account_number = p_account_number,
      account_name = p_account_name,
      bank_name = p_bank_name,
      provider_reference = p_provider_reference,
      updated_at = now()
  WHERE id = v_request.id;
  RETURN 'attached';
END;
$$;

-- Files one open review per PiggyVest reference; a webhook retry is a no-op.
CREATE OR REPLACE FUNCTION public.file_piggyvest_order_inflow_review(
  p_reference text,
  p_order_id uuid,
  p_reason text,
  p_metadata jsonb
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.reconciliation_review (
    issue_type, paystack_ref, order_id, reason, metadata
  ) VALUES (
    'payment_match_ambiguous',
    'piggyvest:' || p_reference,
    p_order_id,
    p_reason,
    COALESCE(p_metadata, '{}'::jsonb)
  );
EXCEPTION WHEN unique_violation THEN
  NULL;
END;
$$;

-- Inflow claim. Returns {outcome: none | received | duplicate | review, ...}.
-- 'none' means the recipient account is not a PiggyVest order account, and is
-- the ONLY outcome that lets the delivery continue to wallet handling.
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

  SELECT o.payment_status, o.cancelled_at
  INTO v_payment_status, v_cancelled_at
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

  UPDATE public.piggyvest_order_account_requests
  SET status = 'received',
      received_reference = p_reference,
      received_amount_kobo = p_amount_kobo,
      received_at = now(),
      updated_at = now()
  WHERE id = v_request.id;
  RETURN jsonb_build_object(
    'outcome', 'received',
    'request_id', v_request.id,
    'order_id', v_request.order_id,
    'merchant_id', v_request.merchant_id,
    'amount_kobo', p_amount_kobo);
END;
$$;

-- Restricted-login wrappers, same shape as the existing intake functions.
CREATE OR REPLACE FUNCTION piggyvest_webhook_intake.order_account_attach(p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    RAISE EXCEPTION 'Invalid attach request' USING ERRCODE = '22023';
  END IF;
  RETURN pg_catalog.jsonb_build_object('outcome', public.attach_piggyvest_order_account(
    p->>'reference', p->>'wallet_identifier', p->>'account_number',
    p->>'account_name', p->>'bank_name', p->>'provider_reference'));
END;
$$;

CREATE OR REPLACE FUNCTION piggyvest_webhook_intake.order_account_claim_inflow(p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    RAISE EXCEPTION 'Invalid inflow request' USING ERRCODE = '22023';
  END IF;
  RETURN public.claim_piggyvest_order_account_inflow(
    p->>'account_number', (p->>'amount_kobo')::bigint, p->>'reference',
    (p->>'merchant_id')::uuid);
END;
$$;

REVOKE ALL ON FUNCTION public.attach_piggyvest_order_account(text, text, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.file_piggyvest_order_inflow_review(text, uuid, text, jsonb)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_piggyvest_order_account_inflow(text, bigint, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.attach_piggyvest_order_account(text, text, text, text, text, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.file_piggyvest_order_inflow_review(text, uuid, text, jsonb)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_piggyvest_order_account_inflow(text, bigint, text, uuid)
  TO service_role;

REVOKE ALL ON FUNCTION piggyvest_webhook_intake.order_account_attach(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION piggyvest_webhook_intake.order_account_claim_inflow(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION piggyvest_webhook_intake.order_account_attach(jsonb)
  TO piggyvest_webhook_intake;
GRANT EXECUTE ON FUNCTION piggyvest_webhook_intake.order_account_claim_inflow(jsonb)
  TO piggyvest_webhook_intake;
