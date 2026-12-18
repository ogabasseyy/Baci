-- PiggyVest invoice accounts: never publish a replacement account number
-- while another account's payment for the same order is received (or held
-- for review) but not yet confirmed. The request-time guard in
-- 20261129010000 runs before such a payment can arrive; this repeats the
-- check when the reserve_virtual_account.success webhook attaches the new
-- number, under the same order payment lock. The webhook already treats
-- 'order_closed' as a closed request, so no caller changes.
-- Redefines attach_piggyvest_order_account from 20261128120000; grants are
-- unchanged by CREATE OR REPLACE.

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
  -- A payment already landed on another account for this order (received,
  -- or held for review) but is not confirmed yet, so the order still reads
  -- unpaid. Publishing this number would invite a second payment for the
  -- same balance, so the request closes instead.
  IF EXISTS (
    SELECT 1 FROM public.piggyvest_order_account_requests
    WHERE order_id = v_request.order_id
      AND id <> v_request.id
      AND status IN ('received', 'review')
  ) THEN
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
