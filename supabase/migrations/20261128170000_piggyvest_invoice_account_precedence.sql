-- PiggyVest one-time accounts on Ogabassey invoices, stage 3 (precedence).
--
-- 1. private.manual_document_payment_account_snapshot and
--    private.manual_document_renders_payment_account (bodies copied from
--    20260930160350, the latest definitions): provider rank is now
--    piggyvest 0, paystack 1, others 2, mirroring the shared TypeScript
--    selector. A piggyvest row with a NULL expires_at is ineligible (a
--    single-use account is never "always valid"). The 15-minute unpaid
--    expiry buffer is unchanged.
--    private.manual_document_payment_account_output_changed calls the
--    renders function and needs no change.
-- 2. public.claim_piggyvest_order_account_inflow (body copied from
--    20261128120000, the latest definition): when the exact payment is
--    claimed, the order_payment_accounts piggyvest row's expires_at is set
--    to now() so a used account is never offered for a new payment.

CREATE OR REPLACE FUNCTION private.manual_document_payment_account_snapshot(p_order_id uuid)
RETURNS TABLE (
  account_number text, bank_name text, account_name text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT opa.account_number, opa.bank_name, opa.account_name
  FROM public.order_payment_accounts AS opa
  WHERE opa.order_id = p_order_id
    AND (opa.assignment_customer_email_source IS NULL
      OR opa.assignment_customer_email_source <> 'legacy_untrusted')
    AND ((opa.expires_at IS NULL AND opa.provider IS DISTINCT FROM 'piggyvest')
      OR opa.expires_at > now() + interval '15 minutes')
    AND (COALESCE(opa.assigned_at, opa.created_at) IS NULL
      OR COALESCE(opa.assigned_at, opa.created_at) <= now())
  ORDER BY (CASE opa.provider
      WHEN 'piggyvest' THEN 0 WHEN 'paystack' THEN 1 ELSE 2 END) ASC,
    opa.created_at DESC NULLS LAST, opa.account_number DESC, opa.id DESC
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.manual_document_renders_payment_account(
  p_order_id uuid, p_acct public.order_payment_accounts)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_currency text;
BEGIN
  SELECT o.currency INTO v_currency FROM public.orders AS o
  WHERE o.id = p_order_id;
  IF upper(trim(COALESCE(v_currency, 'NGN'))) IS DISTINCT FROM 'NGN' THEN
    RETURN false;
  END IF;
  IF NOT (p_acct.assignment_customer_email_source IS NULL
    OR p_acct.assignment_customer_email_source <> 'legacy_untrusted')
    -- COALESCE: a NULL expiry on a one-time account makes the inner test
    -- NULL, and NOT NULL must still read as ineligible.
    OR NOT COALESCE((p_acct.expires_at IS NULL
        AND p_acct.provider IS DISTINCT FROM 'piggyvest')
      OR p_acct.expires_at > now() + interval '15 minutes', false)
    OR NOT (COALESCE(p_acct.assigned_at, p_acct.created_at) IS NULL
      OR COALESCE(p_acct.assigned_at, p_acct.created_at) <= now()) THEN
    RETURN false;
  END IF;
  RETURN NOT EXISTS (
    SELECT 1
    FROM public.order_payment_accounts AS o
    WHERE o.order_id = p_order_id
      AND o.id IS DISTINCT FROM p_acct.id
      AND (o.assignment_customer_email_source IS NULL
        OR o.assignment_customer_email_source <> 'legacy_untrusted')
      AND ((o.expires_at IS NULL AND o.provider IS DISTINCT FROM 'piggyvest')
        OR o.expires_at > now() + interval '15 minutes')
      AND (COALESCE(o.assigned_at, o.created_at) IS NULL
        OR COALESCE(o.assigned_at, o.created_at) <= now())
      AND (
        -- Provider rank: one-time PiggyVest (0) outranks Paystack (1),
        -- which outranks every other provider (2).
        (CASE o.provider WHEN 'piggyvest' THEN 0 WHEN 'paystack' THEN 1 ELSE 2 END)
          < (CASE p_acct.provider WHEN 'piggyvest' THEN 0 WHEN 'paystack' THEN 1 ELSE 2 END)
        OR (
          (CASE o.provider WHEN 'piggyvest' THEN 0 WHEN 'paystack' THEN 1 ELSE 2 END)
            = (CASE p_acct.provider WHEN 'piggyvest' THEN 0 WHEN 'paystack' THEN 1 ELSE 2 END)
          AND (
            o.created_at > p_acct.created_at
            OR (o.created_at IS NOT NULL AND p_acct.created_at IS NULL)
            OR (
              (o.created_at = p_acct.created_at
                OR (o.created_at IS NULL AND p_acct.created_at IS NULL))
              AND o.account_number > p_acct.account_number
            )
            OR (
              (o.created_at = p_acct.created_at
                OR (o.created_at IS NULL AND p_acct.created_at IS NULL))
              AND o.account_number = p_acct.account_number
              AND o.id > p_acct.id
            )
          )
        )
      )
  );
END;
$$;

REVOKE ALL ON FUNCTION private.manual_document_payment_account_snapshot(uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.manual_document_renders_payment_account(uuid, public.order_payment_accounts)
  FROM PUBLIC, anon, authenticated;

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
