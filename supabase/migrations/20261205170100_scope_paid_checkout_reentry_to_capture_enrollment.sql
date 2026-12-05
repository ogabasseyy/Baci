-- Both Paystack claim routes use the canonical paystack gateway for paid recovery.
-- Keep the transaction writer migration contract self-contained by recreating the
-- function and restoring its explicit grants below, as checked by cleanup-orders.
DROP FUNCTION IF EXISTS public.create_payment_transaction(
  uuid,uuid,numeric,text,text,text,numeric,numeric,text,text,text,jsonb);
CREATE OR REPLACE FUNCTION public.create_payment_transaction(
  p_merchant_id uuid,
  p_order_id uuid,
  p_amount numeric,
  p_currency text,
  p_gateway text,
  p_reference text,
  p_platform_fee numeric,
  p_merchant_amount numeric,
  p_customer_email text,
  p_customer_name text,
  p_session_id text DEFAULT NULL::text,
  p_metadata jsonb DEFAULT '{}'::jsonb
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order_merchant_id uuid;
  v_order_total numeric;
  v_order_amount_paid numeric;
  v_order_wallet_used numeric;
  v_order_current_payment_status text;
  v_order_email text;
  v_net_payable numeric;
  v_max_order_amount numeric;
  v_max_net_payable numeric;
  v_existing_id uuid;
  v_existing_order_id uuid;
  v_existing_merchant_id uuid;
  v_gateway text := lower(trim(COALESCE(p_gateway, '')));
  v_order_payment_status text;
  v_reference text := trim(COALESCE(p_reference, ''));
  v_request_role text := COALESCE(
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF((NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'), ''),
    ''
  );
  v_request_user_id uuid := auth.uid();
BEGIN
  p_currency := upper(btrim(p_currency));

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'order_id_required';
  END IF;
  IF p_merchant_id IS NULL THEN
    RAISE EXCEPTION 'merchant_id_required';
  END IF;
  IF v_reference = '' THEN
    RAISE EXCEPTION 'reference_required';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'amount_invalid';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_order_payment:' || p_order_id::text, 0)
  );

  SELECT
    o.merchant_id,
    o.total,
    o.amount_paid,
    o.wallet_amount_used,
    o.payment_status,
    o.customer_email
    INTO
      v_order_merchant_id,
      v_order_total,
      v_order_amount_paid,
      v_order_wallet_used,
      v_order_current_payment_status,
      v_order_email
  FROM public.orders o
  WHERE o.id = p_order_id
  FOR UPDATE;

  IF v_order_merchant_id IS NULL THEN
    RAISE EXCEPTION 'order_not_found';
  END IF;

  IF v_order_merchant_id <> p_merchant_id THEN
    RAISE EXCEPTION 'merchant_mismatch';
  END IF;

  IF v_request_role <> 'service_role' THEN
    IF v_request_user_id IS NULL THEN
      RAISE EXCEPTION 'authenticated_user_required';
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.merchants m
      WHERE m.id = p_merchant_id
        AND m.user_id = v_request_user_id
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.staff_members sm
      WHERE sm.merchant_id = p_merchant_id
        AND sm.user_id = v_request_user_id
        AND sm.status = 'active'
    ) THEN
      RAISE EXCEPTION 'unauthorized_merchant';
    END IF;
  END IF;

  IF lower(trim(COALESCE(v_order_email, ''))) IS DISTINCT FROM
    lower(trim(COALESCE(p_customer_email, ''))) THEN
    RAISE EXCEPTION 'email_mismatch';
  END IF;

  IF COALESCE(lower(trim(v_order_current_payment_status)), 'unpaid') IN (
       'bnpl_approved',
       'refunded',
       'cancelled',
       'canceled'
     )
     OR (
       lower(trim(COALESCE(v_order_current_payment_status, ''))) = 'paid'
       AND (
         v_gateway <> 'paystack'
         OR NOT EXISTS (
           SELECT 1 FROM private.paid_order_checkout_capture_bindings binding
           WHERE binding.order_id = p_order_id AND binding.reference = v_reference
             AND binding.expected_amount_minor = pg_catalog.round(p_amount * 100)
             AND binding.currency = COALESCE(p_currency,'NGN')
         )
       )
     ) THEN
    RAISE EXCEPTION 'amount_invalid';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM private.paid_order_amendments pa
    WHERE pa.order_id = p_order_id
  ) THEN
    RAISE EXCEPTION 'amendment_payment_open';
  END IF;

  v_max_order_amount := CASE
    WHEN v_gateway = 'klump' THEN pg_catalog.ceil(GREATEST(v_order_total, 0))
    ELSE v_order_total
  END;
  IF v_order_total IS NOT NULL AND p_amount > v_max_order_amount THEN
    RAISE EXCEPTION 'amount_exceeds_total';
  END IF;

  IF v_order_total IS NOT NULL THEN
    -- Keep lock order aligned with 20261031001000 (orders FOR UPDATE -> wallet -> savings_reversal)
    PERFORM pg_catalog.pg_advisory_xact_lock(
      ('x' || pg_catalog.substr(pg_catalog.md5(p_order_id::text), 1, 16))::bit(64)::bigint
    );
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('savings_reversal:' || p_order_id::text, 0)
    );
    v_net_payable := private.credit_direct_net_payable(
      p_order_id,
      p_merchant_id,
      v_order_total,
      v_order_amount_paid,
      v_order_wallet_used,
      v_order_current_payment_status
    );
    IF v_net_payable <= 0 THEN
      RAISE EXCEPTION 'amount_invalid';
    END IF;
    v_max_net_payable := CASE
      WHEN v_gateway = 'klump' THEN pg_catalog.ceil(GREATEST(v_net_payable, 0))
      ELSE v_net_payable
    END;
    IF p_amount > v_max_net_payable THEN
      RAISE EXCEPTION 'amount_exceeds_total';
    END IF;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.transactions t
    WHERE t.order_id = p_order_id
      AND t.merchant_id = p_merchant_id
      AND t.gateway_reference = v_reference
  ) AND (
    lower(trim(COALESCE(v_order_current_payment_status, ''))) = 'bnpl_pending'
    OR EXISTS (
      SELECT 1
      FROM public.transactions t
      WHERE t.order_id = p_order_id
        AND t.transaction_type = 'payment'
        AND t.gateway IN ('klump', 'credit_direct')
        AND t.status IN ('pending', 'processing')
        AND t.gateway_reference IS DISTINCT FROM v_reference
    )
  ) THEN
    RAISE EXCEPTION 'amount_invalid';
  END IF;

  v_order_payment_status := CASE
    WHEN v_gateway IN ('klump', 'credit_direct') THEN 'bnpl_pending'
    ELSE 'pending'
  END;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_reference, 0));

  SELECT t.id, t.order_id, t.merchant_id
    INTO v_existing_id, v_existing_order_id, v_existing_merchant_id
  FROM public.transactions t
  WHERE t.gateway_reference = v_reference
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    IF v_existing_order_id IS DISTINCT FROM p_order_id
      OR v_existing_merchant_id IS DISTINCT FROM p_merchant_id THEN
      RAISE EXCEPTION 'reference_in_use';
    END IF;

    UPDATE public.orders o
    SET
      payment_status = v_order_payment_status,
      currency = COALESCE(p_currency, o.currency),
      updated_at = now()
    WHERE o.id = p_order_id
      AND o.merchant_id = p_merchant_id
      AND o.payment_status NOT IN (
        'paid',
        'partially_paid',
        'bnpl_approved',
        'refunded',
        'cancelled'
      );

    RETURN v_existing_id;
  END IF;

  -- A bound reference can resume an existing payment after a webhook wins the
  -- race. Only capture reconciliation may classify a binding without a payment.
  IF lower(trim(COALESCE(v_order_current_payment_status, ''))) = 'paid' THEN
    RAISE EXCEPTION 'paid_order_capture_requires_reconciliation';
  END IF;

  INSERT INTO public.transactions (
    merchant_id,
    order_id,
    transaction_type,
    amount,
    currency,
    status,
    gateway,
    gateway_reference,
    platform_fee,
    merchant_amount,
    description,
    metadata
  ) VALUES (
    p_merchant_id,
    p_order_id,
    'payment',
    p_amount,
    COALESCE(p_currency, 'NGN'),
    'pending',
    v_gateway,
    v_reference,
    p_platform_fee,
    p_merchant_amount,
    'Payment for order ' || p_order_id::text,
    jsonb_strip_nulls(
      jsonb_build_object(
        'customer_email', p_customer_email,
        'customer_name', p_customer_name,
        'session_id', p_session_id
      ) || COALESCE(p_metadata, '{}'::jsonb)
    )
  )
  RETURNING transactions.id INTO v_existing_id;

  UPDATE public.orders o
  SET
    payment_status = v_order_payment_status,
    currency = COALESCE(p_currency, o.currency),
    updated_at = now()
  WHERE o.id = p_order_id
    AND o.merchant_id = p_merchant_id
    AND o.payment_status NOT IN (
      'paid',
      'partially_paid',
      'bnpl_approved',
      'refunded',
      'cancelled'
    );

  RETURN v_existing_id;
END;
$$;
REVOKE ALL ON FUNCTION public.create_payment_transaction(
  uuid,uuid,numeric,text,text,text,numeric,numeric,text,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_payment_transaction(
  uuid,uuid,numeric,text,text,text,numeric,numeric,text,text,text,jsonb) TO authenticated, service_role;
COMMENT ON FUNCTION public.create_payment_transaction(
  uuid,uuid,numeric,text,text,text,numeric,numeric,text,text,text,jsonb) IS
  'Creates an authorized pending payment transaction with metadata, enforcing net-payable bounds under the order lock and moving BNPL gateways into bnpl_pending.';
