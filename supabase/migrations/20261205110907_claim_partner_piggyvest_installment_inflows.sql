-- Accept the signed exact installment amount within the current invoice balance.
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
  IF v_request.partner_installment_key IS NOT NULL THEN
    IF v_request.expires_at <= now() OR NOT private.is_accepted_partner_credit_order(v_request.order_id) THEN
      PERFORM public.file_piggyvest_order_inflow_review(
        p_reference, v_request.order_id, 'PiggyVest partner installment is no longer active', v_meta);
      RETURN jsonb_build_object('outcome', 'review', 'reason', 'not_active');
    END IF;
    v_payable_kobo := round(private.credit_direct_net_payable(
      v_request.order_id, v_request.merchant_id, v_total, v_amount_paid,
      v_wallet_amount_used, v_payment_status) * 100)::bigint;
  END IF;
  IF (v_request.partner_installment_key IS NULL AND v_payable_kobo IS DISTINCT FROM p_amount_kobo)
     OR (v_request.partner_installment_key IS NOT NULL AND p_amount_kobo > v_payable_kobo) THEN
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

  -- Installment instructions are returned only by the exact-amount API.
  -- An invoice PDF must never present them as full-balance bank details.
  IF v_request.partner_installment_key IS NULL THEN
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
  END IF;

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
