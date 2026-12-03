-- Worker-proof + token-authenticated RPCs allowing Ogabassey storefront
-- proforma invoice checkout to reserve a 72h PiggyVest (Pocket) one-time
-- account without using service_role. Strictly scoped to Ogabassey
-- (OGABASSEY_MERCHANT_ID) and payment_method = 'invoice', preserving all
-- eligibility guards from 20261202092000_bump_piggyvest_order_account_expiry_72h.sql.

CREATE OR REPLACE FUNCTION public.storefront_piggyvest_invoice_worker_proof_valid(
  p_proof jsonb,
  p_order_id uuid,
  p_tracking_token text,
  p_scope text,
  p_reference text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_version text := COALESCE(p_proof->>'version', '');
  v_scope text := COALESCE(p_proof->>'scope', '');
  v_order_id text := COALESCE(p_proof->>'order_id', '');
  v_tracking_token text := COALESCE(p_proof->>'tracking_token', '');
  v_reference text := COALESCE(p_proof->>'reference', '');
  v_issued_at text := COALESCE(p_proof->>'issued_at', '');
  v_signature text := COALESCE(p_proof->>'signature', '');
  v_issued_at_ts timestamptz;
  v_secret text;
  v_canonical text;
  v_expected_signature text;
BEGIN
  IF pg_catalog.to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
    EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = $1 LIMIT 1'
      INTO v_secret
      USING 'service_role_key';
  END IF;

  IF p_proof IS NULL
     OR v_version <> 'storefront-piggyvest-invoice:v1'
     OR v_scope <> COALESCE(p_scope, '')
     OR v_order_id <> COALESCE(p_order_id::text, '')
     OR v_tracking_token <> COALESCE(pg_catalog.btrim(p_tracking_token), '')
     OR v_reference <> COALESCE(pg_catalog.btrim(p_reference), '')
     OR v_signature !~ '^[0-9a-f]{64}$'
     OR v_issued_at = ''
     OR v_secret IS NULL THEN
    RETURN false;
  END IF;

  BEGIN
    v_issued_at_ts := v_issued_at::timestamptz;
  EXCEPTION WHEN others THEN
    RETURN false;
  END;

  IF v_issued_at_ts < pg_catalog.now() - INTERVAL '5 minutes'
     OR v_issued_at_ts > pg_catalog.now() + INTERVAL '30 seconds' THEN
    RETURN false;
  END IF;

  v_canonical := v_version || E'\n' || v_scope || E'\n' || v_order_id
    || E'\n' || v_tracking_token || E'\n' || v_reference
    || E'\n' || v_issued_at;
  v_expected_signature := pg_catalog.encode(
    extensions.hmac(v_canonical, v_secret, 'sha256'),
    'hex'
  );

  RETURN extensions.digest(v_signature, 'sha256') =
    extensions.digest(v_expected_signature, 'sha256');
END;
$$;

REVOKE ALL ON FUNCTION public.storefront_piggyvest_invoice_worker_proof_valid(
  jsonb, uuid, text, text, text
) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.request_storefront_piggyvest_invoice_account(
  p_order_id uuid,
  p_tracking_token text,
  p_worker_proof jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  c_merchant_id constant uuid := '6b5cb8a4-5575-456c-b936-8cdfae30db74';
  c_wallet_id constant text := '01KANDA7A3TBX63MW1HXH7CPRF';
  c_expiry_minutes constant integer := 4320;
  v_merchant_id uuid;
  v_total numeric;
  v_amount_paid numeric;
  v_wallet_amount_used numeric;
  v_payment_status text;
  v_shipping_status text;
  v_cancelled_at timestamptz;
  v_currency text;
  v_payment_method text;
  v_shipping_provider text;
  v_shipping_funding_source text;
  v_shipping_retained numeric;
  v_transaction_paid numeric;
  v_wallet_transaction_paid numeric;
  v_savings_paid numeric;
  v_payable numeric;
  v_amount_kobo bigint;
  v_active public.piggyvest_order_account_requests%ROWTYPE;
  v_pending_reference text;
  v_reference text;
BEGIN
  IF p_order_id IS NULL
     OR p_tracking_token IS NULL
     OR pg_catalog.btrim(p_tracking_token) = ''
     OR NOT public.storefront_piggyvest_invoice_worker_proof_valid(
       p_worker_proof,
       p_order_id,
       p_tracking_token,
       'request',
       NULL
     ) THEN
    RETURN jsonb_build_object('outcome', 'ineligible', 'reason', 'unauthorized');
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_order_payment:' || p_order_id::text, 0)
  );

  SELECT o.merchant_id, COALESCE(o.total, 0), COALESCE(o.amount_paid, 0),
    COALESCE(o.wallet_amount_used, 0), o.payment_status, o.shipping_status,
    o.cancelled_at, o.currency, o.payment_method, o.shipping_provider,
    o.shipping_funding_source, COALESCE(o.shipping_platform_retained_amount, 0)
  INTO v_merchant_id, v_total, v_amount_paid, v_wallet_amount_used,
    v_payment_status, v_shipping_status, v_cancelled_at, v_currency,
    v_payment_method, v_shipping_provider, v_shipping_funding_source,
    v_shipping_retained
  FROM public.orders AS o
  WHERE o.id = p_order_id
    AND o.merchant_id = c_merchant_id
    AND o.tracking_token = p_tracking_token;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('outcome', 'ineligible', 'reason', 'unauthorized');
  END IF;

  IF lower(COALESCE(v_payment_method, '')) <> 'invoice' THEN
    RETURN jsonb_build_object('outcome', 'ineligible', 'reason', 'payment_method');
  END IF;

  IF v_cancelled_at IS NOT NULL
     OR v_shipping_status IN ('cancelled', 'canceled')
     OR lower(COALESCE(v_payment_status, '')) NOT IN ('pending', 'unpaid', 'partially_paid') THEN
    RETURN jsonb_build_object('outcome', 'ineligible', 'reason', 'order_closed');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.piggyvest_order_account_requests
    WHERE order_id = p_order_id AND status IN ('received', 'review')
  ) THEN
    RETURN jsonb_build_object('outcome', 'ineligible', 'reason', 'payment_received');
  END IF;

  IF upper(btrim(COALESCE(v_shipping_provider, ''))) = 'GIGL'
     AND v_shipping_funding_source = 'customer_checkout'
     AND v_shipping_retained > 0 THEN
    RETURN jsonb_build_object('outcome', 'ineligible', 'reason', 'shipping_funding');
  END IF;

  IF upper(COALESCE(v_currency, 'NGN')) <> 'NGN' THEN
    RETURN jsonb_build_object('outcome', 'ineligible', 'reason', 'currency');
  END IF;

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

  SELECT reference INTO v_pending_reference
  FROM public.piggyvest_order_account_requests
  WHERE order_id = p_order_id
    AND status = 'requested'
    AND expected_amount_kobo = v_amount_kobo
    AND created_at > now() - interval '2 minutes'
  ORDER BY created_at DESC
  LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'outcome', 'pending',
      'reference', v_pending_reference);
  END IF;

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

REVOKE ALL ON FUNCTION public.request_storefront_piggyvest_invoice_account(uuid, text, jsonb)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.request_storefront_piggyvest_invoice_account(uuid, text, jsonb)
  TO anon, authenticated;

REVOKE ALL ON FUNCTION public.get_storefront_piggyvest_invoice_account_status(uuid, text, text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_storefront_piggyvest_invoice_account_status(uuid, text, text)
  TO anon, authenticated;

REVOKE ALL ON FUNCTION public.fail_storefront_piggyvest_invoice_account_request(uuid, text, text, jsonb)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fail_storefront_piggyvest_invoice_account_request(uuid, text, text, jsonb)
  TO anon, authenticated;
