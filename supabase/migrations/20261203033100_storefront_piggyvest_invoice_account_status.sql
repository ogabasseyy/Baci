-- Proof-bound status and failure RPCs for Ogabassey storefront PiggyVest
-- proforma invoice account provisioning. Split from
-- 20261203033000_storefront_piggyvest_invoice_account.sql to stay under 300 lines.

CREATE OR REPLACE FUNCTION public.get_storefront_piggyvest_invoice_account_status(
  p_order_id uuid,
  p_tracking_token text,
  p_reference text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  c_merchant_id constant uuid := '6b5cb8a4-5575-456c-b936-8cdfae30db74';
  v_total numeric;
  v_amount_paid numeric;
  v_wallet_amount_used numeric;
  v_transaction_paid numeric;
  v_wallet_transaction_paid numeric;
  v_savings_paid numeric;
  v_payable numeric;
  v_amount_kobo bigint;
  v_reference text := NULLIF(pg_catalog.btrim(COALESCE(p_reference, '')), '');
  v_row public.piggyvest_order_account_requests%ROWTYPE;
BEGIN
  IF p_order_id IS NULL
     OR p_tracking_token IS NULL
     OR pg_catalog.btrim(p_tracking_token) = '' THEN
    RETURN jsonb_build_object('status', 'none');
  END IF;

  SELECT COALESCE(o.total, 0), COALESCE(o.amount_paid, 0),
    COALESCE(o.wallet_amount_used, 0)
  INTO v_total, v_amount_paid, v_wallet_amount_used
  FROM public.orders AS o
  WHERE o.id = p_order_id
    AND o.merchant_id = c_merchant_id
    AND o.tracking_token = p_tracking_token
    AND lower(COALESCE(o.payment_method, '')) = 'invoice';

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'none');
  END IF;

  SELECT
    COALESCE(sum(COALESCE(t.amount, 0)), 0)::numeric,
    COALESCE(sum(COALESCE(t.amount, 0)) FILTER (
      WHERE lower(COALESCE(t.gateway, '')) IN ('wallet', 'store_credit')
    ), 0)::numeric
  INTO v_transaction_paid, v_wallet_transaction_paid
  FROM public.transactions AS t
  WHERE t.order_id = p_order_id
    AND t.merchant_id = c_merchant_id
    AND t.transaction_type = 'payment'
    AND t.status IN ('success', 'completed');

  SELECT COALESCE(sum(COALESCE(r.amount, 0)), 0)::numeric
  INTO v_savings_paid
  FROM public.customer_savings_redemptions AS r
  WHERE r.order_id = p_order_id
    AND r.merchant_id = c_merchant_id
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
    RETURN jsonb_build_object('status', 'none');
  END IF;

  SELECT * INTO v_row
  FROM public.piggyvest_order_account_requests
  WHERE order_id = p_order_id
    AND status = 'active'
    AND account_number IS NOT NULL
    AND expected_amount_kobo = v_amount_kobo
    AND (v_reference IS NULL OR reference = v_reference)
    AND expires_at > now() + interval '15 minutes'
  ORDER BY created_at DESC
  LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'status', 'active',
      'account_number', v_row.account_number,
      'bank_name', v_row.bank_name,
      'account_name', v_row.account_name,
      'expires_at', v_row.expires_at);
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.piggyvest_order_account_requests
    WHERE order_id = p_order_id
      AND status = 'requested'
      AND expected_amount_kobo = v_amount_kobo
      AND (v_reference IS NULL OR reference = v_reference)
      AND created_at > now() - interval '2 minutes'
  ) THEN
    RETURN jsonb_build_object('status', 'pending');
  END IF;

  RETURN jsonb_build_object('status', 'none');
END;
$$;

REVOKE ALL ON FUNCTION public.get_storefront_piggyvest_invoice_account_status(uuid, text, text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_storefront_piggyvest_invoice_account_status(uuid, text, text)
  TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.fail_storefront_piggyvest_invoice_account_request(
  p_order_id uuid,
  p_tracking_token text,
  p_reference text,
  p_worker_proof jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  c_merchant_id constant uuid := '6b5cb8a4-5575-456c-b936-8cdfae30db74';
BEGIN
  IF p_order_id IS NULL
     OR p_tracking_token IS NULL
     OR pg_catalog.btrim(p_tracking_token) = ''
     OR p_reference IS NULL
     OR pg_catalog.btrim(p_reference) = ''
     OR NOT public.storefront_piggyvest_invoice_worker_proof_valid(
       p_worker_proof,
       p_order_id,
       p_tracking_token,
       'fail',
       p_reference
     ) THEN
    RETURN FALSE;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.orders AS o
    WHERE o.id = p_order_id
      AND o.merchant_id = c_merchant_id
      AND o.tracking_token = p_tracking_token
      AND lower(COALESCE(o.payment_method, '')) = 'invoice'
  ) THEN
    RETURN FALSE;
  END IF;

  UPDATE public.piggyvest_order_account_requests
  SET status = 'failed', updated_at = now()
  WHERE order_id = p_order_id
    AND merchant_id = c_merchant_id
    AND reference = p_reference
    AND status = 'requested';

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.fail_storefront_piggyvest_invoice_account_request(uuid, text, text, jsonb)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fail_storefront_piggyvest_invoice_account_request(uuid, text, text, jsonb)
  TO anon, authenticated;
