-- Pay for Me shareable payment links:
-- - PII-safe opaque token links stored in public.pay_for_me_links (RLS enabled,
--   never reuses tracking_token so requester email, phone, and shipping address
--   are never disclosed to third-party payers).
-- - Proof-bound SECURITY DEFINER RPCs so user-facing Pay for Me APIs run on the
--   normal request/anon Supabase client without service_role.
-- - Supports Pay in Full (Paystack Card/Apple Pay/Google Pay, Korapay, Bank
--   Transfer DVA, Juicyway Crypto) and Pay in Installments (Credit Direct and
--   Oxygen) on a single authoritative order record.

BEGIN;

CREATE TABLE IF NOT EXISTS public.pay_for_me_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE,
  requester_display_name text NOT NULL,
  requester_customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  payer_name text,
  payer_email text,
  note text,
  expires_at timestamptz NOT NULL,
  claimed_by_user_id uuid,
  claimed_by_customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  claimed_for_oxygen_at timestamptz,
  dva_provisioning_started_at timestamptz,
  dva_provisioning_claim_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pay_for_me_links_token_format CHECK (token ~ '^[A-Za-z0-9_-]{24,128}$')
);

CREATE INDEX IF NOT EXISTS idx_pay_for_me_links_merchant_id
  ON public.pay_for_me_links (merchant_id);

CREATE INDEX IF NOT EXISTS idx_pay_for_me_links_requester_customer_id
  ON public.pay_for_me_links (requester_customer_id);

CREATE INDEX IF NOT EXISTS idx_pay_for_me_links_claimed_by_customer_id
  ON public.pay_for_me_links (claimed_by_customer_id);

ALTER TABLE public.pay_for_me_links ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.pay_for_me_links FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.pay_for_me_links TO authenticated;
GRANT ALL ON TABLE public.pay_for_me_links TO service_role;

DROP POLICY IF EXISTS "pay_for_me_links_select_policy" ON public.pay_for_me_links;
CREATE POLICY "pay_for_me_links_select_policy"
  ON public.pay_for_me_links
  FOR SELECT
  TO authenticated
  USING (
    public.has_merchant_access(merchant_id)
    OR requester_customer_id IN (
      SELECT c.id
      FROM public.customers c
      WHERE c.user_id = (SELECT auth.uid())
    )
  );

-- Oxygen borrower identity helper: keeps public.orders.customer_id permanently
-- bound to the original requester while letting Oxygen workflow, activation,
-- recovery, and handoff RPCs resolve the third-party Pay-for-Me borrower once
-- claimed. Returns p_order_customer_id unchanged for all non-Pay-for-Me orders.
CREATE OR REPLACE FUNCTION oxygen_private.order_borrower_customer_id(
  p_order_id uuid,
  p_order_customer_id uuid
)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (
      SELECT l.claimed_by_customer_id
      FROM public.pay_for_me_links l
      WHERE l.order_id = p_order_id
        AND l.claimed_for_oxygen_at IS NOT NULL
        AND l.claimed_by_customer_id IS NOT NULL
      LIMIT 1
    ),
    p_order_customer_id
  );
$$;

REVOKE ALL ON FUNCTION oxygen_private.order_borrower_customer_id(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- Oxygen workflow RLS helper: allows authenticated borrowers to read their own
-- public.oxygen_workflows row without granting direct SELECT access to the
-- requester's public.orders row (which stays owned by requester_customer_id).
CREATE OR REPLACE FUNCTION public.can_read_oxygen_workflow(
  p_order_id uuid,
  p_merchant_id uuid,
  p_customer_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    (SELECT auth.uid()) IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.customers c
      JOIN public.orders o
        ON o.id = p_order_id
       AND o.merchant_id = p_merchant_id
      WHERE c.id = p_customer_id
        AND c.merchant_id = p_merchant_id
        AND c.user_id = (SELECT auth.uid())
        AND oxygen_private.order_borrower_customer_id(o.id, o.customer_id) = c.id
    );
$$;

REVOKE ALL ON FUNCTION public.can_read_oxygen_workflow(uuid, uuid, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_oxygen_workflow(uuid, uuid, uuid)
  TO authenticated;

DROP POLICY IF EXISTS oxygen_workflows_customer_read ON public.oxygen_workflows;
CREATE POLICY oxygen_workflows_customer_read
  ON public.oxygen_workflows
  FOR SELECT
  TO authenticated
  USING (
    public.can_read_oxygen_workflow(order_id, merchant_id, customer_id)
  );

-- Pure helper to derive a PII-safe requester display name ("Bassey O.").
CREATE OR REPLACE FUNCTION private.format_pay_for_me_display_name(p_full_name text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_clean text;
  v_parts text[];
  v_first text;
  v_last text;
BEGIN
  v_clean := pg_catalog.btrim(
    pg_catalog.regexp_replace(COALESCE(p_full_name, ''), '\s+', ' ', 'g')
  );
  IF v_clean = '' OR pg_catalog.strpos(v_clean, '@') > 0 THEN
    RETURN 'Someone';
  END IF;

  v_parts := pg_catalog.string_to_array(v_clean, ' ');
  v_first := pg_catalog.left(v_parts[1], 40);
  IF pg_catalog.array_length(v_parts, 1) IS NULL OR pg_catalog.array_length(v_parts, 1) <= 1 THEN
    RETURN v_first;
  END IF;

  v_last := pg_catalog.upper(pg_catalog.left(v_parts[pg_catalog.array_length(v_parts, 1)], 1));
  IF v_last <> '' THEN
    RETURN v_first || ' ' || v_last || '.';
  END IF;
  RETURN v_first;
END;
$$;

REVOKE ALL ON FUNCTION private.format_pay_for_me_display_name(text)
  FROM PUBLIC, anon, authenticated, service_role;

-- Server-only HMAC verifier for Pay for Me payment transaction writes.
-- Mirrors paystack_dva_reservation_proof_valid using the Vault service_role_key
-- so direct anon PostgREST callers cannot forge pending transactions or fees.
CREATE OR REPLACE FUNCTION private.pay_for_me_tx_proof_valid(
  p_proof jsonb,
  p_order_id uuid,
  p_merchant_id uuid,
  p_gateway text,
  p_reference text,
  p_amount numeric,
  p_currency text,
  p_platform_fee numeric,
  p_merchant_amount numeric,
  p_expected_session_amount text,
  p_expected_session_currency text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_version text := COALESCE(p_proof->>'version', '');
  v_scope text := COALESCE(p_proof->>'scope', '');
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
    OR v_version <> 'pay-for-me-tx:v1'
    OR v_scope <> 'pay_for_me_transaction'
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

  v_canonical := v_version
    || E'\n' || v_scope
    || E'\n' || COALESCE(p_order_id::text, '')
    || E'\n' || COALESCE(p_merchant_id::text, '')
    || E'\n' || pg_catalog.lower(pg_catalog.btrim(COALESCE(p_gateway, '')))
    || E'\n' || pg_catalog.btrim(COALESCE(p_reference, ''))
    || E'\n' || pg_catalog.to_char(COALESCE(p_amount, 0), 'FM999999999999990.00')
    || E'\n' || pg_catalog.upper(pg_catalog.btrim(COALESCE(p_currency, '')))
    || E'\n' || pg_catalog.to_char(COALESCE(p_platform_fee, 0), 'FM999999999999990.00')
    || E'\n' || pg_catalog.to_char(COALESCE(p_merchant_amount, 0), 'FM999999999999990.00')
    || E'\n' || COALESCE(p_expected_session_amount, '')
    || E'\n' || COALESCE(p_expected_session_currency, '')
    || E'\n' || v_issued_at;

  v_expected_signature := pg_catalog.encode(
    extensions.hmac(v_canonical, v_secret, 'sha256'),
    'hex'
  );

  RETURN extensions.digest(v_signature, 'sha256') =
    extensions.digest(v_expected_signature, 'sha256');
END;
$$;

REVOKE ALL ON FUNCTION private.pay_for_me_tx_proof_valid(
  jsonb, uuid, uuid, text, text, numeric, text, numeric, numeric, text, text
) FROM PUBLIC, anon, authenticated, service_role;

-- Server-only HMAC verifier for Pay for Me provider-confirmed wedge-sweep markers.
-- Prevents direct anon PostgREST callers holding a shared link from planting
-- guest_provider_confirmed without server-side gateway verification.
CREATE OR REPLACE FUNCTION private.pay_for_me_confirm_proof_valid(
  p_proof jsonb,
  p_token text,
  p_gateway_reference text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_version text := COALESCE(p_proof->>'version', '');
  v_scope text := COALESCE(p_proof->>'scope', '');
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
    OR v_version <> 'pay-for-me-confirm:v1'
    OR v_scope <> 'pay_for_me_provider_confirm'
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

  v_canonical := v_version
    || E'\n' || v_scope
    || E'\n' || pg_catalog.btrim(COALESCE(p_token, ''))
    || E'\n' || pg_catalog.btrim(COALESCE(p_gateway_reference, ''))
    || E'\n' || v_issued_at;

  v_expected_signature := pg_catalog.encode(
    extensions.hmac(v_canonical, v_secret, 'sha256'),
    'hex'
  );

  RETURN extensions.digest(v_signature, 'sha256') =
    extensions.digest(v_expected_signature, 'sha256');
END;
$$;

REVOKE ALL ON FUNCTION private.pay_for_me_confirm_proof_valid(
  jsonb, text, text
) FROM PUBLIC, anon, authenticated, service_role;

-- Server-only HMAC verifier for Pay for Me order-level DVA provisioning leases.
CREATE OR REPLACE FUNCTION private.pay_for_me_dva_claim_proof_valid(
  p_proof jsonb,
  p_token text,
  p_claim_id uuid,
  p_release boolean
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_version text := COALESCE(p_proof->>'version', '');
  v_scope text := COALESCE(p_proof->>'scope', '');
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
    OR p_claim_id IS NULL
    OR v_version <> 'pay-for-me-dva-claim:v1'
    OR v_scope <> 'pay_for_me_dva_claim'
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

  v_canonical := v_version
    || E'\n' || v_scope
    || E'\n' || pg_catalog.btrim(COALESCE(p_token, ''))
    || E'\n' || p_claim_id::text
    || E'\n' || CASE WHEN COALESCE(p_release, false) THEN 'true' ELSE 'false' END
    || E'\n' || v_issued_at;

  v_expected_signature := pg_catalog.encode(
    extensions.hmac(v_canonical, v_secret, 'sha256'),
    'hex'
  );

  RETURN extensions.digest(v_signature, 'sha256') =
    extensions.digest(v_expected_signature, 'sha256');
END;
$$;

REVOKE ALL ON FUNCTION private.pay_for_me_dva_claim_proof_valid(
  jsonb, text, uuid, boolean
) FROM PUBLIC, anon, authenticated, service_role;

-- 1. Create or idempotently fetch a Pay for Me link right after order creation.
CREATE OR REPLACE FUNCTION public.create_storefront_pay_for_me_link(
  p_order_id uuid,
  p_merchant_id uuid,
  p_tracking_token text,
  p_payer_name text DEFAULT NULL,
  p_payer_email text DEFAULT NULL,
  p_note text DEFAULT NULL
)
RETURNS TABLE (
  token text,
  expires_at timestamptz,
  requester_display_name text,
  payer_name text,
  note text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order record;
  v_existing record;
  v_token text;
  v_display_name text;
  v_payer_name text;
  v_payer_email text;
  v_note text;
  v_expires_at timestamptz;
BEGIN
  IF p_order_id IS NULL
     OR p_merchant_id IS NULL
     OR NULLIF(pg_catalog.btrim(COALESCE(p_tracking_token, '')), '') IS NULL THEN
    RETURN;
  END IF;

  SELECT
    o.id,
    o.merchant_id,
    o.customer_id,
    o.customer_name,
    o.payment_method,
    o.created_at
  INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
    AND o.merchant_id = p_merchant_id
    AND o.tracking_token = p_tracking_token
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Idempotent replay returns the persisted link even after the 10-minute
  -- creation window (or after an Oxygen claim changed orders.payment_method).
  SELECT
    l.token,
    l.expires_at,
    l.requester_display_name,
    l.payer_name,
    l.note
  INTO v_existing
  FROM public.pay_for_me_links l
  WHERE l.order_id = v_order.id
  LIMIT 1;

  IF FOUND THEN
    token := v_existing.token;
    expires_at := v_existing.expires_at;
    requester_display_name := v_existing.requester_display_name;
    payer_name := v_existing.payer_name;
    note := v_existing.note;
    RETURN NEXT;
    RETURN;
  END IF;

  IF pg_catalog.lower(pg_catalog.btrim(COALESCE(v_order.payment_method, ''))) <> 'payforme'
     OR v_order.created_at < pg_catalog.now() - INTERVAL '10 minutes' THEN
    RETURN;
  END IF;

  v_display_name := private.format_pay_for_me_display_name(v_order.customer_name);
  v_payer_name := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_payer_name, '')), 100), '');
  v_payer_email := NULLIF(pg_catalog.lower(pg_catalog.left(pg_catalog.btrim(COALESCE(p_payer_email, '')), 254)), '');
  v_note := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_note, '')), 300), '');
  v_token := 'pfm_' || pg_catalog.encode(extensions.gen_random_bytes(16), 'hex');
  v_expires_at := v_order.created_at + INTERVAL '7 days';

  INSERT INTO public.pay_for_me_links (
    order_id,
    merchant_id,
    token,
    requester_display_name,
    requester_customer_id,
    payer_name,
    payer_email,
    note,
    expires_at
  ) VALUES (
    v_order.id,
    v_order.merchant_id,
    v_token,
    v_display_name,
    v_order.customer_id,
    v_payer_name,
    v_payer_email,
    v_note,
    v_expires_at
  )
  ON CONFLICT (order_id) DO NOTHING;

  RETURN QUERY
  SELECT
    l.token,
    l.expires_at,
    l.requester_display_name,
    l.payer_name,
    l.note
  FROM public.pay_for_me_links l
  WHERE l.order_id = v_order.id
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.create_storefront_pay_for_me_link(uuid, uuid, text, text, text, text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_storefront_pay_for_me_link(uuid, uuid, text, text, text, text)
  TO anon, authenticated;

-- 2. PII-safe public read model for the payer landing page (/pay-for-me/[token]).
CREATE OR REPLACE FUNCTION public.get_storefront_pay_for_me_request(
  p_merchant_slug text,
  p_token text
)
RETURNS TABLE (
  order_id uuid,
  order_number text,
  merchant_id uuid,
  merchant_slug text,
  merchant_business_name text,
  merchant_logo_url text,
  merchant_country text,
  merchant_support_email text,
  merchant_support_phone text,
  requester_display_name text,
  payer_name text,
  note text,
  currency text,
  subtotal numeric,
  shipping_fee numeric,
  tax_amount numeric,
  discount_amount numeric,
  gift_wrapping_fee numeric,
  total numeric,
  amount_paid numeric,
  outstanding_balance numeric,
  retained_shipping_kobo bigint,
  payment_status text,
  shipping_status text,
  payment_method text,
  expires_at timestamptz,
  is_expired boolean,
  is_paid boolean,
  is_cancelled boolean,
  has_gateway_attempt boolean,
  has_local_credit boolean,
  oxygen_claimed boolean,
  oxygen_claimed_by_me boolean,
  paystack_enabled boolean,
  paystack_subaccount_configured boolean,
  korapay_enabled boolean,
  wallet_paystack_dva_enabled boolean,
  juicyway_enabled boolean,
  credit_direct_enabled boolean,
  credit_direct_min_amount numeric,
  credit_direct_max_amount numeric,
  oxygen_enabled boolean,
  oxygen_available boolean,
  items jsonb,
  virtual_account jsonb,
  pending_crypto_payment jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_slug text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_merchant_slug, '')));
  v_token text := pg_catalog.btrim(COALESCE(p_token, ''));
BEGIN
  IF v_slug = '' OR v_token = '' OR v_token !~ '^[A-Za-z0-9_-]{24,128}$' THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    o.id AS order_id,
    o.order_number,
    m.id AS merchant_id,
    m.slug AS merchant_slug,
    m.business_name AS merchant_business_name,
    m.logo_url AS merchant_logo_url,
    m.country AS merchant_country,
    m.support_email AS merchant_support_email,
    COALESCE(m.support_phone, m.phone) AS merchant_support_phone,
    l.requester_display_name,
    l.payer_name,
    l.note,
    COALESCE(NULLIF(pg_catalog.upper(pg_catalog.btrim(o.currency)), ''), 'NGN') AS currency,
    COALESCE(o.subtotal, 0) AS subtotal,
    COALESCE(o.shipping_fee, 0) AS shipping_fee,
    COALESCE(o.tax_amount, 0) AS tax_amount,
    COALESCE(o.discount_amount, 0) AS discount_amount,
    COALESCE(o.gift_wrapping_fee, 0) AS gift_wrapping_fee,
    COALESCE(o.total, 0) AS total,
    COALESCE(o.amount_paid, 0) AS amount_paid,
    CASE
      WHEN pg_catalog.lower(COALESCE(o.payment_status, '')) IN ('paid', 'bnpl_approved') THEN 0::numeric
      ELSE GREATEST(
        COALESCE(
          private.credit_direct_net_payable(
            o.id,
            o.merchant_id,
            o.total,
            o.amount_paid,
            o.wallet_amount_used,
            o.payment_status
          ),
          0
        ),
        0
      )
    END AS outstanding_balance,
    pg_catalog.round(
      COALESCE(private.gigl_order_remaining_retained_shipping(o.id, o.merchant_id), 0) * 100
    )::bigint AS retained_shipping_kobo,
    o.payment_status,
    o.shipping_status,
    o.payment_method,
    l.expires_at,
    (l.expires_at <= pg_catalog.now()) AS is_expired,
    (pg_catalog.lower(COALESCE(o.payment_status, '')) IN ('paid', 'bnpl_approved')) AS is_paid,
    (
      o.cancelled_at IS NOT NULL
      OR pg_catalog.lower(COALESCE(o.shipping_status, '')) IN ('cancelled', 'canceled')
      OR pg_catalog.lower(COALESCE(o.payment_status, '')) IN ('cancelled', 'canceled', 'refunded')
    ) AS is_cancelled,
    EXISTS (
      SELECT 1
      FROM public.transactions t
      WHERE t.order_id = o.id
        AND t.transaction_type = 'payment'
    ) AS has_gateway_attempt,
    (
      COALESCE(o.wallet_amount_used, 0) > 0
      OR EXISTS (
        SELECT 1
        FROM public.customer_wallet_transactions wt
        WHERE wt.source_id = o.id
          AND wt.source_type = 'order_redemption'
          AND wt.type = 'redemption'
      )
      OR EXISTS (
        SELECT 1
        FROM public.customer_savings_redemptions sr
        WHERE sr.order_id = o.id
      )
    ) AS has_local_credit,
    (l.claimed_for_oxygen_at IS NOT NULL) AS oxygen_claimed,
    (auth.uid() IS NOT NULL AND l.claimed_by_user_id = auth.uid()) AS oxygen_claimed_by_me,
    COALESCE(s.paystack_enabled, true) AS paystack_enabled,
    (NULLIF(pg_catalog.btrim(COALESCE(m.paystack_subaccount_code, '')), '') IS NOT NULL) AS paystack_subaccount_configured,
    COALESCE(s.korapay_enabled, false) AS korapay_enabled,
    COALESCE(s.wallet_paystack_dva_enabled, false) AS wallet_paystack_dva_enabled,
    COALESCE(s.juicyway_enabled, false) AS juicyway_enabled,
    COALESCE(s.credit_direct_enabled, false) AS credit_direct_enabled,
    COALESCE(s.credit_direct_min_amount, 10000)::numeric AS credit_direct_min_amount,
    COALESCE(s.credit_direct_max_amount, 5000000)::numeric AS credit_direct_max_amount,
    COALESCE(s.oxygen_enabled, false) AS oxygen_enabled,
    public.oxygen_storefront_pilot_available(m.id) AS oxygen_available,
    COALESCE(
      (
        SELECT pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'id', oi.id,
            'name', oi.name,
            'variant_name', oi.variant_name,
            'condition', oi.condition,
            'quantity', oi.quantity,
            'price', oi.price,
            'image_url', COALESCE(
              NULLIF(pg_catalog.btrim(COALESCE(oi.image_url, '')), ''),
              CASE
                WHEN pg_catalog.jsonb_typeof(p.images) = 'array' AND pg_catalog.jsonb_array_length(p.images) > 0
                THEN COALESCE(p.images->0->>'url', p.images->>0)
                ELSE NULL
              END
            )
          )
          ORDER BY oi.line_id NULLS LAST, oi.id
        )
        FROM public.order_items oi
        LEFT JOIN public.products p ON p.id = oi.product_id
        WHERE oi.order_id = o.id
      ),
      '[]'::jsonb
    ) AS items,
    (
      SELECT pg_catalog.jsonb_build_object(
        'account_number', opa.account_number,
        'bank_name', opa.bank_name,
        'account_name', opa.account_name,
        'expires_at', opa.expires_at
      )
      FROM public.order_payment_accounts opa
      WHERE opa.order_id = o.id
        AND opa.provider = 'paystack'
        AND COALESCE(
          opa.expires_at,
          opa.assigned_at + INTERVAL '90 minutes',
          opa.created_at + INTERVAL '90 minutes'
        ) > pg_catalog.now()
      ORDER BY opa.created_at DESC NULLS LAST
      LIMIT 1
    ) AS virtual_account,
    (
      SELECT pg_catalog.jsonb_build_object(
        'address', t.metadata->>'crypto_address',
        'chain', COALESCE(NULLIF(t.metadata->>'crypto_chain', ''), 'TRX'),
        'currency', COALESCE(NULLIF(t.metadata->>'crypto_currency', ''), 'USDT'),
        'crypto_amount', COALESCE(
          NULLIF(t.metadata->>'crypto_amount', ''),
          CASE
            WHEN COALESCE(t.metadata->>'juicyway_expected_amount', '') ~ '^[0-9]+$'
            THEN pg_catalog.to_char((t.metadata->>'juicyway_expected_amount')::numeric / 100.0, 'FM999999990.00')
            ELSE ''
          END
        ),
        'confirmation_time', COALESCE(t.metadata->>'crypto_confirmation_time', ''),
        'reference', t.gateway_reference
      )
      FROM public.transactions t
      WHERE t.order_id = o.id
        AND t.transaction_type = 'payment'
        AND t.gateway = 'juicyway'
        AND t.status = 'pending'
        AND NULLIF(pg_catalog.btrim(COALESCE(t.metadata->>'crypto_address', '')), '') IS NOT NULL
      ORDER BY t.created_at DESC
      LIMIT 1
    ) AS pending_crypto_payment
  FROM public.pay_for_me_links l
  JOIN public.orders o ON o.id = l.order_id
  JOIN public.merchants m ON m.id = l.merchant_id
  LEFT JOIN public.merchant_feature_settings s ON s.merchant_id = m.id
  WHERE l.token = v_token
    AND pg_catalog.lower(m.slug) = v_slug
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.get_storefront_pay_for_me_request(text, text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_storefront_pay_for_me_request(text, text)
  TO anon, authenticated;

-- 3. Server-route payment initialization context (no service_role needed, no PII).
CREATE OR REPLACE FUNCTION public.get_pay_for_me_payment_context(
  p_merchant_slug text,
  p_token text
)
RETURNS TABLE (
  order_id uuid,
  order_number text,
  merchant_id uuid,
  merchant_slug text,
  merchant_business_name text,
  paystack_subaccount_code text,
  currency text,
  outstanding_balance numeric,
  retained_shipping_kobo bigint,
  payment_status text,
  shipping_status text,
  payment_method text,
  is_expired boolean,
  is_cancelled boolean,
  oxygen_claimed boolean,
  paystack_enabled boolean,
  korapay_enabled boolean,
  wallet_paystack_dva_enabled boolean,
  juicyway_enabled boolean,
  preferred_local_gateway text,
  preferred_international_gateway text,
  existing_dva jsonb,
  pending_crypto_payment jsonb,
  items jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_slug text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_merchant_slug, '')));
  v_token text := pg_catalog.btrim(COALESCE(p_token, ''));
BEGIN
  IF v_slug = '' OR v_token = '' OR v_token !~ '^[A-Za-z0-9_-]{24,128}$' THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    o.id AS order_id,
    o.order_number,
    m.id AS merchant_id,
    m.slug AS merchant_slug,
    m.business_name AS merchant_business_name,
    NULLIF(pg_catalog.btrim(COALESCE(m.paystack_subaccount_code, '')), '') AS paystack_subaccount_code,
    COALESCE(NULLIF(pg_catalog.upper(pg_catalog.btrim(o.currency)), ''), 'NGN') AS currency,
    GREATEST(
      COALESCE(
        private.credit_direct_net_payable(
          o.id,
          o.merchant_id,
          o.total,
          o.amount_paid,
          o.wallet_amount_used,
          o.payment_status
        ),
        0
      ),
      0
    ) AS outstanding_balance,
    pg_catalog.round(
      COALESCE(private.gigl_order_remaining_retained_shipping(o.id, o.merchant_id), 0) * 100
    )::bigint AS retained_shipping_kobo,
    o.payment_status,
    o.shipping_status,
    o.payment_method,
    (l.expires_at <= pg_catalog.now()) AS is_expired,
    (
      o.cancelled_at IS NOT NULL
      OR pg_catalog.lower(COALESCE(o.shipping_status, '')) IN ('cancelled', 'canceled')
      OR pg_catalog.lower(COALESCE(o.payment_status, '')) IN ('cancelled', 'canceled', 'refunded')
    ) AS is_cancelled,
    (l.claimed_for_oxygen_at IS NOT NULL) AS oxygen_claimed,
    COALESCE(s.paystack_enabled, true) AS paystack_enabled,
    COALESCE(s.korapay_enabled, false) AS korapay_enabled,
    COALESCE(s.wallet_paystack_dva_enabled, false) AS wallet_paystack_dva_enabled,
    COALESCE(s.juicyway_enabled, false) AS juicyway_enabled,
    COALESCE(s.preferred_local_gateway, 'paystack') AS preferred_local_gateway,
    COALESCE(s.preferred_international_gateway, 'korapay') AS preferred_international_gateway,
    (
      SELECT pg_catalog.jsonb_build_object(
        'account_number', opa.account_number,
        'bank_name', opa.bank_name,
        'account_name', opa.account_name,
        'expires_at', opa.expires_at
      )
      FROM public.order_payment_accounts opa
      WHERE opa.order_id = o.id
        AND opa.provider = 'paystack'
        AND COALESCE(
          opa.expires_at,
          opa.assigned_at + INTERVAL '90 minutes',
          opa.created_at + INTERVAL '90 minutes'
        ) > pg_catalog.now()
      ORDER BY opa.created_at DESC NULLS LAST
      LIMIT 1
    ) AS existing_dva,
    (
      SELECT pg_catalog.jsonb_build_object(
        'address', t.metadata->>'crypto_address',
        'chain', COALESCE(NULLIF(t.metadata->>'crypto_chain', ''), 'TRX'),
        'currency', COALESCE(NULLIF(t.metadata->>'crypto_currency', ''), 'USDT'),
        'crypto_amount', COALESCE(
          NULLIF(t.metadata->>'crypto_amount', ''),
          CASE
            WHEN COALESCE(t.metadata->>'juicyway_expected_amount', '') ~ '^[0-9]+$'
            THEN pg_catalog.to_char((t.metadata->>'juicyway_expected_amount')::numeric / 100.0, 'FM999999990.00')
            ELSE ''
          END
        ),
        'confirmation_time', COALESCE(t.metadata->>'crypto_confirmation_time', ''),
        'reference', t.gateway_reference
      )
      FROM public.transactions t
      WHERE t.order_id = o.id
        AND t.transaction_type = 'payment'
        AND t.gateway = 'juicyway'
        AND t.status = 'pending'
        AND NULLIF(pg_catalog.btrim(COALESCE(t.metadata->>'crypto_address', '')), '') IS NOT NULL
      ORDER BY t.created_at DESC
      LIMIT 1
    ) AS pending_crypto_payment,
    COALESCE(
      (
        SELECT pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'name', oi.name,
            'type', 'physical'
          )
          ORDER BY oi.line_id NULLS LAST, oi.id
        )
        FROM public.order_items oi
        WHERE oi.order_id = o.id
      ),
      '[]'::jsonb
    ) AS items
  FROM public.pay_for_me_links l
  JOIN public.orders o ON o.id = l.order_id
  JOIN public.merchants m ON m.id = l.merchant_id
  LEFT JOIN public.merchant_feature_settings s ON s.merchant_id = m.id
  WHERE l.token = v_token
    AND pg_catalog.lower(m.slug) = v_slug
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.get_pay_for_me_payment_context(text, text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_pay_for_me_payment_context(text, text)
  TO anon, authenticated;

-- 4. Proof-bound transaction writer for Pay for Me Pay in Full payments.
CREATE OR REPLACE FUNCTION public.create_pay_for_me_payment_transaction(
  p_merchant_slug text,
  p_token text,
  p_amount numeric,
  p_currency text,
  p_gateway text,
  p_reference text,
  p_platform_fee numeric,
  p_merchant_amount numeric,
  p_payer_email text,
  p_payer_name text,
  p_session_id text DEFAULT NULL,
  p_metadata jsonb DEFAULT '{}'::jsonb,
  p_server_proof jsonb DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_slug text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_merchant_slug, '')));
  v_token text := pg_catalog.btrim(COALESCE(p_token, ''));
  v_gateway text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_gateway, '')));
  v_currency text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_currency, '')));
  v_reference text := pg_catalog.btrim(COALESCE(p_reference, ''));
  v_link record;
  v_order record;
  v_net_payable numeric;
  v_existing_id uuid;
  v_existing_order_id uuid;
  v_existing_merchant_id uuid;
  v_expected_session_amount text;
  v_expected_session_currency text;
BEGIN
  IF v_slug = '' OR v_token = '' OR v_token !~ '^[A-Za-z0-9_-]{24,128}$' THEN
    RAISE EXCEPTION 'pay_for_me_not_found';
  END IF;
  IF v_gateway NOT IN ('paystack', 'korapay', 'juicyway') THEN
    RAISE EXCEPTION 'gateway_invalid';
  END IF;
  IF v_reference = '' OR pg_catalog.length(v_reference) > 200 THEN
    RAISE EXCEPTION 'reference_required';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'amount_invalid';
  END IF;

  SELECT l.order_id, l.merchant_id, l.expires_at, l.claimed_for_oxygen_at
  INTO v_link
  FROM public.pay_for_me_links l
  JOIN public.merchants m ON m.id = l.merchant_id
  WHERE l.token = v_token
    AND pg_catalog.lower(m.slug) = v_slug
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'pay_for_me_not_found';
  END IF;

  IF v_link.expires_at <= pg_catalog.now() THEN
    RAISE EXCEPTION 'pay_for_me_expired';
  END IF;

  v_expected_session_amount := COALESCE(
    NULLIF(p_metadata->>'juicyway_expected_amount', ''),
    NULLIF(p_metadata->>'expected_session_amount', ''),
    ''
  );
  v_expected_session_currency := COALESCE(
    NULLIF(p_metadata->>'juicyway_expected_currency', ''),
    NULLIF(p_metadata->>'expected_session_currency', ''),
    ''
  );

  IF NOT private.pay_for_me_tx_proof_valid(
    p_server_proof,
    v_link.order_id,
    v_link.merchant_id,
    v_gateway,
    v_reference,
    p_amount,
    v_currency,
    COALESCE(p_platform_fee, 0),
    COALESCE(p_merchant_amount, 0),
    v_expected_session_amount,
    v_expected_session_currency
  ) THEN
    RAISE EXCEPTION 'invalid_server_proof' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_order_payment:' || v_link.order_id::text, 0)
  );

  SELECT
    o.id,
    o.merchant_id,
    o.total,
    o.amount_paid,
    o.wallet_amount_used,
    o.payment_status,
    o.shipping_status,
    o.payment_method,
    o.currency,
    o.cancelled_at
  INTO v_order
  FROM public.orders o
  WHERE o.id = v_link.order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'pay_for_me_not_found';
  END IF;

  IF v_order.cancelled_at IS NOT NULL
     OR pg_catalog.lower(COALESCE(v_order.shipping_status, '')) IN ('cancelled', 'canceled')
     OR pg_catalog.lower(COALESCE(v_order.payment_status, 'unpaid')) IN (
       'paid',
       'bnpl_approved',
       'refunded',
       'cancelled',
       'canceled'
     ) THEN
    RAISE EXCEPTION 'order_not_payable';
  END IF;

  IF v_order.payment_method = 'oxygen' OR v_link.claimed_for_oxygen_at IS NOT NULL THEN
    RAISE EXCEPTION 'oxygen_payment_in_progress';
  END IF;

  IF v_order.payment_method = 'credit_direct'
     OR pg_catalog.lower(COALESCE(v_order.payment_status, 'unpaid')) = 'bnpl_pending' THEN
    RAISE EXCEPTION 'credit_direct_payment_in_progress';
  END IF;

  IF v_order.payment_method IS DISTINCT FROM 'payforme' THEN
    RAISE EXCEPTION 'order_not_payable';
  END IF;

  -- Block any new payment rail while a live bank-transfer DVA or pending
  -- crypto deposit address is active on this order.
  IF EXISTS (
    SELECT 1
    FROM public.order_payment_accounts opa
    WHERE opa.order_id = v_order.id
      AND opa.provider = 'paystack'
      AND COALESCE(
        opa.expires_at,
        opa.assigned_at + INTERVAL '90 minutes',
        opa.created_at + INTERVAL '90 minutes'
      ) > pg_catalog.now()
  ) OR EXISTS (
    SELECT 1
    FROM public.transactions t
    WHERE t.order_id = v_order.id
      AND t.transaction_type = 'payment'
      AND t.gateway = 'juicyway'
      AND t.status = 'pending'
      AND t.gateway_reference IS DISTINCT FROM v_reference
      AND NULLIF(pg_catalog.btrim(COALESCE(t.metadata->>'crypto_address', '')), '') IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'transfer_instructions_active';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM private.paid_order_amendments pa
    WHERE pa.order_id = v_order.id
  ) THEN
    RAISE EXCEPTION 'amendment_payment_open';
  END IF;

  IF v_currency IS DISTINCT FROM COALESCE(NULLIF(pg_catalog.upper(pg_catalog.btrim(v_order.currency)), ''), 'NGN') THEN
    RAISE EXCEPTION 'currency_mismatch';
  END IF;

  -- Canonical lock order matching create_payment_transaction
  PERFORM pg_catalog.pg_advisory_xact_lock(
    ('x' || pg_catalog.substr(pg_catalog.md5(v_order.id::text), 1, 16))::bit(64)::bigint
  );
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('savings_reversal:' || v_order.id::text, 0)
  );

  v_net_payable := private.credit_direct_net_payable(
    v_order.id,
    v_order.merchant_id,
    v_order.total,
    v_order.amount_paid,
    v_order.wallet_amount_used,
    v_order.payment_status
  );

  IF v_net_payable IS NULL OR v_net_payable <= 0 THEN
    RAISE EXCEPTION 'amount_invalid';
  END IF;

  IF pg_catalog.abs(p_amount - v_net_payable) > 0.01 THEN
    RAISE EXCEPTION 'order_amount_changed';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_reference, 0));

  SELECT t.id, t.order_id, t.merchant_id
  INTO v_existing_id, v_existing_order_id, v_existing_merchant_id
  FROM public.transactions t
  WHERE t.gateway_reference = v_reference
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    IF v_existing_order_id IS DISTINCT FROM v_order.id
       OR v_existing_merchant_id IS DISTINCT FROM v_order.merchant_id THEN
      RAISE EXCEPTION 'reference_in_use';
    END IF;
    RETURN v_existing_id;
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
    v_order.merchant_id,
    v_order.id,
    'payment',
    p_amount,
    v_currency,
    'pending',
    v_gateway,
    v_reference,
    COALESCE(p_platform_fee, 0),
    COALESCE(p_merchant_amount, p_amount),
    'Pay for Me payment for order ' || v_order.id::text,
    pg_catalog.jsonb_strip_nulls(
      pg_catalog.jsonb_build_object(
        'pay_for_me', true,
        'customer_email', NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_payer_email, ''))), ''),
        'customer_name', NULLIF(pg_catalog.btrim(COALESCE(p_payer_name, '')), ''),
        'session_id', p_session_id
      ) || COALESCE(p_metadata, '{}'::jsonb)
    )
  )
  RETURNING id INTO v_existing_id;

  UPDATE public.orders o
  SET
    payment_status = 'pending',
    updated_at = pg_catalog.now()
  WHERE o.id = v_order.id
    AND o.payment_status = 'unpaid';

  RETURN v_existing_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_pay_for_me_payment_transaction(
  text, text, numeric, text, text, text, numeric, numeric, text, text, text, jsonb, jsonb
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_pay_for_me_payment_transaction(
  text, text, numeric, text, text, text, numeric, numeric, text, text, text, jsonb, jsonb
) TO anon, authenticated;

-- 5a. Order-level DVA provisioning lease so concurrent Pay-for-Me requests never
-- create duplicate live Paystack virtual accounts for the same order.
CREATE OR REPLACE FUNCTION public.claim_pay_for_me_dva_provisioning(
  p_merchant_slug text,
  p_token text,
  p_claim_id uuid,
  p_release boolean,
  p_proof jsonb
)
RETURNS TABLE (
  status text,
  account_number text,
  bank_name text,
  account_name text,
  expires_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_slug text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_merchant_slug, '')));
  v_token text := pg_catalog.btrim(COALESCE(p_token, ''));
  v_link record;
  v_dva record;
BEGIN
  IF v_slug = '' OR v_token = '' OR v_token !~ '^[A-Za-z0-9_-]{24,128}$' OR p_claim_id IS NULL THEN
    RAISE EXCEPTION 'pay_for_me_not_found';
  END IF;

  IF NOT private.pay_for_me_dva_claim_proof_valid(
    p_proof,
    v_token,
    p_claim_id,
    COALESCE(p_release, false)
  ) THEN
    RAISE EXCEPTION 'invalid_dva_claim_proof' USING ERRCODE = '42501';
  END IF;

  SELECT
    l.id,
    l.order_id,
    l.expires_at,
    l.claimed_for_oxygen_at,
    l.dva_provisioning_started_at,
    l.dva_provisioning_claim_id,
    o.payment_method,
    o.payment_status,
    o.shipping_status,
    o.cancelled_at,
    o.currency
  INTO v_link
  FROM public.pay_for_me_links l
  JOIN public.orders o ON o.id = l.order_id
  JOIN public.merchants m ON m.id = l.merchant_id
  WHERE l.token = v_token
    AND pg_catalog.lower(m.slug) = v_slug
  LIMIT 1
  FOR UPDATE OF l, o;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'pay_for_me_not_found';
  END IF;

  IF COALESCE(p_release, false) THEN
    UPDATE public.pay_for_me_links l
    SET
      dva_provisioning_started_at = NULL,
      dva_provisioning_claim_id = NULL,
      updated_at = pg_catalog.now()
    WHERE l.id = v_link.id
      AND l.dva_provisioning_claim_id = p_claim_id;

    status := 'released';
    RETURN NEXT;
    RETURN;
  END IF;

  IF v_link.expires_at <= pg_catalog.now()
     OR v_link.payment_method IS DISTINCT FROM 'payforme'
     OR v_link.claimed_for_oxygen_at IS NOT NULL
     OR v_link.cancelled_at IS NOT NULL
     OR pg_catalog.lower(COALESCE(v_link.shipping_status, '')) IN ('cancelled', 'canceled', 'refunded')
     OR pg_catalog.lower(COALESCE(v_link.payment_status, 'unpaid')) IN ('paid', 'cancelled', 'canceled', 'refunded', 'bnpl_pending', 'bnpl_approved')
     OR COALESCE(NULLIF(pg_catalog.upper(pg_catalog.btrim(v_link.currency)), ''), 'NGN') <> 'NGN'
     OR EXISTS (
       SELECT 1
       FROM public.transactions t
       WHERE t.order_id = v_link.order_id
         AND t.transaction_type = 'payment'
         AND t.gateway = 'juicyway'
         AND t.status = 'pending'
         AND NULLIF(pg_catalog.btrim(COALESCE(t.metadata->>'crypto_address', '')), '') IS NOT NULL
     ) THEN
    status := 'ineligible';
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT
    opa.account_number,
    opa.bank_name,
    opa.account_name,
    opa.expires_at
  INTO v_dva
  FROM public.order_payment_accounts opa
  WHERE opa.order_id = v_link.order_id
    AND opa.provider = 'paystack'
    AND COALESCE(
      opa.expires_at,
      opa.assigned_at + INTERVAL '90 minutes',
      opa.created_at + INTERVAL '90 minutes'
    ) > pg_catalog.now()
  ORDER BY opa.assigned_at DESC NULLS LAST, opa.created_at DESC NULLS LAST
  LIMIT 1;

  IF FOUND THEN
    status := 'existing';
    account_number := v_dva.account_number;
    bank_name := v_dva.bank_name;
    account_name := v_dva.account_name;
    expires_at := v_dva.expires_at;
    RETURN NEXT;
    RETURN;
  END IF;

  IF v_link.dva_provisioning_started_at IS NOT NULL
     AND v_link.dva_provisioning_started_at > pg_catalog.now() - INTERVAL '30 seconds'
     AND v_link.dva_provisioning_claim_id IS DISTINCT FROM p_claim_id THEN
    status := 'in_progress';
    RETURN NEXT;
    RETURN;
  END IF;

  UPDATE public.pay_for_me_links l
  SET
    dva_provisioning_started_at = pg_catalog.now(),
    dva_provisioning_claim_id = p_claim_id,
    updated_at = pg_catalog.now()
  WHERE l.id = v_link.id;

  status := 'claimed';
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_pay_for_me_dva_provisioning(
  text, text, uuid, boolean, jsonb
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_pay_for_me_dva_provisioning(
  text, text, uuid, boolean, jsonb
) TO anon, authenticated;

-- 5b. Proof-bound on-demand Paystack DVA reservation for Pay for Me bank transfer.
CREATE OR REPLACE FUNCTION public.reserve_pay_for_me_paystack_dva(
  p_merchant_slug text,
  p_token text,
  p_payer_email text,
  p_account_number text,
  p_bank_name text,
  p_account_name text,
  p_assigned_at timestamptz,
  p_expires_at timestamptz,
  p_provisioning_proof jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_slug text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_merchant_slug, '')));
  v_token text := pg_catalog.btrim(COALESCE(p_token, ''));
  v_link record;
  v_existing_account text;
  v_result text;
BEGIN
  IF v_slug = '' OR v_token = '' OR v_token !~ '^[A-Za-z0-9_-]{24,128}$' THEN
    RAISE EXCEPTION 'pay_for_me_not_found';
  END IF;

  SELECT
    l.id,
    l.order_id,
    l.expires_at,
    l.claimed_for_oxygen_at,
    o.payment_method,
    o.payment_status,
    o.shipping_status,
    o.cancelled_at,
    o.currency
  INTO v_link
  FROM public.pay_for_me_links l
  JOIN public.orders o ON o.id = l.order_id
  JOIN public.merchants m ON m.id = l.merchant_id
  WHERE l.token = v_token
    AND pg_catalog.lower(m.slug) = v_slug
  LIMIT 1
  FOR UPDATE OF l, o;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'pay_for_me_not_found';
  END IF;

  IF v_link.expires_at <= pg_catalog.now()
     OR v_link.payment_method IS DISTINCT FROM 'payforme'
     OR v_link.claimed_for_oxygen_at IS NOT NULL
     OR v_link.cancelled_at IS NOT NULL
     OR pg_catalog.lower(COALESCE(v_link.shipping_status, '')) IN ('cancelled', 'canceled', 'refunded')
     OR pg_catalog.lower(COALESCE(v_link.payment_status, 'unpaid')) IN ('paid', 'cancelled', 'canceled', 'refunded', 'bnpl_pending', 'bnpl_approved')
     OR COALESCE(NULLIF(pg_catalog.upper(pg_catalog.btrim(v_link.currency)), ''), 'NGN') <> 'NGN'
     OR EXISTS (
       SELECT 1
       FROM public.transactions t
       WHERE t.order_id = v_link.order_id
         AND t.transaction_type = 'payment'
         AND t.gateway = 'juicyway'
         AND t.status = 'pending'
         AND NULLIF(pg_catalog.btrim(COALESCE(t.metadata->>'crypto_address', '')), '') IS NOT NULL
     ) THEN
    UPDATE public.pay_for_me_links l
    SET
      dva_provisioning_started_at = NULL,
      dva_provisioning_claim_id = NULL,
      updated_at = pg_catalog.now()
    WHERE l.id = v_link.id;
    RETURN 'ineligible';
  END IF;

  IF NOT public.paystack_dva_reservation_proof_valid(
    p_provisioning_proof,
    v_link.order_id,
    p_account_number,
    p_bank_name,
    p_account_name,
    p_assigned_at,
    p_expires_at,
    p_payer_email
  ) THEN
    RAISE EXCEPTION 'invalid_provisioning_proof' USING ERRCODE = '42501';
  END IF;

  -- Never persist a second distinct active DVA for the same order.
  SELECT opa.account_number
  INTO v_existing_account
  FROM public.order_payment_accounts opa
  WHERE opa.order_id = v_link.order_id
    AND opa.provider = 'paystack'
    AND COALESCE(
      opa.expires_at,
      opa.assigned_at + INTERVAL '90 minutes',
      opa.created_at + INTERVAL '90 minutes'
    ) > pg_catalog.now()
  ORDER BY opa.assigned_at DESC NULLS LAST, opa.created_at DESC NULLS LAST
  LIMIT 1;

  IF v_existing_account IS NOT NULL
     AND v_existing_account IS DISTINCT FROM pg_catalog.btrim(COALESCE(p_account_number, '')) THEN
    UPDATE public.pay_for_me_links l
    SET
      dva_provisioning_started_at = NULL,
      dva_provisioning_claim_id = NULL,
      updated_at = pg_catalog.now()
    WHERE l.id = v_link.id;
    RETURN 'existing_other';
  END IF;

  PERFORM pg_catalog.set_config('baci.paystack_dva_reservation_verified', 'on', true);

  v_result := public.reserve_paystack_order_payment_account(
    v_link.order_id,
    p_account_number,
    p_bank_name,
    p_account_name,
    p_assigned_at,
    p_expires_at
  );

  UPDATE public.pay_for_me_links l
  SET
    dva_provisioning_started_at = NULL,
    dva_provisioning_claim_id = NULL,
    updated_at = pg_catalog.now()
  WHERE l.id = v_link.id;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_pay_for_me_paystack_dva(
  text, text, text, text, text, text, timestamptz, timestamptz, jsonb
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reserve_pay_for_me_paystack_dva(
  text, text, text, text, text, text, timestamptz, timestamptz, jsonb
) TO anon, authenticated;

-- 6. Read-only verification snapshot bound to pay_for_me_links.token (no tracking_token needed).
CREATE OR REPLACE FUNCTION public.get_pay_for_me_payment_reference_snapshot(
  p_token text,
  p_gateway_reference text
)
RETURNS TABLE (
  transaction_id uuid,
  order_id uuid,
  merchant_id uuid,
  amount numeric,
  currency text,
  transaction_status text,
  gateway text,
  gateway_reference text,
  order_number text,
  order_payment_status text,
  order_shipping_status text,
  order_total numeric,
  inventory_confirmed boolean
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
STABLE
AS $$
  SELECT t.id,
         t.order_id,
         t.merchant_id,
         t.amount,
         t.currency,
         t.status,
         t.gateway,
         t.gateway_reference,
         o.order_number,
         o.payment_status,
         o.shipping_status,
         o.total,
         NOT EXISTS (
           SELECT 1
             FROM public.order_items AS oi
             JOIN public.products AS p
               ON p.id = oi.product_id
              AND p.merchant_id = o.merchant_id
             LEFT JOIN public.product_variants AS vv
               ON vv.id = CASE
                    WHEN (p.has_variants IS DISTINCT FROM TRUE
                          AND COALESCE(p.variant_model, 'legacy') <> 'sku_matrix')
                    THEN p.inventory_anchor_variant_id
                    ELSE oi.variant_id
                  END
            WHERE oi.order_id = o.id
              AND COALESCE(
                    NULLIF(vv.inventory_tracking_policy, 'inherit'),
                    p.inventory_tracking_policy,
                    'off'
                  ) = 'serialized_strict'
              AND (
                (SELECT count(*)::integer
                   FROM public.variant_inventory AS vi
                  WHERE vi.order_item_id = oi.id
                    AND (vi.status = 'sold'
                         OR (vi.status = 'reserved'
                             AND vi.reservation_expires_at IS NULL))
                ) < oi.quantity
                OR EXISTS (
                  SELECT 1
                    FROM public.variant_inventory AS vi
                   WHERE vi.order_item_id = oi.id
                     AND NOT (vi.status = 'sold'
                              OR (vi.status = 'reserved'
                                  AND vi.reservation_expires_at IS NULL))
                )
              )
         )
    FROM public.pay_for_me_links AS l
    JOIN public.orders AS o ON o.id = l.order_id
    JOIN public.transactions AS t ON t.order_id = o.id
   WHERE l.token = pg_catalog.btrim(COALESCE(p_token, ''))
     AND t.gateway_reference = pg_catalog.btrim(COALESCE(p_gateway_reference, ''));
$$;

REVOKE ALL ON FUNCTION public.get_pay_for_me_payment_reference_snapshot(text, text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_pay_for_me_payment_reference_snapshot(text, text)
  TO anon, authenticated;

-- 7. Wedge-sweep confirmation marker bound to pay_for_me_links.token + server HMAC proof.
CREATE OR REPLACE FUNCTION public.flag_pay_for_me_payment_provider_confirmed(
  p_token text,
  p_gateway_reference text,
  p_proof jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order_id uuid;
  v_updated integer;
BEGIN
  IF NULLIF(pg_catalog.btrim(COALESCE(p_token, '')), '') IS NULL
     OR NULLIF(pg_catalog.btrim(COALESCE(p_gateway_reference, '')), '') IS NULL THEN
    RETURN false;
  END IF;

  IF NOT private.pay_for_me_confirm_proof_valid(
    p_proof,
    p_token,
    p_gateway_reference
  ) THEN
    RAISE EXCEPTION 'invalid_confirmation_proof' USING ERRCODE = '42501';
  END IF;

  SELECT l.order_id INTO v_order_id
  FROM public.pay_for_me_links l
  WHERE l.token = pg_catalog.btrim(p_token)
  LIMIT 1;

  IF v_order_id IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.transactions AS t
  SET
    metadata = COALESCE(t.metadata, '{}'::jsonb) || pg_catalog.jsonb_build_object(
      'guest_provider_confirmed', true,
      'guest_provider_confirmed_at', pg_catalog.now()
    ),
    updated_at = pg_catalog.now()
  WHERE t.order_id = v_order_id
    AND t.gateway_reference = pg_catalog.btrim(p_gateway_reference)
    AND t.transaction_type = 'payment'
    AND t.status = 'pending'
    AND COALESCE(t.metadata->>'guest_provider_confirmed', 'false') IS DISTINCT FROM 'true';

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.flag_pay_for_me_payment_provider_confirmed(text, text, jsonb)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.flag_pay_for_me_payment_provider_confirmed(text, text, jsonb)
  TO anon, authenticated;

-- 8. Single-use Credit Direct capability token issuer bound to pay_for_me_links.token.
-- Consumed by the existing set_credit_direct_session RPC after server-side HMAC signing.
CREATE OR REPLACE FUNCTION public.issue_pay_for_me_credit_direct_token(
  p_merchant_slug text,
  p_token text,
  p_session_id text
)
RETURNS TABLE (
  order_id uuid,
  merchant_id uuid,
  checkout_token text,
  signed_amount numeric,
  expires_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_slug text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_merchant_slug, '')));
  v_link_token text := pg_catalog.btrim(COALESCE(p_token, ''));
  v_session_id text := NULLIF(pg_catalog.btrim(COALESCE(p_session_id, '')), '');
  v_link record;
  v_order record;
  v_enabled boolean;
  v_min numeric;
  v_max numeric;
  v_amount numeric;
  v_token text;
  v_hash text;
  v_expires timestamptz := pg_catalog.now() + INTERVAL '30 minutes';
BEGIN
  IF v_slug = '' OR v_link_token = '' OR v_link_token !~ '^[A-Za-z0-9_-]{24,128}$' THEN
    RAISE EXCEPTION 'order_not_found';
  END IF;
  IF v_session_id IS NULL OR pg_catalog.length(v_session_id) > 200 THEN
    RAISE EXCEPTION 'invalid_session';
  END IF;

  SELECT l.order_id, l.merchant_id, l.expires_at, l.claimed_for_oxygen_at
  INTO v_link
  FROM public.pay_for_me_links l
  JOIN public.merchants m ON m.id = l.merchant_id
  WHERE l.token = v_link_token
    AND pg_catalog.lower(m.slug) = v_slug
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found';
  END IF;

  IF v_link.expires_at <= pg_catalog.now() THEN
    RAISE EXCEPTION 'order_not_payable';
  END IF;

  SELECT
    o.id,
    o.merchant_id,
    o.total,
    o.amount_paid,
    o.wallet_amount_used,
    o.shipping_status,
    o.payment_status,
    o.payment_method,
    o.currency,
    o.cancelled_at
  INTO v_order
  FROM public.orders o
  WHERE o.id = v_link.order_id
    AND o.merchant_id = v_link.merchant_id
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found';
  END IF;

  IF v_order.payment_method NOT IN ('payforme', 'credit_direct')
     OR v_link.claimed_for_oxygen_at IS NOT NULL THEN
    RAISE EXCEPTION 'order_not_payable';
  END IF;

  -- Reciprocal mutual exclusion: reject Credit Direct once a gateway payment
  -- attempt or active bank-transfer DVA exists on this order.
  IF EXISTS (
    SELECT 1
    FROM public.transactions t
    WHERE t.order_id = v_order.id
      AND t.transaction_type = 'payment'
      AND t.status IN ('pending', 'completed')
  ) OR EXISTS (
    SELECT 1
    FROM public.order_payment_accounts opa
    WHERE opa.order_id = v_order.id
      AND opa.provider = 'paystack'
      AND COALESCE(
        opa.expires_at,
        opa.assigned_at + INTERVAL '90 minutes',
        opa.created_at + INTERVAL '90 minutes'
      ) > pg_catalog.now()
  ) THEN
    RAISE EXCEPTION 'order_not_payable';
  END IF;

  IF COALESCE(NULLIF(pg_catalog.upper(pg_catalog.btrim(v_order.currency)), ''), 'NGN') <> 'NGN' THEN
    RAISE EXCEPTION 'order_not_payable';
  END IF;

  SELECT s.credit_direct_enabled,
         COALESCE(s.credit_direct_min_amount, 10000),
         COALESCE(s.credit_direct_max_amount, 5000000)
  INTO v_enabled, v_min, v_max
  FROM public.merchant_feature_settings s
  WHERE s.merchant_id = v_order.merchant_id
  LIMIT 1;

  IF NOT COALESCE(v_enabled, false) THEN
    RAISE EXCEPTION 'credit_direct_disabled';
  END IF;

  IF v_order.cancelled_at IS NOT NULL
     OR pg_catalog.lower(COALESCE(v_order.shipping_status, '')) IN ('cancelled', 'canceled')
     OR v_order.payment_status IS NULL
     OR v_order.payment_status NOT IN ('unpaid', 'pending', 'partially_paid', 'bnpl_pending') THEN
    RAISE EXCEPTION 'order_not_payable';
  END IF;

  v_amount := private.credit_direct_net_payable(
    v_order.id,
    v_order.merchant_id,
    v_order.total,
    v_order.amount_paid,
    v_order.wallet_amount_used,
    v_order.payment_status
  );

  IF v_amount IS NULL OR v_amount <= 0 THEN
    RAISE EXCEPTION 'invalid_order_amount';
  END IF;
  IF v_amount < v_min OR v_amount > v_max THEN
    RAISE EXCEPTION 'amount_out_of_range';
  END IF;

  DELETE FROM public.credit_direct_checkout_tokens
  WHERE public.credit_direct_checkout_tokens.order_id = v_order.id
    AND consumed_at IS NULL;

  v_token := pg_catalog.encode(extensions.gen_random_bytes(32), 'hex');
  v_hash := pg_catalog.encode(extensions.digest(v_token, 'sha256'), 'hex');

  INSERT INTO public.credit_direct_checkout_tokens (
    token_hash, order_id, merchant_id, signed_amount, session_id, expires_at
  ) VALUES (
    v_hash, v_order.id, v_order.merchant_id, v_amount, v_session_id, v_expires
  );

  order_id := v_order.id;
  merchant_id := v_order.merchant_id;
  checkout_token := v_token;
  signed_amount := v_amount;
  expires_at := v_expires;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.issue_pay_for_me_credit_direct_token(text, text, text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.issue_pay_for_me_credit_direct_token(text, text, text)
  TO anon, authenticated;

-- 8b. Token-bound Credit Direct SDK client-completion handoff for Pay for Me.
-- Records untrusted SDK completion evidence into orders.notes and reconciliation_review
-- via record_credit_direct_client_completion without exposing tracking_token to the payer.
CREATE OR REPLACE FUNCTION public.record_pay_for_me_credit_direct_client_completion(
  p_merchant_slug text,
  p_token text,
  p_checkout_transaction_id text DEFAULT NULL::text,
  p_session_id text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_slug text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_merchant_slug, '')));
  v_token text := pg_catalog.btrim(COALESCE(p_token, ''));
  v_link record;
BEGIN
  IF v_slug = '' OR v_token = '' OR v_token !~ '^[A-Za-z0-9_-]{24,128}$' THEN
    RAISE EXCEPTION 'order_not_found';
  END IF;

  SELECT l.order_id, o.tracking_token
  INTO v_link
  FROM public.pay_for_me_links l
  JOIN public.orders o ON o.id = l.order_id
  JOIN public.merchants m ON m.id = l.merchant_id
  WHERE l.token = v_token
    AND pg_catalog.lower(m.slug) = v_slug
  LIMIT 1
  FOR UPDATE OF l, o;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found';
  END IF;

  IF v_link.tracking_token IS NULL OR pg_catalog.btrim(v_link.tracking_token) = '' THEN
    RAISE EXCEPTION 'unauthorized';
  END IF;

  RETURN public.record_credit_direct_client_completion(
    v_link.order_id,
    p_checkout_transaction_id,
    p_session_id,
    v_link.tracking_token,
    NULL
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_pay_for_me_credit_direct_client_completion(text, text, text, text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_pay_for_me_credit_direct_client_completion(text, text, text, text)
  TO anon, authenticated;

-- 9. Extend Oxygen payment-rail entry guard ONLY for the fenced Pay-for-Me claim.
-- All direct or non-Pay-for-Me updates into payment_method='oxygen' remain strictly blocked.
CREATE OR REPLACE FUNCTION oxygen_private.guard_oxygen_order_entry()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.payment_method = 'oxygen' AND OLD.payment_method IS DISTINCT FROM 'oxygen' THEN
    IF OLD.payment_method = 'payforme'
       AND COALESCE(pg_catalog.current_setting('baci.pay_for_me_oxygen_claim', true), '') = OLD.id::text
       AND EXISTS (
         SELECT 1
         FROM public.pay_for_me_links l
         WHERE l.order_id = OLD.id
           AND l.claimed_for_oxygen_at IS NULL
           AND l.expires_at > pg_catalog.now()
       )
       AND NOT EXISTS (
         SELECT 1
         FROM public.transactions t
         WHERE t.order_id = OLD.id
           AND t.transaction_type = 'payment'
       )
       AND NOT EXISTS (
         SELECT 1
         FROM public.order_payment_accounts opa
         WHERE opa.order_id = OLD.id
       )
       AND NOT EXISTS (
         SELECT 1
         FROM public.oxygen_workflows w
         WHERE w.order_id = OLD.id
       ) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'oxygen_previous_payment_unresolved' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION oxygen_private.guard_oxygen_order_entry()
  FROM PUBLIC, anon, authenticated, service_role;

-- 10. Authenticated borrower claim for Pay for Me -> Oxygen installment checkout.
CREATE OR REPLACE FUNCTION public.claim_pay_for_me_for_oxygen(
  p_merchant_slug text,
  p_token text
)
RETURNS TABLE (
  order_id uuid,
  merchant_id uuid,
  already_claimed boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_slug text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_merchant_slug, '')));
  v_token text := pg_catalog.btrim(COALESCE(p_token, ''));
  v_link record;
  v_order record;
  v_borrower_customer_id uuid;
  v_auth_email text;
  v_auth_meta jsonb;
  v_first_name text;
  v_last_name text;
  v_full_name text;
  v_oxygen_enabled boolean;
  v_runtime_env text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'authentication_required' USING ERRCODE = '42501';
  END IF;
  IF v_slug = '' OR v_token = '' OR v_token !~ '^[A-Za-z0-9_-]{24,128}$' THEN
    RAISE EXCEPTION 'pay_for_me_not_found' USING ERRCODE = 'P0002';
  END IF;

  SELECT
    l.id,
    l.order_id,
    l.merchant_id,
    l.expires_at,
    l.claimed_by_user_id,
    l.claimed_by_customer_id,
    l.claimed_for_oxygen_at
  INTO v_link
  FROM public.pay_for_me_links l
  JOIN public.merchants m ON m.id = l.merchant_id
  WHERE l.token = v_token
    AND pg_catalog.lower(m.slug) = v_slug
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'pay_for_me_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- Lock order payment slot first (matches assert_no_recorded_gateway_payment & create_payment_transaction).
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_order_payment:' || v_link.order_id::text, 0)
  );

  SELECT
    o.id,
    o.merchant_id,
    l.claimed_by_customer_id AS customer_id,
    o.payment_method,
    o.payment_status,
    o.shipping_status,
    o.currency,
    o.total,
    o.amount_paid,
    o.wallet_amount_used,
    o.cancelled_at
  INTO v_order
  FROM public.orders o
  WHERE o.id = v_link.order_id
    AND o.merchant_id = v_link.merchant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'pay_for_me_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- Re-read link under the order lock so concurrent claims serialize cleanly.
  SELECT
    l.id,
    l.order_id,
    l.merchant_id,
    l.expires_at,
    l.claimed_by_user_id,
    l.claimed_by_customer_id,
    l.claimed_for_oxygen_at
  INTO v_link
  FROM public.pay_for_me_links l
  WHERE l.order_id = v_order.id
  FOR UPDATE;

  -- Idempotent re-entry for the same authenticated borrower.
  IF v_link.claimed_for_oxygen_at IS NOT NULL THEN
    IF v_link.claimed_by_user_id = v_user_id AND v_order.payment_method = 'oxygen' THEN
      order_id := v_order.id;
      merchant_id := v_order.merchant_id;
      already_claimed := true;
      RETURN NEXT;
      RETURN;
    END IF;
    RAISE EXCEPTION 'pay_for_me_oxygen_already_claimed' USING ERRCODE = '23514';
  END IF;

  IF v_link.expires_at <= pg_catalog.now() THEN
    RAISE EXCEPTION 'pay_for_me_expired' USING ERRCODE = '22023';
  END IF;

  IF v_order.payment_method IS DISTINCT FROM 'payforme'
     OR COALESCE(NULLIF(pg_catalog.upper(pg_catalog.btrim(v_order.currency)), ''), 'NGN') <> 'NGN'
     OR COALESCE(NULLIF(pg_catalog.lower(pg_catalog.btrim(v_order.payment_status)), ''), 'unpaid') NOT IN ('unpaid', 'pending')
     OR v_order.cancelled_at IS NOT NULL
     OR pg_catalog.lower(COALESCE(v_order.shipping_status, '')) IN ('cancelled', 'canceled')
     OR COALESCE(v_order.total, 0) <= 0
     OR COALESCE(v_order.amount_paid, 0) <> 0
     OR COALESCE(v_order.wallet_amount_used, 0) <> 0 THEN
    RAISE EXCEPTION 'pay_for_me_oxygen_ineligible' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.transactions t
    WHERE t.order_id = v_order.id AND t.transaction_type = 'payment'
  ) OR EXISTS (
    SELECT 1 FROM public.order_payment_accounts opa
    WHERE opa.order_id = v_order.id
  ) OR EXISTS (
    SELECT 1 FROM public.customer_wallet_transactions wt
    WHERE wt.source_id = v_order.id
      AND wt.source_type = 'order_redemption'
      AND wt.type = 'redemption'
  ) OR EXISTS (
    SELECT 1 FROM public.customer_savings_redemptions sr
    WHERE sr.order_id = v_order.id
  ) THEN
    RAISE EXCEPTION 'pay_for_me_oxygen_ineligible' USING ERRCODE = '22023';
  END IF;

  SELECT s.oxygen_enabled INTO v_oxygen_enabled
  FROM public.merchant_feature_settings s
  WHERE s.merchant_id = v_order.merchant_id
  LIMIT 1;

  IF NOT COALESCE(v_oxygen_enabled, false) THEN
    RAISE EXCEPTION 'oxygen_unavailable' USING ERRCODE = '42501';
  END IF;

  SELECT b.environment INTO v_runtime_env
  FROM oxygen_private.runtime_bindings b
  WHERE b.merchant_id = v_order.merchant_id
    AND b.enabled IS TRUE
  LIMIT 1;

  IF v_runtime_env IS NULL THEN
    RAISE EXCEPTION 'oxygen_unavailable' USING ERRCODE = '55000';
  END IF;

  IF v_runtime_env = 'production' AND NOT EXISTS (
    SELECT 1
    FROM oxygen_private.production_admission_policy p
    WHERE p.merchant_id = v_order.merchant_id
      AND (
        p.mode = 'open'
        OR (
          p.mode = 'pilot'
          AND EXISTS (
            SELECT 1
            FROM oxygen_private.production_pilot_customers a
            WHERE a.merchant_id = v_order.merchant_id
              AND a.user_id = v_user_id
          )
        )
      )
  ) THEN
    RAISE EXCEPTION 'oxygen_unavailable' USING ERRCODE = '42501';
  END IF;

  -- Resolve or create the borrower's customer row for this merchant.
  SELECT c.id INTO v_borrower_customer_id
  FROM public.customers c
  WHERE c.merchant_id = v_order.merchant_id
    AND c.user_id = v_user_id
    AND c.deleted_at IS NULL
  LIMIT 1;

  IF v_borrower_customer_id IS NULL THEN
    SELECT u.email, COALESCE(u.raw_user_meta_data, '{}'::jsonb)
    INTO v_auth_email, v_auth_meta
    FROM auth.users u
    WHERE u.id = v_user_id
    LIMIT 1;

    IF v_auth_email IS NOT NULL AND pg_catalog.btrim(v_auth_email) <> '' THEN
      SELECT c.id INTO v_borrower_customer_id
      FROM public.customers c
      WHERE c.merchant_id = v_order.merchant_id
        AND pg_catalog.lower(COALESCE(c.email, '')) = pg_catalog.lower(pg_catalog.btrim(v_auth_email))
        AND c.user_id IS NULL
        AND c.deleted_at IS NULL
      LIMIT 1
      FOR UPDATE;

      IF v_borrower_customer_id IS NOT NULL THEN
        UPDATE public.customers
        SET user_id = v_user_id, updated_at = pg_catalog.now()
        WHERE id = v_borrower_customer_id;
      END IF;
    END IF;
  END IF;

  IF v_borrower_customer_id IS NULL THEN
    v_first_name := NULLIF(pg_catalog.btrim(COALESCE(v_auth_meta->>'first_name', '')), '');
    v_last_name := NULLIF(pg_catalog.btrim(COALESCE(v_auth_meta->>'last_name', '')), '');
    v_full_name := NULLIF(
      pg_catalog.btrim(
        COALESCE(
          v_auth_meta->>'full_name',
          v_auth_meta->>'name',
          pg_catalog.concat_ws(' ', v_first_name, v_last_name)
        )
      ),
      ''
    );

    INSERT INTO public.customers (
      merchant_id,
      user_id,
      email,
      first_name,
      last_name,
      full_name
    ) VALUES (
      v_order.merchant_id,
      v_user_id,
      NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(v_auth_email, ''))), ''),
      v_first_name,
      v_last_name,
      v_full_name
    )
    RETURNING id INTO v_borrower_customer_id;
  END IF;

  -- Fence transition into Oxygen and record official payment rail origin.
  PERFORM pg_catalog.set_config('baci.pay_for_me_oxygen_claim', v_order.id::text, true);

  INSERT INTO oxygen_private.payment_rail_origins (order_id)
  VALUES (v_order.id)
  ON CONFLICT (order_id) DO NOTHING;

  UPDATE public.orders
  SET
    payment_method = 'oxygen',
    updated_at = pg_catalog.now()
  WHERE id = v_order.id;

  UPDATE public.pay_for_me_links
  SET
    claimed_by_user_id = v_user_id,
    claimed_by_customer_id = v_borrower_customer_id,
    claimed_for_oxygen_at = pg_catalog.now(),
    updated_at = pg_catalog.now()
  WHERE id = v_link.id;

  order_id := v_order.id;
  merchant_id := v_order.merchant_id;
  already_claimed := false;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_pay_for_me_for_oxygen(text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_pay_for_me_for_oxygen(text, text)
  TO authenticated;

-- 11. Authenticated borrower PII-free projection for Oxygen checkout (web &
-- mobile) and Oxygen workflow routes. Because orders_select_policy blocks direct
-- public.orders reads for third-party Pay-for-Me borrowers, this SECURITY
-- DEFINER RPC returns strictly non-PII order totals and line items (zero
-- requester email, phone, or shipping_address) only to claimed_by_user_id.
CREATE OR REPLACE FUNCTION public.get_pay_for_me_oxygen_context(p_order_id uuid)
RETURNS TABLE (
  is_pay_for_me boolean,
  requester_display_name text,
  order_id uuid,
  order_number text,
  merchant_id uuid,
  customer_id uuid,
  payment_method text,
  payment_status text,
  shipping_status text,
  cancelled_at timestamptz,
  currency text,
  subtotal numeric,
  shipping_fee numeric,
  tax_amount numeric,
  total numeric,
  amount_paid numeric,
  wallet_amount_used numeric,
  items jsonb
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    true AS is_pay_for_me,
    l.requester_display_name,
    o.id AS order_id,
    o.order_number,
    o.merchant_id,
    l.claimed_by_customer_id AS customer_id,
    o.payment_method,
    o.payment_status,
    o.shipping_status,
    o.cancelled_at,
    COALESCE(NULLIF(pg_catalog.upper(pg_catalog.btrim(o.currency)), ''), 'NGN') AS currency,
    COALESCE(o.subtotal, 0) AS subtotal,
    COALESCE(o.shipping_fee, 0) AS shipping_fee,
    COALESCE(o.tax_amount, 0) AS tax_amount,
    COALESCE(o.total, 0) AS total,
    COALESCE(o.amount_paid, 0) AS amount_paid,
    COALESCE(o.wallet_amount_used, 0) AS wallet_amount_used,
    COALESCE(
      (
        SELECT pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'id', oi.id,
            'name', oi.name,
            'quantity', oi.quantity,
            'price', oi.price,
            'image_url', COALESCE(
              NULLIF(pg_catalog.btrim(COALESCE(oi.image_url, '')), ''),
              CASE
                WHEN pg_catalog.jsonb_typeof(p.images) = 'array' AND pg_catalog.jsonb_array_length(p.images) > 0
                THEN COALESCE(p.images->0->>'url', p.images->>0)
                ELSE NULL
              END
            )
          )
          ORDER BY oi.line_id NULLS LAST, oi.id
        )
        FROM public.order_items oi
        LEFT JOIN public.products p ON p.id = oi.product_id
        WHERE oi.order_id = o.id
      ),
      '[]'::jsonb
    ) AS items
  FROM public.pay_for_me_links l
  JOIN public.orders o ON o.id = l.order_id
  WHERE l.order_id = p_order_id
    AND auth.uid() IS NOT NULL
    AND l.claimed_by_user_id = auth.uid()
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_pay_for_me_oxygen_context(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_pay_for_me_oxygen_context(uuid)
  TO authenticated;

-- 12. Extend get_order_tracking with pay_for_me_token appended at the end of
-- RETURNS TABLE (only exposed on token lookups so requester /order-success and
-- mobile order-success can render and share the payment link after reload).
DROP FUNCTION IF EXISTS public.get_order_tracking(text, uuid, text, text, text);

CREATE FUNCTION public.get_order_tracking(
  p_merchant_slug TEXT,
  p_order_id UUID DEFAULT NULL,
  p_order_number TEXT DEFAULT NULL,
  p_email TEXT DEFAULT NULL,
  p_tracking_token TEXT DEFAULT NULL
)
RETURNS TABLE (
  id UUID,
  order_number TEXT,
  shipping_status TEXT,
  payment_status TEXT,
  payment_method TEXT,
  subtotal NUMERIC,
  shipping_cost NUMERIC,
  discount_amount NUMERIC,
  tax_amount NUMERIC,
  gift_wrapping_fee NUMERIC,
  total NUMERIC,
  amount_paid NUMERIC,
  wallet_amount_used NUMERIC,
  wallet_ledger_used NUMERIC,
  savings_ledger_used NUMERIC,
  wallet_reversal_completed BOOLEAN,
  wallet_reversed_credit NUMERIC,
  currency TEXT,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  customer_name TEXT,
  billing_company_name TEXT,
  customer_email TEXT,
  customer_phone TEXT,
  shipping_address JSONB,
  tracking_number TEXT,
  shipping_provider TEXT,
  paid_at TIMESTAMPTZ,
  shipped_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  external_source TEXT,
  import_job_id UUID,
  merchant_id UUID,
  merchant_business_name TEXT,
  merchant_slug TEXT,
  merchant_logo_url TEXT,
  merchant_support_email TEXT,
  merchant_support_phone TEXT,
  merchant_phone TEXT,
  items JSONB,
  payment_accounts JSONB,
  notification_delivered BOOLEAN,
  payment_due_date DATE,
  pay_for_me_token TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email TEXT;
  v_merchant_id UUID;
  v_order_id UUID;
  v_is_token_lookup BOOLEAN := FALSE;
BEGIN
  IF p_merchant_slug IS NULL OR pg_catalog.btrim(p_merchant_slug) = '' THEN
    RAISE EXCEPTION 'merchant_slug_required';
  END IF;

  SELECT m.id INTO v_merchant_id
  FROM public.merchants m
  WHERE pg_catalog.lower(m.slug) = pg_catalog.lower(pg_catalog.btrim(p_merchant_slug))
  LIMIT 1;

  IF v_merchant_id IS NULL THEN
    RETURN;
  END IF;

  IF p_tracking_token IS NOT NULL AND pg_catalog.btrim(p_tracking_token) != '' THEN
    v_is_token_lookup := TRUE;
    SELECT o.id INTO v_order_id
    FROM public.orders o
    WHERE o.merchant_id = v_merchant_id
      AND o.tracking_token = p_tracking_token
    LIMIT 1;
  ELSE
    v_email := pg_catalog.lower(pg_catalog.btrim(p_email));

    IF v_email IS NULL OR v_email = '' THEN
      RAISE EXCEPTION 'email_required';
    END IF;

    IF p_order_id IS NULL AND (p_order_number IS NULL OR pg_catalog.btrim(p_order_number) = '') THEN
      RAISE EXCEPTION 'order_id_or_number_required';
    END IF;

    SELECT o.id INTO v_order_id
    FROM public.orders o
    WHERE o.merchant_id = v_merchant_id
      AND pg_catalog.lower(o.customer_email) = v_email
      AND (
        (
          p_order_id IS NOT NULL
          AND p_order_number IS NOT NULL
          AND o.id = p_order_id
          AND o.order_number = p_order_number
        )
        OR (
          p_order_id IS NOT NULL
          AND p_order_number IS NULL
          AND o.id = p_order_id
        )
        OR (
          p_order_id IS NULL
          AND p_order_number IS NOT NULL
          AND o.order_number = p_order_number
        )
      )
    LIMIT 1;
  END IF;

  IF v_order_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    o.id,
    o.order_number,
    o.shipping_status,
    o.payment_status,
    o.payment_method,
    o.subtotal,
    o.shipping_fee AS shipping_cost,
    o.discount_amount,
    o.tax_amount,
    o.gift_wrapping_fee,
    o.total,
    o.amount_paid,
    COALESCE(o.wallet_amount_used, 0) AS wallet_amount_used,
    GREATEST(
      COALESCE(
        (
          SELECT SUM(GREATEST(t.amount, 0))
          FROM public.customer_wallet_transactions t
          WHERE t.source_id = o.id
            AND t.merchant_id = o.merchant_id
            AND t.source_type = 'order_redemption'
            AND t.type = 'redemption'
            AND t.status = 'completed'
        ),
        0
      ) - COALESCE(
        (
          SELECT SUM(GREATEST(t.amount, 0))
          FROM public.customer_wallet_transactions t
          WHERE t.source_id = o.id
            AND t.merchant_id = o.merchant_id
            AND t.source_type = 'order_reversal'
            AND t.status = 'completed'
        ),
        0
      ),
      0
    ) AS wallet_ledger_used,
    COALESCE(
      (
        SELECT SUM(GREATEST(r.amount, 0))
        FROM public.customer_savings_redemptions r
        WHERE r.order_id = o.id
          AND r.merchant_id = o.merchant_id
          AND NOT (COALESCE(r.metadata, '{}'::jsonb) ? 'reversed_at')
      ),
      0
    ) AS savings_ledger_used,
    EXISTS (
      SELECT 1
      FROM public.customer_wallet_transactions rev
      WHERE rev.source_id = o.id
        AND rev.merchant_id = o.merchant_id
        AND rev.source_type = 'order_reversal'
        AND rev.status = 'completed'
    ) AS wallet_reversal_completed,
    COALESCE(
      (
        SELECT SUM(GREATEST(rev.amount, 0))
        FROM public.customer_wallet_transactions rev
        WHERE rev.source_id = o.id
          AND rev.merchant_id = o.merchant_id
          AND rev.source_type = 'order_reversal'
          AND rev.status = 'completed'
      ),
      0
    ) AS wallet_reversed_credit,
    o.currency,
    o.created_at,
    o.updated_at,
    o.customer_name,
    o.billing_company_name,
    CASE WHEN v_is_token_lookup THEN o.customer_email
    ELSE
      CASE WHEN o.customer_email IS NULL OR o.customer_email = '' THEN '***'
           WHEN pg_catalog.strpos(o.customer_email, '@') = 0 THEN '***'
           WHEN pg_catalog.length(pg_catalog.split_part(o.customer_email, '@', 1)) <= 2
             THEN pg_catalog.left(pg_catalog.split_part(o.customer_email, '@', 1), 1) || '***@' || pg_catalog.split_part(o.customer_email, '@', 2)
           ELSE pg_catalog.left(pg_catalog.split_part(o.customer_email, '@', 1), 2) || '***@' || pg_catalog.split_part(o.customer_email, '@', 2)
      END
    END AS customer_email,
    CASE WHEN v_is_token_lookup THEN o.customer_phone
    ELSE
      CASE WHEN o.customer_phone IS NULL OR o.customer_phone = '' THEN '***'
           WHEN pg_catalog.length(o.customer_phone) <= 6 THEN pg_catalog.repeat('*', pg_catalog.length(o.customer_phone))
           ELSE pg_catalog.left(o.customer_phone, 2) || pg_catalog.repeat('*', GREATEST(pg_catalog.length(o.customer_phone) - 4, 2)) || pg_catalog.right(o.customer_phone, 2)
      END
    END AS customer_phone,
    o.shipping_address,
    o.tracking_number,
    o.shipping_provider,
    o.paid_at,
    o.shipped_at,
    o.delivered_at,
    o.cancelled_at,
    o.external_source,
    o.import_job_id,
    m.id AS merchant_id,
    m.business_name AS merchant_business_name,
    m.slug AS merchant_slug,
    m.logo_url AS merchant_logo_url,
    m.support_email AS merchant_support_email,
    m.support_phone AS merchant_support_phone,
    m.phone AS merchant_phone,
    COALESCE(
      (
        SELECT pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'id', oi.id,
            'product_id', oi.product_id,
            'image_url', oi.image_url,
            'name', oi.name,
            'condition', oi.condition,
            'variant_name', oi.variant_name,
            'quantity', oi.quantity,
            'price', oi.price,
            'assurance_fee', oi.assurance_fee,
            'line_extension_amount', oi.line_extension_amount,
            'product_images', p.images
          )
          ORDER BY oi.line_id NULLS LAST, oi.id
        )
        FROM public.order_items oi
        LEFT JOIN public.products p ON p.id = oi.product_id
        WHERE oi.order_id = o.id
      ),
      '[]'::jsonb
    ) AS items,
    COALESCE(
      (
        SELECT pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'account_number', opa.account_number,
            'bank_name', opa.bank_name,
            'account_name', opa.account_name,
            'provider', CASE opa.provider WHEN 'piggyvest' THEN 'one_time' ELSE opa.provider END,
            'assignment_customer_email_source', opa.assignment_customer_email_source,
            'created_at', opa.created_at,
            'assigned_at', opa.assigned_at,
            'expires_at', opa.expires_at
          )
          ORDER BY opa.created_at DESC NULLS LAST, opa.account_number
        )
        FROM public.order_payment_accounts opa
        WHERE opa.order_id = o.id
      ),
      '[]'::jsonb
    ) AS payment_accounts,
    EXISTS (
      SELECT 1
      FROM public.immediate_order_notification_claims c
      WHERE c.order_id = o.id
        AND c.status = 'sent'
    ) AS notification_delivered,
    o.payment_due_date,
    CASE WHEN v_is_token_lookup THEN pfm.token ELSE NULL END AS pay_for_me_token
  FROM public.orders o
  JOIN public.merchants m ON m.id = o.merchant_id
  LEFT JOIN public.pay_for_me_links pfm ON pfm.order_id = o.id
  WHERE o.id = v_order_id
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.get_order_tracking(text, uuid, text, text, text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_order_tracking(text, uuid, text, text, text)
  TO anon, authenticated;

-- 13. Borrower-aware Oxygen workflow RPCs: preserve public.orders.customer_id
-- for the original requester while resolving third-party Pay-for-Me borrowers
-- through oxygen_private.order_borrower_customer_id(o.id, o.customer_id).
-- Pay-for-Me borrower-aware update from 20261101161538_oxygen_activation_canonical_reconciliation.sql
CREATE OR REPLACE FUNCTION oxygen_private.activation_trial(p_operation text,p_payload jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w public.oxygen_workflows%ROWTYPE; b oxygen_private.runtime_bindings%ROWTYPE;
 t oxygen_private.activation_trials%ROWTYPE; owner_id uuid; current_ref text; cancelled timestamptz;
 worker_op boolean; payment jsonb;
BEGIN
 IF auth.uid() IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR octet_length(p_payload::text)>100000
 OR p_operation NOT IN ('status','enqueue','claim','evidence','finish') THEN RAISE EXCEPTION 'Trial unavailable' USING ERRCODE='42501'; END IF;
 SELECT id,merchant_id,customer_id,order_id,environment,stage INTO w.id,w.merchant_id,w.customer_id,w.order_id,w.environment,w.stage FROM public.oxygen_workflows WHERE id=coalesce((p_payload->>'workflowId')::uuid,'52ab6696-762b-4e9f-8f99-a9d926a29b2c'::uuid)
 AND id IN ('52ab6696-762b-4e9f-8f99-a9d926a29b2c'::uuid,'1c0459fe-2d45-4d2c-b41a-0ac640ad9f89'::uuid) FOR UPDATE;
 IF NOT FOUND OR w.environment<>'staging' THEN RAISE EXCEPTION 'Trial unavailable' USING ERRCODE='42501'; END IF;
 SELECT enabled,environment,worker_user_id INTO b.enabled,b.environment,b.worker_user_id FROM oxygen_private.runtime_bindings WHERE merchant_id=w.merchant_id FOR SHARE;
 SELECT c.user_id,o.cancelled_at INTO owner_id,cancelled FROM public.orders o JOIN public.customers c ON c.id=oxygen_private.order_borrower_customer_id(o.id, o.customer_id) AND c.merchant_id=o.merchant_id
 WHERE o.id=w.order_id AND o.merchant_id=w.merchant_id AND oxygen_private.order_borrower_customer_id(o.id, o.customer_id)=w.customer_id FOR SHARE OF o,c;
 worker_op:=p_operation IN ('claim','evidence','finish') OR (p_operation IN ('enqueue','status') AND b.worker_user_id=auth.uid());
 IF NOT FOUND OR NOT coalesce(b.enabled,false) OR b.environment<>'staging'
 OR (worker_op AND b.worker_user_id IS DISTINCT FROM auth.uid()) OR (NOT worker_op AND owner_id IS DISTINCT FROM auth.uid())
 THEN RAISE EXCEPTION 'Trial unavailable' USING ERRCODE='42501'; END IF;
 SELECT booking_reference,status,result,evidence INTO t.booking_reference,t.status,t.result,t.evidence FROM oxygen_private.activation_trials WHERE workflow_id=w.id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Trial unavailable' USING ERRCODE='42501'; END IF;
 IF p_operation='status' THEN RETURN jsonb_build_object('status',t.status,'result',t.result,'orderConfirmed',EXISTS(SELECT 1 FROM oxygen_private.provider_states ps WHERE ps.workflow_id=w.id AND w.stage='activated' AND ps.state->>'bookingReference'=t.booking_reference::text AND ps.state->'booking'->>'status'='ACTIVATED' AND ps.state->>'paymentComplete'='true' AND ps.state->>'setupComplete'='true')); END IF;
 SELECT state->>'bookingReference' INTO current_ref FROM oxygen_private.provider_states WHERE workflow_id=w.id;
 IF current_ref IS DISTINCT FROM t.booking_reference::text OR cancelled IS NOT NULL THEN RAISE EXCEPTION 'Trial binding changed' USING ERRCODE='40001'; END IF;
 IF p_operation='enqueue' THEN
  IF t.status<>'ready' THEN RETURN jsonb_build_object('status',t.status); END IF;
  SELECT result INTO payment FROM oxygen_private.payment_recovery WHERE workflow_id=w.id AND booking_reference=t.booking_reference AND action='check_status' AND status='succeeded' ORDER BY created_at DESC LIMIT 1;
  -- Normal workflow status reads and callback recovery both provide durable confirmation.
  IF EXISTS (SELECT 1 FROM oxygen_private.provider_states s JOIN public.oxygen_workflows v ON v.id=s.workflow_id
   WHERE s.workflow_id=w.id AND v.stage='ready_for_activation'
   AND s.state->>'bookingReference'=t.booking_reference::text
   AND s.state->>'paymentComplete'='true' AND s.state->>'setupComplete'='true') THEN
   payment:=jsonb_build_object('paymentComplete',true,'setupComplete',true);
  END IF;
  IF payment->>'paymentComplete' IS DISTINCT FROM 'true' OR payment->>'setupComplete' IS DISTINCT FROM 'true'
  OR EXISTS(SELECT 1 FROM oxygen_private.commands c WHERE c.workflow_id=w.id AND (c.status IN ('queued','executing') OR(c.status='indeterminate' AND c.command->>'action'<>'approve_booking')))
  OR EXISTS(SELECT 1 FROM oxygen_private.payment_recovery r WHERE r.workflow_id=w.id AND r.status IN ('queued','executing')) THEN RAISE EXCEPTION 'Trial blocked' USING ERRCODE='40001'; END IF;
  UPDATE oxygen_private.activation_trials SET status='queued' WHERE workflow_id=w.id;
  RETURN jsonb_build_object('status','queued');
 END IF;
 IF p_operation='claim' THEN
  IF t.status<>'queued' THEN RETURN NULL; END IF;
  UPDATE oxygen_private.activation_trials SET status='executing' WHERE workflow_id=w.id;
  RETURN jsonb_build_object('status','executing','reference',t.booking_reference);
 END IF;
 IF t.status<>'executing' THEN RAISE EXCEPTION 'Trial not executing' USING ERRCODE='40001'; END IF;
 IF p_operation='evidence' THEN
  IF jsonb_array_length(t.evidence)>=32 OR jsonb_typeof(p_payload->'capture') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid evidence'; END IF;
  UPDATE oxygen_private.activation_trials SET evidence=evidence||jsonb_build_array(p_payload) WHERE workflow_id=w.id;
  RETURN jsonb_build_object('recorded',true);
 END IF;
 IF p_payload->>'status' IS NULL OR p_payload->>'status' NOT IN ('activated','rejected','indeterminate') OR jsonb_typeof(p_payload->'result') IS DISTINCT FROM 'object'
 OR (p_payload->'result')-ARRAY['loan_reference','status','alreadyActivated','loan_amount','product_amount','equity_percentage','equity_amount','total_charges','total_upfront_payment','first_repayment','loan_tenure']<>'{}' THEN RAISE EXCEPTION 'Invalid result'; END IF;
 IF p_payload->>'status'='activated' AND (p_payload->'result'->>'loan_reference' IS DISTINCT FROM t.booking_reference::text OR p_payload->'result'->>'status' IS DISTINCT FROM 'ACTIVATED') THEN RAISE EXCEPTION 'Activation unconfirmed'; END IF;
 UPDATE oxygen_private.activation_trials SET status=p_payload->>'status',result=p_payload->'result',completed_at=clock_timestamp() WHERE workflow_id=w.id;
 RETURN jsonb_build_object('recorded',true);
END $$;

-- Pay-for-Me borrower-aware update from 20261101190557_oxygen_activation_environment_interlocks.sql
CREATE OR REPLACE FUNCTION oxygen_private.approval_code_window(p_workflow_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE current_reference text; has_token boolean; sent_at timestamptz;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501'; END IF;
 SELECT s.state->>'bookingReference',s.state ? 'activityToken'
 INTO current_reference,has_token
 FROM public.oxygen_workflows w
 JOIN public.orders o ON o.id=w.order_id AND o.merchant_id=w.merchant_id AND oxygen_private.order_borrower_customer_id(o.id, o.customer_id)=w.customer_id
 JOIN public.customers u ON u.id=w.customer_id AND u.merchant_id=w.merchant_id
 LEFT JOIN oxygen_private.provider_states s ON s.workflow_id=w.id
 WHERE w.id=p_workflow_id AND u.user_id=auth.uid() AND EXISTS (SELECT 1 FROM oxygen_private.runtime_bindings b
  WHERE b.merchant_id=w.merchant_id AND b.environment=w.environment AND b.enabled);
 IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501'; END IF;
 IF current_reference IS NULL OR NOT coalesce(has_token,false) THEN RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM oxygen_private.commands WHERE workflow_id=p_workflow_id
   AND command->>'action'='trigger_approval_otp' AND status IN ('queued','executing','indeterminate')) THEN RETURN NULL; END IF;
 -- Use request-start time conservatively: provider/network delay cannot extend the code window.
 SELECT coalesce(c.started_at,c.completed_at) INTO sent_at
 FROM oxygen_private.commands c
 JOIN oxygen_private.provider_reference_history h ON h.command_id=c.id AND h.workflow_id=c.workflow_id
 WHERE c.workflow_id=p_workflow_id AND c.command->>'action'='trigger_approval_otp'
   AND c.status='succeeded' AND h.booking_reference::text=current_reference
 ORDER BY c.completed_at DESC,c.id DESC LIMIT 1;
 IF sent_at IS NULL THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('bookingReference',current_reference,'sentAt',sent_at,'expiresAt',sent_at+interval '5 minutes');
END $$;

-- Pay-for-Me borrower-aware update from 20261029055000_oxygen_operator_approval_retry.sql
CREATE OR REPLACE FUNCTION oxygen_private.authorize_staging_approval_retry(
 p_workflow uuid,p_command uuid,p_reference uuid,p_expected_version integer,
 p_provider_authorization text
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE w public.oxygen_workflows%ROWTYPE; c oxygen_private.commands%ROWTYPE;
 s jsonb; d jsonb;
BEGIN
 IF p_provider_authorization IS NULL OR length(btrim(p_provider_authorization)) NOT BETWEEN 20 AND 1000 THEN
  RAISE EXCEPTION 'Provider authorization required' USING ERRCODE='22023';
 END IF;
 SELECT id,order_id,merchant_id,customer_id,created_channel,environment,stage,version,created_at,updated_at INTO w FROM public.oxygen_workflows WHERE id=p_workflow FOR UPDATE;
 IF NOT FOUND OR w.environment<>'staging' OR w.stage<>'reconciliation_required'
  OR w.version<>p_expected_version THEN
  RAISE EXCEPTION 'Staging approval recovery unavailable' USING ERRCODE='55000';
 END IF;
 SELECT id,workflow_id,idempotency_key,expected_version,channel,command,status,created_at,started_at,completed_at INTO c FROM oxygen_private.commands WHERE id=p_command AND workflow_id=w.id FOR UPDATE;
 IF NOT FOUND OR c.status<>'indeterminate' OR c.command->>'action'<>'approve_booking' THEN
  RAISE EXCEPTION 'Uncertain approval command required' USING ERRCODE='55000';
 END IF;
 SELECT state INTO s FROM oxygen_private.provider_states WHERE workflow_id=w.id FOR UPDATE;
 SELECT diagnostic INTO d FROM oxygen_private.attempt_diagnostics WHERE command_id=c.id AND workflow_id=w.id;
 IF s->>'bookingReference' IS DISTINCT FROM p_reference::text
  OR s->'booking'->>'loan_reference' IS DISTINCT FROM p_reference::text
  OR s->'booking'->>'status' IS DISTINCT FROM 'BOOKED'
  OR s->'kyc'->>'address_status' IS DISTINCT FROM 'DONE'
  OR coalesce((s->>'paymentComplete')::boolean,false)
  OR coalesce((s->>'setupComplete')::boolean,false)
  OR s ?| ARRAY['paymentUrl','setupUrl']
  OR d->>'operation' IS DISTINCT FROM 'approve'
  OR d->>'httpStatus' IS DISTINCT FROM '500' THEN
  RAISE EXCEPTION 'Approval reference or evidence mismatch' USING ERRCODE='55000';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.orders o WHERE o.id=w.order_id
  AND o.merchant_id=w.merchant_id AND oxygen_private.order_borrower_customer_id(o.id, o.customer_id)=w.customer_id
  AND o.payment_status='unpaid' AND o.cancelled_at IS NULL AND o.currency='NGN'
  AND o.total=(s->'booking'->>'product_amount')::numeric)
  OR NOT EXISTS(SELECT 1 FROM oxygen_private.runtime_bindings b WHERE b.merchant_id=w.merchant_id
   AND b.environment='staging' AND b.enabled)
  OR EXISTS(SELECT 1 FROM oxygen_private.commands x WHERE x.workflow_id=w.id AND x.id<>c.id
   AND x.status IN ('queued','executing','indeterminate')) THEN
  RAISE EXCEPTION 'Order or workflow unavailable' USING ERRCODE='55000';
 END IF;
 INSERT INTO oxygen_private.approval_retry_authorizations(
  command_id,workflow_id,booking_reference,previous_status,previous_stage,previous_version,provider_authorization
 ) VALUES(c.id,w.id,p_reference,c.status,w.stage,w.version,btrim(p_provider_authorization));
 -- Superseded means explicitly permitted to try again, NOT confirmed failure.
 -- Response evidence, diagnostics and original history are never changed.
 UPDATE oxygen_private.commands SET status='superseded' WHERE id=c.id;
 UPDATE oxygen_private.provider_states SET state=state-'activityToken' WHERE workflow_id=w.id;
 UPDATE public.oxygen_workflows SET stage='approval_required',version=version+1,updated_at=now() WHERE id=w.id;
 INSERT INTO oxygen_private.history(workflow_id,command_id,stage,version)
 VALUES(w.id,c.id,'approval_required',w.version+1);
END $$;

-- Pay-for-Me borrower-aware update from 20261101190557_oxygen_activation_environment_interlocks.sql
CREATE OR REPLACE FUNCTION oxygen_private.callback_payment(p_workflow_id uuid,p_callback_id uuid,p_retry_key uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w public.oxygen_workflows%ROWTYPE; b oxygen_private.runtime_bindings%ROWTYPE;
 i oxygen_private.callback_inbox%ROWTYPE; a oxygen_private.payment_recovery%ROWTYPE;
 provider jsonb; current_ref uuid; cancelled timestamptz; currency text;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Callback unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO w FROM public.oxygen_workflows WHERE id=p_workflow_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Callback unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO b FROM oxygen_private.runtime_bindings WHERE merchant_id=w.merchant_id FOR SHARE;
 IF NOT FOUND OR NOT b.enabled OR b.environment IS DISTINCT FROM w.environment OR b.worker_user_id IS DISTINCT FROM auth.uid()
 THEN RAISE EXCEPTION 'Callback unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO i FROM oxygen_private.callback_inbox WHERE id=p_callback_id FOR UPDATE;
 IF NOT FOUND OR i.partner_reference IS DISTINCT FROM b.partner_reference OR i.environment IS DISTINCT FROM w.environment OR i.status<>'queued'
 OR i.next_attempt_at>now() OR i.retry_key IS DISTINCT FROM p_retry_key OR i.event->>'kind' IS DISTINCT FROM 'transaction'
 THEN RAISE EXCEPTION 'Callback unavailable' USING ERRCODE='42501'; END IF;
 SELECT state INTO provider FROM oxygen_private.provider_states WHERE workflow_id=w.id;
 current_ref:=(provider->>'bookingReference')::uuid;
 IF current_ref IS NULL OR i.event->>'bookedLoanReference' IS DISTINCT FROM current_ref::text
 THEN RAISE EXCEPTION 'Callback unavailable' USING ERRCODE='42501'; END IF;
 SELECT o.cancelled_at,o.currency INTO cancelled,currency FROM public.orders o
 JOIN public.customers c ON c.id=oxygen_private.order_borrower_customer_id(o.id, o.customer_id) AND c.merchant_id=o.merchant_id
 WHERE o.id=w.order_id AND o.merchant_id=w.merchant_id AND oxygen_private.order_borrower_customer_id(o.id, o.customer_id)=w.customer_id FOR SHARE OF o,c;
 IF NOT FOUND OR cancelled IS NOT NULL OR currency<>'NGN'
 OR w.stage NOT IN ('payment_required','ready_for_activation','reconciliation_required')
 OR (w.stage='reconciliation_required' AND NOT EXISTS(SELECT 1 FROM oxygen_private.commands c WHERE c.workflow_id=w.id AND c.status='indeterminate' AND c.command->>'action'='approve_booking'))
 OR EXISTS(SELECT 1 FROM oxygen_private.commands c WHERE c.workflow_id=w.id AND
 (c.status IN ('queued','executing') OR (c.status='indeterminate' AND c.command->>'action'<>'approve_booking')))
 THEN RAISE EXCEPTION 'Callback recovery blocked' USING ERRCODE='40001'; END IF;
 SELECT * INTO a FROM oxygen_private.payment_recovery WHERE workflow_id=w.id AND idempotency_key=p_retry_key;
 IF FOUND THEN
  IF a.action<>'check_status' OR a.expected_version<>w.version OR a.booking_reference<>current_ref THEN RAISE EXCEPTION 'Callback recovery conflict' USING ERRCODE='40001'; END IF;
 ELSE
  -- Workflow lock serializes against customer recovery enqueue/claim.
  IF EXISTS(SELECT 1 FROM oxygen_private.payment_recovery WHERE workflow_id=w.id AND status IN ('queued','executing')) THEN RAISE EXCEPTION 'Callback recovery pending' USING ERRCODE='40001'; END IF;
  INSERT INTO oxygen_private.payment_recovery(workflow_id,booking_reference,expected_version,idempotency_key,action)
  VALUES(w.id,current_ref,w.version,p_retry_key,'check_status') RETURNING * INTO a;
 END IF;
 RETURN jsonb_build_object('commandId',a.id,'reference',current_ref,'status',a.status,'environment',w.environment,
  'result',CASE WHEN a.status='succeeded' AND jsonb_typeof(a.result->'paymentComplete')='boolean'
   AND jsonb_typeof(a.result->'setupComplete')='boolean'
   THEN jsonb_build_object('paymentComplete',a.result->'paymentComplete','setupComplete',a.result->'setupComplete')
   ELSE NULL END);
END $$;

-- Pay-for-Me borrower-aware update from 20261101190410_oxygen_general_activation.sql
CREATE OR REPLACE FUNCTION oxygen_private.general_activation(p_operation text,p_workflow_id uuid,p_payload jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w public.oxygen_workflows%ROWTYPE; b oxygen_private.runtime_bindings%ROWTYPE;
 a oxygen_private.general_activations%ROWTYPE; s jsonb; o record; p record;
BEGIN
 IF auth.uid() IS NULL OR p_operation NOT IN ('claim','finish','reconcile')
 OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR octet_length(p_payload::text)>110000 THEN
  RAISE EXCEPTION 'Activation unavailable' USING ERRCODE='42501';
 END IF;
 SELECT id,merchant_id,customer_id,order_id,environment,stage,version INTO w.id,w.merchant_id,w.customer_id,w.order_id,w.environment,w.stage,w.version
 FROM public.oxygen_workflows WHERE id=p_workflow_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Activation unavailable' USING ERRCODE='42501'; END IF;
 SELECT worker_user_id,environment,enabled INTO b.worker_user_id,b.environment,b.enabled FROM oxygen_private.runtime_bindings WHERE merchant_id=w.merchant_id FOR SHARE;
 IF NOT FOUND OR NOT coalesce(b.enabled,false) OR b.worker_user_id IS DISTINCT FROM auth.uid() OR b.environment IS DISTINCT FROM w.environment THEN
  RAISE EXCEPTION 'Activation unavailable' USING ERRCODE='42501';
 END IF;
 SELECT id,workflow_id,merchant_id,customer_id,order_id,environment,application_reference,booking_reference,amount,status,ciphertext,created_at,finished_at INTO a
 FROM oxygen_private.general_activations WHERE workflow_id=w.id FOR UPDATE;
 IF p_operation='finish' THEN
  IF a.id IS NULL OR a.status<>'executing' OR p_payload-ARRAY['attemptId','reference','status','ciphertext']<>'{}'::jsonb
  OR p_payload->>'attemptId' IS DISTINCT FROM a.id::text OR p_payload->>'reference' IS DISTINCT FROM a.booking_reference::text
  OR p_payload->>'status' NOT IN ('activated','indeterminate') OR p_payload->>'status' IS NULL
  OR p_payload->>'ciphertext' IS NULL OR p_payload->>'ciphertext' !~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'
  OR octet_length(p_payload->>'ciphertext') NOT BETWEEN 40 AND 100000 THEN
   RAISE EXCEPTION 'Activation unavailable' USING ERRCODE='40001';
  END IF;
  UPDATE oxygen_private.general_activations SET status=p_payload->>'status',ciphertext=p_payload->>'ciphertext',finished_at=clock_timestamp() WHERE id=a.id;
  RETURN jsonb_build_object('recorded',true);
 END IF;
 IF p_operation='claim' AND a.id IS NOT NULL THEN RETURN jsonb_build_object('status',a.status,'environment',a.environment); END IF;
 IF p_operation='claim' AND (p_payload<>'{}'::jsonb OR NOT EXISTS(SELECT 1 FROM oxygen_private.general_activation_policy WHERE environment=w.environment AND enabled)) THEN
  RAISE EXCEPTION 'Activation disabled' USING ERRCODE='42501';
 END IF;
 SELECT o1.total,o1.currency,o1.payment_method,o1.cancelled_at,o1.payment_status INTO o FROM public.orders o1
 JOIN public.customers c ON c.id=oxygen_private.order_borrower_customer_id(o1.id, o1.customer_id) AND c.merchant_id=o1.merchant_id
 WHERE o1.id=w.order_id AND o1.merchant_id=w.merchant_id AND oxygen_private.order_borrower_customer_id(o1.id, o1.customer_id)=w.customer_id FOR SHARE OF o1,c;
 IF NOT FOUND OR o.cancelled_at IS NOT NULL OR o.payment_method IS DISTINCT FROM 'oxygen' OR o.currency IS DISTINCT FROM 'NGN'
 OR o.total IS NULL OR o.total<=0 OR o.payment_status IS DISTINCT FROM 'unpaid' THEN
  RAISE EXCEPTION 'Order unavailable' USING ERRCODE='40001';
 END IF;
 SELECT state INTO s FROM oxygen_private.provider_states WHERE workflow_id=w.id FOR UPDATE;
 IF s->>'applicationReference' IS NULL OR s->>'bookingReference' IS NULL
 OR s->'booking'->>'loan_reference' IS DISTINCT FROM s->>'bookingReference'
 OR coalesce(s->'booking'->>'status','') NOT IN ('APPROVED','ACTIVATED')
 OR (s->'booking'->>'product_amount')::numeric IS DISTINCT FROM o.total THEN
  RAISE EXCEPTION 'Activation binding changed' USING ERRCODE='40001';
 END IF;
 IF p_operation='reconcile' THEN
  IF p_payload<>'{}'::jsonb OR a.status IS DISTINCT FROM 'activated' OR a.ciphertext IS NULL
  OR a.merchant_id IS DISTINCT FROM w.merchant_id OR a.customer_id IS DISTINCT FROM w.customer_id
  OR a.order_id IS DISTINCT FROM w.order_id OR a.environment IS DISTINCT FROM w.environment
  OR a.application_reference::text IS DISTINCT FROM s->>'applicationReference'
  OR a.booking_reference::text IS DISTINCT FROM s->>'bookingReference' OR a.amount IS DISTINCT FROM o.total THEN
   RAISE EXCEPTION 'Activation evidence unavailable' USING ERRCODE='40001';
  END IF;
  IF w.stage='activated' AND s->'booking'->>'status'='ACTIVATED' THEN RETURN jsonb_build_object('orderConfirmed',true); END IF;
  UPDATE oxygen_private.provider_states SET state=jsonb_set(s||jsonb_build_object('paymentComplete',true,'setupComplete',true),'{booking,status}','"ACTIVATED"'::jsonb) WHERE workflow_id=w.id;
  UPDATE public.oxygen_workflows SET stage='activated',version=version+1,updated_at=clock_timestamp() WHERE id=w.id;
  RETURN jsonb_build_object('orderConfirmed',true);
 END IF;
 -- Existing trial and general execution may never compete for the same workflow.
 IF w.stage NOT IN ('payment_required','ready_for_activation','reconciliation_required')
 OR (w.stage='reconciliation_required' AND NOT EXISTS(SELECT 1 FROM oxygen_private.commands c WHERE c.workflow_id=w.id AND c.status='indeterminate' AND c.command->>'action'='approve_booking'))
 OR EXISTS(SELECT 1 FROM oxygen_private.activation_trials WHERE workflow_id=w.id)
 OR EXISTS(SELECT 1 FROM oxygen_private.commands c WHERE c.workflow_id=w.id AND (c.status IN ('queued','executing') OR (c.status='indeterminate' AND c.command->>'action'<>'approve_booking')))
 OR EXISTS(SELECT 1 FROM oxygen_private.payment_recovery r WHERE r.workflow_id=w.id AND r.status IN ('queued','executing')) THEN
  RAISE EXCEPTION 'Activation blocked' USING ERRCODE='40001';
 END IF;
 SELECT status,result,expected_version,completed_at INTO p FROM oxygen_private.payment_recovery WHERE workflow_id=w.id AND booking_reference::text=s->>'bookingReference' AND action='check_status' ORDER BY created_at DESC,id DESC LIMIT 1;
 IF NOT FOUND OR p.status<>'succeeded' OR p.expected_version IS DISTINCT FROM w.version
 OR p.completed_at IS NULL OR p.completed_at < clock_timestamp()-interval '10 minutes'
 OR p.result->'paymentComplete' IS DISTINCT FROM 'true'::jsonb OR p.result->'setupComplete' IS DISTINCT FROM 'true'::jsonb THEN
  RAISE EXCEPTION 'Payment unconfirmed' USING ERRCODE='40001';
 END IF;
 INSERT INTO oxygen_private.general_activations(workflow_id,merchant_id,customer_id,order_id,environment,application_reference,booking_reference,amount,status)
 VALUES(w.id,w.merchant_id,w.customer_id,w.order_id,w.environment,(s->>'applicationReference')::uuid,(s->>'bookingReference')::uuid,o.total,'executing') RETURNING id INTO a.id;
 RETURN jsonb_build_object('attemptId',a.id,'reference',s->>'bookingReference','environment',w.environment);
END $$;

-- Pay-for-Me borrower-aware update from 20261103193000_oxygen_general_activation_reconcile_recovery.sql
CREATE OR REPLACE FUNCTION oxygen_private.general_activation_reconcile_conflict(p_workflow_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w public.oxygen_workflows%ROWTYPE; a oxygen_private.general_activations%ROWTYPE; o record; s jsonb;
BEGIN
 SELECT * INTO w FROM public.oxygen_workflows WHERE id=p_workflow_id;
 SELECT * INTO a FROM oxygen_private.general_activations WHERE workflow_id=p_workflow_id;
 -- Do not create a review from unconfirmed or unbound evidence.
 IF a.id IS NULL OR a.status IS DISTINCT FROM 'activated' OR a.ciphertext IS NULL
 OR a.workflow_id IS DISTINCT FROM w.id OR a.merchant_id IS DISTINCT FROM w.merchant_id
 OR a.customer_id IS DISTINCT FROM w.customer_id OR a.order_id IS DISTINCT FROM w.order_id
 OR a.environment IS DISTINCT FROM w.environment THEN RETURN false; END IF;
 IF EXISTS (SELECT 1 FROM oxygen_private.general_activation_reconcile_conflicts WHERE workflow_id=w.id AND resolved_at IS NULL) THEN RETURN true; END IF;
 SELECT o1.total,o1.currency,o1.payment_method,o1.cancelled_at,o1.payment_status INTO o
 FROM public.orders o1 JOIN public.customers c ON c.id=oxygen_private.order_borrower_customer_id(o1.id, o1.customer_id) AND c.merchant_id=o1.merchant_id
 WHERE o1.id=w.order_id AND o1.merchant_id=w.merchant_id AND oxygen_private.order_borrower_customer_id(o1.id, o1.customer_id)=w.customer_id FOR SHARE OF o1,c;
 SELECT state INTO s FROM oxygen_private.provider_states WHERE workflow_id=w.id FOR UPDATE;
 IF o.total IS NULL OR o.total<=0 OR o.currency IS DISTINCT FROM 'NGN'
 OR o.payment_method IS DISTINCT FROM 'oxygen' OR o.cancelled_at IS NOT NULL
 OR o.payment_status IS DISTINCT FROM 'unpaid' OR a.amount IS DISTINCT FROM o.total
 OR a.application_reference::text IS DISTINCT FROM s->>'applicationReference'
 OR a.booking_reference::text IS DISTINCT FROM s->>'bookingReference'
 OR s->'booking'->>'loan_reference' IS DISTINCT FROM a.booking_reference::text
 OR coalesce(s->'booking'->>'status','') NOT IN ('APPROVED','ACTIVATED')
 OR (CASE WHEN pg_catalog.pg_input_is_valid(s->'booking'->>'product_amount','numeric')
   THEN (s->'booking'->>'product_amount')::numeric IS DISTINCT FROM o.total ELSE true END) THEN
  INSERT INTO oxygen_private.general_activation_reconcile_conflicts(workflow_id,activation_id)
   VALUES(w.id,a.id) ON CONFLICT(workflow_id) DO UPDATE SET activation_id=excluded.activation_id,observed_at=clock_timestamp(),resolved_at=NULL;
  RETURN true;
 END IF;
 RETURN false;
END $$;

-- Pay-for-Me borrower-aware update from 20261103022614_oxygen_safe_nin_retry.sql
CREATE OR REPLACE FUNCTION oxygen_private.nin_retry_proof(p_workflow_id uuid, p_version integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce((
  SELECT c.status = 'failed'
   AND d.diagnostic->>'outcome' = 'not_sent'
   AND d.diagnostic->>'operation' IN ('kyc','nin')
   AND d.application_reference::text = s.state->>'applicationReference'
   AND d.expires_at > pg_catalog.now()
   AND w.version = p_version
   AND w.stage IN ('eligibility_required','kyc_required')
   AND s.state->>'validated' = 'true'
   AND s.state->>'eligible' = 'true'
   AND s.state->'kyc'->>'phone_status' = 'DONE'
   AND s.state->'kyc'->>'bvn_status' = 'DONE'
   AND s.state->'kyc'->>'selfie_status' = 'DONE'
   AND s.state->'kyc'->>'nin_status' = 'NOT_DONE'
   AND NOT (s.state ? 'bookingReference')
   AND NOT EXISTS (SELECT 1 FROM oxygen_private.commands active
    WHERE active.workflow_id = w.id AND active.status IN ('queued','executing','indeterminate'))
  FROM public.oxygen_workflows w
  JOIN public.orders o ON o.id=w.order_id AND o.merchant_id=w.merchant_id AND oxygen_private.order_borrower_customer_id(o.id, o.customer_id)=w.customer_id
  JOIN oxygen_private.runtime_bindings b ON b.merchant_id=w.merchant_id AND b.environment=w.environment AND b.enabled
  JOIN oxygen_private.provider_states s ON s.workflow_id = w.id
  JOIN LATERAL (
   SELECT id,status FROM oxygen_private.commands
   WHERE workflow_id = w.id AND command->>'action' = 'validate_nin'
   ORDER BY expected_version DESC, created_at DESC, id DESC LIMIT 1
  ) c ON true
  LEFT JOIN oxygen_private.attempt_diagnostics d ON d.command_id = c.id AND d.workflow_id = w.id
  WHERE w.id = p_workflow_id AND o.payment_method='oxygen' AND o.payment_status='unpaid'
   AND o.cancelled_at IS NULL AND o.currency='NGN' AND o.total>0
 ), false);
$$;

-- Pay-for-Me borrower-aware update from 20261101190557_oxygen_activation_environment_interlocks.sql
CREATE OR REPLACE FUNCTION oxygen_private.payment_recovery_access(p_operation text,p_workflow_id uuid,p_payload jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w public.oxygen_workflows%ROWTYPE; b oxygen_private.runtime_bindings%ROWTYPE;
 a oxygen_private.payment_recovery%ROWTYPE; owner_id uuid; current_ref uuid; provider jsonb; order_status text;
 cancelled timestamptz; current_currency text; v_result jsonb; v_status jsonb; payment_url text; setup_url text;
 checked_at timestamptz; latest_outcome text; running boolean; blocked boolean; worker_op boolean;
BEGIN
 IF auth.uid() IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>131072 THEN RAISE EXCEPTION 'Recovery unavailable' USING ERRCODE='42501'; END IF;
 IF p_operation NOT IN ('status','enqueue','abandon','claim','evidence','evidence_read','finish') THEN RAISE EXCEPTION 'Recovery unavailable' USING ERRCODE='22023'; END IF;
 worker_op:=p_operation IN ('claim','evidence','evidence_read','finish');
 SELECT * INTO w FROM public.oxygen_workflows WHERE id=p_workflow_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Recovery unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO b FROM oxygen_private.runtime_bindings WHERE merchant_id=w.merchant_id FOR SHARE;
 SELECT u.user_id,o.payment_status,o.cancelled_at,o.currency INTO owner_id,order_status,cancelled,current_currency
 FROM public.orders o JOIN public.customers u ON u.id=oxygen_private.order_borrower_customer_id(o.id, o.customer_id) AND u.merchant_id=o.merchant_id
 WHERE o.id=w.order_id AND o.merchant_id=w.merchant_id AND oxygen_private.order_borrower_customer_id(o.id, o.customer_id)=w.customer_id FOR SHARE OF o,u;
 IF NOT FOUND OR NOT coalesce(b.enabled,false) OR b.environment IS DISTINCT FROM w.environment
 OR (worker_op AND b.worker_user_id IS DISTINCT FROM auth.uid()) OR (NOT worker_op AND owner_id IS DISTINCT FROM auth.uid())
 THEN RAISE EXCEPTION 'Recovery unavailable' USING ERRCODE='42501'; END IF;
 SELECT state INTO provider FROM oxygen_private.provider_states WHERE workflow_id=w.id;
 current_ref:=(provider->>'bookingReference')::uuid;
 IF p_operation NOT IN ('evidence','evidence_read') AND (current_ref IS NULL OR cancelled IS NOT NULL OR current_currency<>'NGN' OR w.stage='activated'
 OR (w.stage='reconciliation_required' AND NOT EXISTS(SELECT 1 FROM oxygen_private.commands c WHERE c.workflow_id=w.id AND c.status='indeterminate' AND c.command->>'action'='approve_booking'))
 OR EXISTS(SELECT 1 FROM oxygen_private.commands c WHERE c.workflow_id=w.id AND c.status IN ('queued','executing'))
) THEN RAISE EXCEPTION 'Recovery unavailable' USING ERRCODE='40001'; END IF;
 IF p_operation='status' THEN
  SELECT result,completed_at INTO v_status,checked_at FROM oxygen_private.payment_recovery
  WHERE workflow_id=w.id AND booking_reference=current_ref AND action='check_status' AND status='succeeded' ORDER BY created_at DESC,id DESC LIMIT 1;
  v_status:=coalesce(v_status,jsonb_build_object('paymentComplete',provider->'paymentComplete','setupComplete',provider->'setupComplete'));
  SELECT result->>'paymentUrl' INTO payment_url FROM oxygen_private.payment_recovery WHERE workflow_id=w.id AND booking_reference=current_ref AND action='resend_upfront' AND status='succeeded' ORDER BY created_at DESC,id DESC LIMIT 1;
  SELECT result->>'setupUrl' INTO setup_url FROM oxygen_private.payment_recovery WHERE workflow_id=w.id AND booking_reference=current_ref AND action='resend_repayment' AND status='succeeded' ORDER BY created_at DESC,id DESC LIMIT 1;
  payment_url:=coalesce(payment_url,provider->>'paymentUrl');
  setup_url:=coalesce(setup_url,provider->>'setupUrl');
  SELECT status INTO latest_outcome FROM oxygen_private.payment_recovery WHERE workflow_id=w.id AND booking_reference=current_ref AND status IN ('succeeded','failed','indeterminate') ORDER BY created_at DESC,id DESC LIMIT 1;
  SELECT EXISTS(SELECT 1 FROM oxygen_private.payment_recovery WHERE workflow_id=w.id AND status IN ('queued','executing')) INTO running;
  SELECT EXISTS(SELECT 1 FROM oxygen_private.payment_recovery WHERE workflow_id=w.id AND booking_reference=current_ref AND action=CASE WHEN (v_status->>'paymentComplete')::boolean THEN 'resend_repayment' ELSE 'resend_upfront' END AND status='indeterminate') INTO blocked;
  RETURN jsonb_build_object('reference',current_ref,'paymentComplete',v_status->'paymentComplete','setupComplete',v_status->'setupComplete','checkedAt',checked_at,
   'paymentUrl',CASE WHEN order_status='unpaid' AND NOT blocked AND coalesce((v_status->>'paymentComplete')::boolean,false)=false THEN payment_url ELSE NULL END,
   'setupUrl',CASE WHEN order_status='unpaid' AND NOT blocked AND coalesce((v_status->>'setupComplete')::boolean,false)=false THEN setup_url ELSE NULL END,
   'lastOutcome',latest_outcome,'pending',running,'resendBlocked',blocked);
 END IF;
 -- Activation holds the same workflow lock; status checks remain available,
 -- but no new provider resend can race or follow an uncertain activation.
 IF p_operation='enqueue' AND p_payload->>'action' IS DISTINCT FROM 'check_status'
  AND EXISTS(SELECT 1 FROM oxygen_private.general_activations g WHERE g.workflow_id=w.id AND g.status IN ('executing','indeterminate'))
 THEN RAISE EXCEPTION 'Activation pending' USING ERRCODE='40001'; END IF;
 IF p_operation='enqueue' THEN
  IF p_payload-ARRAY['workflowId','reference','version','idempotencyKey','action']<>'{}'::jsonb OR p_payload->>'action' IS NULL OR p_payload->>'action' NOT IN ('check_status','resend_upfront','resend_repayment')
  OR p_payload->>'workflowId' IS DISTINCT FROM w.id::text OR (p_payload->>'reference')::uuid IS DISTINCT FROM current_ref OR (p_payload->>'version')::integer IS DISTINCT FROM w.version OR p_payload->>'idempotencyKey' IS NULL
  THEN RAISE EXCEPTION 'Stale recovery request' USING ERRCODE='40001'; END IF;
  SELECT * INTO a FROM oxygen_private.payment_recovery WHERE workflow_id=w.id AND idempotency_key=(p_payload->>'idempotencyKey')::uuid;
  IF FOUND THEN
   IF a.action IS DISTINCT FROM p_payload->>'action' OR a.expected_version<>w.version OR a.booking_reference<>current_ref THEN RAISE EXCEPTION 'Recovery idempotency conflict'; END IF;
   RETURN jsonb_build_object('commandId',a.id,'status',a.status);
  END IF;
  IF p_payload->>'action'<>'check_status' THEN
   IF order_status<>'unpaid' OR NOT coalesce(provider->'booking'->>'status'='APPROVED' OR w.stage='reconciliation_required',false)
    OR EXISTS(SELECT 1 FROM oxygen_private.payment_recovery WHERE workflow_id=w.id AND booking_reference=current_ref AND action=p_payload->>'action' AND status='indeterminate')
   THEN RAISE EXCEPTION 'Recovery confirmation required'; END IF;
   SELECT result,completed_at INTO v_status,checked_at FROM oxygen_private.payment_recovery WHERE workflow_id=w.id AND booking_reference=current_ref AND action='check_status' AND status='succeeded' ORDER BY created_at DESC,id DESC LIMIT 1;
   IF checked_at IS NULL OR checked_at<now()-interval '5 minutes' OR
    (CASE WHEN p_payload->>'action'='resend_upfront' THEN (v_status->>'paymentComplete')::boolean ELSE (v_status->>'setupComplete')::boolean END) IS DISTINCT FROM false
   THEN RAISE EXCEPTION 'Fresh incomplete payment status required'; END IF;
  END IF;
  INSERT INTO oxygen_private.payment_recovery(workflow_id,booking_reference,expected_version,idempotency_key,action)
  VALUES(w.id,current_ref,w.version,(p_payload->>'idempotencyKey')::uuid,p_payload->>'action') RETURNING * INTO a;
  RETURN jsonb_build_object('commandId',a.id,'status',a.status);
 END IF;
 SELECT * INTO a FROM oxygen_private.payment_recovery WHERE id=(p_payload->>'commandId')::uuid AND workflow_id=w.id FOR UPDATE;
 IF NOT FOUND OR (p_operation NOT IN ('evidence','evidence_read') AND (a.booking_reference<>current_ref OR a.expected_version<>w.version)) THEN RAISE EXCEPTION 'Stale recovery command' USING ERRCODE='40001'; END IF;
 IF p_operation='abandon' THEN
  IF a.status<>'queued' THEN RAISE EXCEPTION 'Recovery already claimed'; END IF;
  UPDATE oxygen_private.payment_recovery SET status='failed',completed_at=clock_timestamp() WHERE id=a.id;
  RETURN jsonb_build_object('recorded',true);
 END IF;
 IF p_operation='claim' AND a.action<>'check_status'
  AND EXISTS(SELECT 1 FROM oxygen_private.general_activations g WHERE g.workflow_id=w.id AND g.status IN ('executing','indeterminate'))
 THEN RAISE EXCEPTION 'Activation pending' USING ERRCODE='40001'; END IF;
 IF p_operation='claim' THEN
  IF a.status<>'queued' THEN RETURN NULL; END IF;
  IF a.action<>'check_status' AND order_status<>'unpaid' THEN RAISE EXCEPTION 'Order unavailable'; END IF;
  UPDATE oxygen_private.payment_recovery SET status='executing' WHERE id=a.id;
  RETURN jsonb_build_object('reference',current_ref,'action',a.action,'environment',w.environment);
 END IF;
 IF p_operation='evidence_read' THEN RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('sequence',sequence,'ciphertext',ciphertext) ORDER BY sequence),'[]'::jsonb) FROM oxygen_private.payment_recovery_evidence WHERE command_id=a.id AND expires_at>now()); END IF;
 IF a.status<>'executing' THEN RAISE EXCEPTION 'Recovery not executing'; END IF;
 IF p_operation='evidence' THEN
  IF p_payload->>'sequence' IS NULL OR (p_payload->>'sequence')::integer NOT BETWEEN 1 AND 20 OR p_payload->>'ciphertext' IS NULL
   OR octet_length(p_payload->>'ciphertext') NOT BETWEEN 40 AND 65536 OR p_payload->>'ciphertext' !~ '^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+$' THEN RAISE EXCEPTION 'Invalid evidence'; END IF;
  INSERT INTO oxygen_private.payment_recovery_evidence(command_id,sequence,ciphertext) VALUES(a.id,(p_payload->>'sequence')::integer,p_payload->>'ciphertext') ON CONFLICT DO NOTHING;
  DELETE FROM oxygen_private.payment_recovery_evidence e USING oxygen_private.payment_recovery r WHERE e.command_id=r.id AND r.workflow_id=w.id AND e.expires_at<=now();
  RETURN jsonb_build_object('recorded',true);
 END IF;
 v_result:=coalesce(p_payload->'result','{}');
 IF p_payload->>'outcome' IS NULL OR p_payload->>'outcome' NOT IN ('succeeded','failed','indeterminate') OR jsonb_typeof(v_result)<>'object' OR octet_length(v_result::text)>45000 THEN RAISE EXCEPTION 'Invalid recovery result'; END IF;
 IF p_payload->>'outcome'='succeeded' THEN
  IF a.action='check_status' THEN
   IF v_result-ARRAY['paymentComplete','setupComplete']<>'{}'::jsonb OR jsonb_typeof(v_result->'paymentComplete') IS DISTINCT FROM 'boolean' OR jsonb_typeof(v_result->'setupComplete') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Invalid status'; END IF;
  ELSE
   IF order_status<>'unpaid' THEN RAISE EXCEPTION 'Order unavailable'; END IF;
   payment_url:=CASE WHEN a.action='resend_upfront' THEN v_result->>'paymentUrl' ELSE v_result->>'setupUrl' END;
   IF (a.action='resend_upfront' AND v_result-ARRAY['paymentUrl']<>'{}'::jsonb) OR (a.action='resend_repayment' AND v_result-ARRAY['setupUrl']<>'{}'::jsonb)
    OR payment_url IS NULL OR length(payment_url)>20000 OR payment_url !~ '^https://[^/@:?#[:space:]]+([/?#]|$)' THEN RAISE EXCEPTION 'Invalid hosted URL'; END IF;
  END IF;
 ELSE
  IF v_result<>'{}'::jsonb THEN RAISE EXCEPTION 'Failure cannot overwrite result'; END IF;
 END IF;
 IF p_payload->'diagnostic' IS NOT NULL AND p_payload->'diagnostic'<>'null'::jsonb AND (jsonb_typeof(p_payload->'diagnostic')<>'object' OR octet_length((p_payload->'diagnostic')::text)>4096 OR (p_payload->'diagnostic')-ARRAY['operation','kind','outcome','httpStatus','providerCode','providerMessage','providerRequestId','capture','occurredAt','durationMs']<>'{}'::jsonb) THEN RAISE EXCEPTION 'Invalid diagnostic'; END IF;
 UPDATE oxygen_private.payment_recovery SET status=p_payload->>'outcome',result=v_result,diagnostic=p_payload->'diagnostic',completed_at=clock_timestamp() WHERE id=a.id;
 RETURN jsonb_build_object('recorded',true);
END $$;

-- Pay-for-Me borrower-aware update from 20261102210119_oxygen_handoff_validate_before_consume.sql
CREATE OR REPLACE FUNCTION oxygen_private.phone_handoff(p_operation text,p_workflow_id uuid,p_hash text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w public.oxygen_workflows%ROWTYPE; b oxygen_private.runtime_bindings%ROWTYPE;
 h oxygen_private.phone_handoffs%ROWTYPE; s jsonb; owner_id uuid; deadline timestamptz;
BEGIN
 IF auth.uid() IS NULL OR p_operation IS NULL OR p_operation NOT IN ('issue','peek','consume') OR p_hash IS NULL
 OR p_hash !~ '^[a-f0-9]{64}$' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
 OR octet_length(p_payload::text)>25000 THEN RAISE EXCEPTION 'Phone handoff unavailable' USING ERRCODE='42501'; END IF;
 IF p_operation IN ('peek','consume') THEN
  SELECT workflow_id INTO p_workflow_id FROM oxygen_private.phone_handoffs WHERE token_hash=p_hash;
 END IF;
 -- Consistent workflow -> binding -> provider -> token lock order for issue/redeem races.
 SELECT id,merchant_id,customer_id,order_id,environment,stage INTO w.id,w.merchant_id,w.customer_id,w.order_id,w.environment,w.stage
 FROM public.oxygen_workflows WHERE id=p_workflow_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Phone handoff unavailable' USING ERRCODE='42501'; END IF;
 SELECT worker_user_id,environment,enabled INTO b.worker_user_id,b.environment,b.enabled
 FROM oxygen_private.runtime_bindings WHERE merchant_id=w.merchant_id FOR SHARE;
 IF NOT FOUND OR NOT coalesce(b.enabled,false) OR b.environment IS DISTINCT FROM w.environment THEN
  RAISE EXCEPTION 'Phone handoff unavailable' USING ERRCODE='42501'; END IF;
 SELECT c.user_id INTO owner_id FROM public.customers c JOIN public.orders o ON oxygen_private.order_borrower_customer_id(o.id, o.customer_id)=c.id AND o.merchant_id=c.merchant_id
 WHERE o.id=w.order_id AND o.merchant_id=w.merchant_id AND c.id=w.customer_id AND o.cancelled_at IS NULL
 AND o.payment_method='oxygen' FOR SHARE OF o,c;
 IF NOT FOUND OR (p_operation='issue' AND owner_id IS DISTINCT FROM auth.uid())
 OR (p_operation IN ('peek','consume') AND b.worker_user_id IS DISTINCT FROM auth.uid()) THEN
  RAISE EXCEPTION 'Phone handoff unavailable' USING ERRCODE='42501'; END IF;
 SELECT state INTO s FROM oxygen_private.provider_states WHERE workflow_id=w.id FOR SHARE;
 IF NOT FOUND OR s->>'validated' IS DISTINCT FROM 'true' OR s->>'applicationReference' IS NULL
 OR s->>'bookingReference' IS NOT NULL OR s->'kyc'->>'selfie_status'='DONE'
 OR w.stage IN ('activated','cancelled','expired') THEN RAISE EXCEPTION 'Phone handoff unavailable' USING ERRCODE='40001'; END IF;
 IF p_operation='issue' THEN
  IF p_payload-ARRAY['applicationReference','ciphertext','expiresAt']<>'{}'::jsonb
  OR p_payload->>'applicationReference' IS DISTINCT FROM s->>'applicationReference'
  OR jsonb_typeof(p_payload->'ciphertext') IS DISTINCT FROM 'string'
  OR octet_length(p_payload->>'ciphertext') NOT BETWEEN 1 AND 24000 THEN
   RAISE EXCEPTION 'Invalid handoff' USING ERRCODE='22023'; END IF;
  deadline:=(p_payload->>'expiresAt')::timestamptz;
  IF deadline IS NULL OR deadline<=clock_timestamp() OR deadline>clock_timestamp()+interval '5 minutes' THEN
   RAISE EXCEPTION 'Invalid handoff expiry' USING ERRCODE='22023'; END IF;
  IF (SELECT count(*) FROM oxygen_private.phone_handoffs WHERE workflow_id=w.id AND created_at>clock_timestamp()-interval '10 minutes')>=10 THEN
   RAISE EXCEPTION 'Phone handoff rate limited' USING ERRCODE='42501'; END IF;
  UPDATE oxygen_private.phone_handoffs SET revoked_at=clock_timestamp()
   WHERE workflow_id=w.id AND consumed_at IS NULL AND revoked_at IS NULL;
  INSERT INTO oxygen_private.phone_handoffs(token_hash,workflow_id,application_reference,environment,ciphertext,expires_at)
   VALUES(p_hash,w.id,(s->>'applicationReference')::uuid,w.environment,p_payload->>'ciphertext',deadline);
  RETURN jsonb_build_object('stored',true);
 END IF;
 IF p_operation='peek' AND p_payload<>'{}'::jsonb THEN RAISE EXCEPTION 'Invalid handoff' USING ERRCODE='22023'; END IF;
 SELECT token_hash,application_reference,environment,ciphertext,expires_at,consumed_at,revoked_at
 INTO h.token_hash,h.application_reference,h.environment,h.ciphertext,h.expires_at,h.consumed_at,h.revoked_at
 FROM oxygen_private.phone_handoffs WHERE token_hash=p_hash FOR UPDATE;
 IF NOT FOUND OR h.environment IS DISTINCT FROM w.environment OR h.application_reference::text IS DISTINCT FROM s->>'applicationReference'
 OR h.expires_at<=clock_timestamp() OR h.consumed_at IS NOT NULL OR h.revoked_at IS NOT NULL THEN
  RAISE EXCEPTION 'Phone handoff unavailable' USING ERRCODE='40001'; END IF;
 IF p_operation='peek' THEN
  RETURN jsonb_build_object('workflowId',w.id,'applicationReference',h.application_reference,'environment',h.environment,'ciphertext',h.ciphertext,'expiresAt',h.expires_at);
 END IF;
 -- Bind the atomic consume to the exact encrypted row validated by the worker.
 IF p_payload-ARRAY['workflowId','applicationReference','environment','ciphertext','expiresAt']<>'{}'::jsonb
 OR p_payload->>'workflowId' IS DISTINCT FROM w.id::text
 OR p_payload->>'applicationReference' IS DISTINCT FROM h.application_reference::text
 OR p_payload->>'environment' IS DISTINCT FROM h.environment
 OR p_payload->>'ciphertext' IS DISTINCT FROM h.ciphertext
 OR jsonb_typeof(p_payload->'expiresAt') IS DISTINCT FROM 'string'
 OR (p_payload->>'expiresAt')::timestamptz IS DISTINCT FROM h.expires_at THEN
  RAISE EXCEPTION 'Phone handoff unavailable' USING ERRCODE='40001'; END IF;
 UPDATE oxygen_private.phone_handoffs SET consumed_at=clock_timestamp() WHERE token_hash=p_hash;
 RETURN jsonb_build_object('consumed',true);
END $$;

-- Pay-for-Me borrower-aware update from 20261101161538_oxygen_activation_canonical_reconciliation.sql
CREATE OR REPLACE FUNCTION oxygen_private.reconcile_activation(p_workflow_id uuid,p_reference uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w public.oxygen_workflows%ROWTYPE; b oxygen_private.runtime_bindings%ROWTYPE;
 s jsonb; a oxygen_private.activation_trials%ROWTYPE; o record;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Reconciliation unavailable' USING ERRCODE='42501'; END IF;
 SELECT id,merchant_id,customer_id,order_id,environment,stage,version INTO w.id,w.merchant_id,w.customer_id,w.order_id,w.environment,w.stage,w.version
 FROM public.oxygen_workflows WHERE id=p_workflow_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Reconciliation unavailable' USING ERRCODE='42501'; END IF;
 SELECT worker_user_id,environment,enabled INTO b.worker_user_id,b.environment,b.enabled
 FROM oxygen_private.runtime_bindings WHERE merchant_id=w.merchant_id FOR SHARE;
 IF NOT FOUND OR b.worker_user_id IS DISTINCT FROM auth.uid() OR NOT coalesce(b.enabled,false)
 OR b.environment IS DISTINCT FROM w.environment OR w.environment<>'staging' THEN
  RAISE EXCEPTION 'Reconciliation unavailable' USING ERRCODE='42501';
 END IF;
 SELECT o1.id,o1.total,o1.currency,o1.payment_method,o1.cancelled_at,o1.payment_status INTO o
 FROM public.orders o1 JOIN public.customers c ON c.id=oxygen_private.order_borrower_customer_id(o1.id, o1.customer_id) AND c.merchant_id=o1.merchant_id
 WHERE o1.id=w.order_id AND o1.merchant_id=w.merchant_id AND oxygen_private.order_borrower_customer_id(o1.id, o1.customer_id)=w.customer_id FOR SHARE OF o1,c;
 IF NOT FOUND OR o.cancelled_at IS NOT NULL OR o.payment_method IS DISTINCT FROM 'oxygen' OR o.currency IS DISTINCT FROM 'NGN'
 OR o.payment_status IN ('cancelled','canceled','refunded','partially_refunded','chargeback') THEN
  RAISE EXCEPTION 'Order no longer eligible' USING ERRCODE='40001';
 END IF;
 SELECT state INTO s FROM oxygen_private.provider_states WHERE workflow_id=w.id FOR UPDATE;
 IF s->>'bookingReference' IS DISTINCT FROM p_reference::text
 OR s->'booking'->>'loan_reference' IS DISTINCT FROM p_reference::text
 OR coalesce(s->'booking'->>'status','') NOT IN ('APPROVED','ACTIVATED')
 OR (s->'booking'->>'product_amount')::numeric IS DISTINCT FROM o.total THEN
  RAISE EXCEPTION 'Activation binding changed' USING ERRCODE='40001';
 END IF;
 SELECT booking_reference,status,result INTO a.booking_reference,a.status,a.result
 FROM oxygen_private.activation_trials WHERE workflow_id=w.id FOR SHARE;
 IF NOT FOUND OR a.booking_reference IS DISTINCT FROM p_reference OR a.status<>'activated'
 OR a.result->>'loan_reference' IS DISTINCT FROM p_reference::text OR a.result->>'status' IS DISTINCT FROM 'ACTIVATED' THEN
  RAISE EXCEPTION 'Activation evidence unavailable' USING ERRCODE='40001';
 END IF;
 IF w.stage='activated' AND s->'booking'->>'status'='ACTIVATED'
 AND s->>'paymentComplete'='true' AND s->>'setupComplete'='true' THEN
  RETURN jsonb_build_object('orderConfirmed',true);
 END IF;
 UPDATE oxygen_private.provider_states SET state=jsonb_set(s||jsonb_build_object('paymentComplete',true,'setupComplete',true),'{booking,status}','"ACTIVATED"'::jsonb)
 WHERE workflow_id=w.id;
 UPDATE public.oxygen_workflows SET stage='activated',version=version+1,updated_at=clock_timestamp() WHERE id=w.id;
 RETURN jsonb_build_object('orderConfirmed',true);
END $$;

-- Pay-for-Me borrower-aware update from 20261020150556_oxygen_provider_workflow_runtime.sql
CREATE OR REPLACE FUNCTION oxygen_private.runtime(p_operation text,p_id uuid,p_payload jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE w public.oxygen_workflows%ROWTYPE; b oxygen_private.runtime_bindings%ROWTYPE;
 c oxygen_private.commands%ROWTYPE; v_state jsonb; v_result jsonb; v_order record;
 v_worker boolean; v_action text; v_key uuid; v_version integer;
BEGIN
 IF auth.uid() IS NULL OR pg_catalog.octet_length(p_payload::text)>262144 THEN
  RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501';
 END IF;
 IF p_operation NOT IN ('status','worker_status','enqueue','reconcile','claim','finish') THEN RAISE EXCEPTION 'Unsupported action' USING ERRCODE='22023'; END IF;
 v_worker := p_operation IN ('worker_status','reconcile','claim','finish');
 IF p_operation IN ('claim','finish') THEN
  SELECT workflow_id INTO p_id FROM oxygen_private.commands WHERE id=p_id;
 END IF;
 SELECT id,order_id,merchant_id,customer_id,created_channel,environment,stage,version,created_at,updated_at
 INTO w FROM public.oxygen_workflows WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Workflow not found' USING ERRCODE='42501'; END IF;
 SELECT merchant_id,worker_user_id,partner_reference,merchant_reference,environment,enabled INTO b
 FROM oxygen_private.runtime_bindings WHERE merchant_id=w.merchant_id FOR SHARE;
 SELECT o.total,o.customer_phone,o.order_number,o.currency,o.payment_status,o.cancelled_at,o.shipping_address,
  coalesce(o.shipping_address->>'address',o.shipping_address->>'address_line1','') AS address
 INTO v_order FROM public.orders o JOIN public.customers u ON u.id=oxygen_private.order_borrower_customer_id(o.id, o.customer_id) AND u.merchant_id=o.merchant_id
 WHERE o.id=w.order_id AND o.merchant_id=w.merchant_id AND oxygen_private.order_borrower_customer_id(o.id, o.customer_id)=w.customer_id
  AND (v_worker OR u.user_id=auth.uid()) FOR SHARE OF o,u;
 IF NOT FOUND OR (v_worker AND (b.worker_user_id IS DISTINCT FROM auth.uid() OR NOT coalesce(b.enabled,false))) THEN
  RAISE EXCEPTION 'Workflow not found' USING ERRCODE='42501';
 END IF;
 SELECT state INTO v_state FROM oxygen_private.provider_states WHERE workflow_id=w.id;
 v_state:=coalesce(v_state,'{}');
 IF p_operation IN ('status','worker_status') THEN
  RETURN jsonb_build_object('workflowId',w.id,'stage',w.stage,'version',w.version,'environment',w.environment,
   'executionEnabled',coalesce(b.enabled,false) AND v_order.payment_status='unpaid' AND v_order.cancelled_at IS NULL AND v_order.currency='NGN','state',(v_state-ARRAY['newUserToken','activityToken','phone']) - CASE WHEN v_order.payment_status<>'unpaid' OR v_order.cancelled_at IS NOT NULL THEN ARRAY['paymentUrl','setupUrl'] ELSE ARRAY[]::text[] END,
   'approvalOtpReady',v_state ? 'activityToken','checkoutPhone',coalesce(v_order.customer_phone,''),
   'checkoutAddress',jsonb_build_object('state',coalesce(v_order.shipping_address->>'state',''),'lga',coalesce(v_order.shipping_address->>'lga',''),'city',coalesce(v_order.shipping_address->>'city',''),'street',coalesce(v_order.shipping_address->>'street',v_order.shipping_address->>'address',''),'landmark',coalesce(v_order.shipping_address->>'landmark',''),'house_number',coalesce(v_order.shipping_address->>'house_number','')),
   'pending',(SELECT jsonb_build_object('action',command->>'action','status',status,'idempotencyKey',idempotency_key) FROM oxygen_private.commands WHERE workflow_id=w.id AND status IN ('queued','executing','indeterminate') LIMIT 1),'activationEnabled',false,'settlementEnabled',false);
 END IF;
 IF NOT coalesce(b.enabled,false) OR b.environment<>'staging' OR w.environment<>'staging' THEN
  RAISE EXCEPTION 'Provider connection unavailable' USING ERRCODE='55000';
 END IF;
 IF p_operation IN ('enqueue','reconcile') THEN
  v_action:=p_payload->'command'->>'action'; v_key:=(p_payload->>'idempotencyKey')::uuid;
  v_version:=(p_payload->>'version')::integer;
  IF p_operation='reconcile' AND v_action NOT IN ('refresh_kyc','refresh_payment_setup') THEN RAISE EXCEPTION 'Unsupported reconciliation' USING ERRCODE='22023'; END IF;
  IF v_action IS NULL OR v_action NOT IN ('start_application','validate_customer','resend_customer_otp','refresh_eligibility','refresh_kyc','validate_nin','selfie_link','book','submit_address','refresh_details','trigger_approval_otp','approve_booking','cancel_booking','refresh_payment_setup')
   OR ((p_payload->'command') - ARRAY['action','equityPercentage','tenure'])<>'{}'::jsonb THEN
   RAISE EXCEPTION 'Invalid command' USING ERRCODE='22023';
  END IF;
  SELECT id,workflow_id,idempotency_key,expected_version,channel,command,status,created_at,started_at,completed_at INTO c
   FROM oxygen_private.commands WHERE workflow_id=w.id AND idempotency_key=v_key;
  IF FOUND THEN
   IF c.command IS DISTINCT FROM p_payload->'command' OR (p_operation='enqueue' AND c.expected_version IS DISTINCT FROM v_version) THEN
    RAISE EXCEPTION 'Idempotency conflict' USING ERRCODE='22023';
   END IF;
   RETURN jsonb_build_object('commandId',c.id,'status',c.status);
  END IF;
  IF w.version<>v_version OR w.stage IN ('activated','reconciliation_required') THEN RAISE EXCEPTION 'Stale workflow' USING ERRCODE='40001'; END IF;
  IF v_order.cancelled_at IS NOT NULL OR v_order.currency<>'NGN' OR v_order.total<=0 THEN RAISE EXCEPTION 'Order unavailable' USING ERRCODE='22023'; END IF;
  -- A pending ordinary gateway payment must not also start a BNPL booking.
  IF v_action IN ('start_application','book') AND v_order.payment_status<>'unpaid' THEN RAISE EXCEPTION 'Order unavailable' USING ERRCODE='22023'; END IF;
  INSERT INTO oxygen_private.commands(workflow_id,idempotency_key,expected_version,channel,command)
   VALUES(w.id,v_key,v_version,w.created_channel,p_payload->'command') RETURNING id INTO c.id;
  RETURN jsonb_build_object('commandId',c.id,'status','queued');
 END IF;
 SELECT id,workflow_id,idempotency_key,expected_version,channel,command,status,created_at,started_at,completed_at INTO c
 FROM oxygen_private.commands WHERE id=(p_payload->>'commandId')::uuid AND workflow_id=w.id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Command not found' USING ERRCODE='42501'; END IF;
 IF p_operation='claim' THEN
  IF c.command->>'action' IN ('start_application','book','trigger_approval_otp','approve_booking') AND (v_order.payment_status<>'unpaid' OR v_order.cancelled_at IS NOT NULL OR v_order.currency<>'NGN' OR v_order.total<=0) THEN RAISE EXCEPTION 'Order unavailable' USING ERRCODE='22023'; END IF;
  v_result:=oxygen_private.claim_command(c.id);
  IF v_result IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('command',c.command,'context',jsonb_build_object(
   'workflowId',w.id,'stage',w.stage,'version',w.version,'environment',w.environment,
   'partnerReference',b.partner_reference,'merchantReference',b.merchant_reference,
   'orderId',w.order_id,'productAmount',v_order.total,'orderPhone',coalesce(v_order.customer_phone,''),
   'productName','Order '||v_order.order_number,'address',v_order.address,'state',v_state));
 END IF;
 IF p_payload->>'outcome'='succeeded' THEN
  IF p_payload->'state'->'booking'->>'product_amount' IS NOT NULL AND (p_payload->'state'->'booking'->>'product_amount')::numeric <> v_order.total THEN RAISE EXCEPTION 'Order amount changed' USING ERRCODE='22023'; END IF;
  IF jsonb_typeof(p_payload->'state') IS DISTINCT FROM 'object' OR
   ((p_payload->'state') - ARRAY['applicationReference','bookingReference','phone','customerPath','newUserToken','activityToken','validated','eligible','eligibleAmount','minimumAmount','maxTenure','kyc','booking','paymentComplete','setupComplete','paymentUrl','setupUrl','selfieUrl','schedule','quotedCharges'])<>'{}'::jsonb THEN
   RAISE EXCEPTION 'Invalid provider state' USING ERRCODE='22023';
  END IF;
  INSERT INTO oxygen_private.provider_states(workflow_id,state) VALUES(w.id,p_payload->'state')
   ON CONFLICT(workflow_id) DO UPDATE SET state=excluded.state;
  INSERT INTO oxygen_private.provider_reference_history(command_id,workflow_id,application_reference,booking_reference)
   VALUES(c.id,w.id,(p_payload->'state'->>'applicationReference')::uuid,(p_payload->'state'->>'bookingReference')::uuid);
 END IF;
 PERFORM oxygen_private.record_command(c.id,p_payload->>'outcome',p_payload->>'stage');
 RETURN jsonb_build_object('recorded',true);
END $$;

-- Pay-for-Me borrower-aware update from 20261125160000_oxygen_allow_store_credit_net_payable.sql
CREATE OR REPLACE FUNCTION oxygen_private.start_workflow(p_order_id uuid, p_channel text DEFAULT 'web')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_order record; v_row public.oxygen_workflows%ROWTYPE; v_environment text;
BEGIN
  SELECT o.id, o.merchant_id, oxygen_private.order_borrower_customer_id(o.id, o.customer_id) AS customer_id, o.total, o.amount_paid, o.wallet_amount_used,
         o.currency, o.payment_status, o.cancelled_at, o.payment_method
    INTO v_order FROM public.orders o JOIN public.customers c
      ON c.id = oxygen_private.order_borrower_customer_id(o.id, o.customer_id) AND c.merchant_id = o.merchant_id
    WHERE o.id = p_order_id AND c.user_id = auth.uid() FOR SHARE OF o, c;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found' USING ERRCODE = '42501'; END IF;
  IF p_channel NOT IN ('web','mobile','chat') OR p_channel IS NULL THEN
    RAISE EXCEPTION 'Invalid channel' USING ERRCODE = '22023';
  END IF;
  IF v_order.payment_method IS DISTINCT FROM 'oxygen' THEN RAISE EXCEPTION 'Order unavailable' USING ERRCODE='22023'; END IF;
  SELECT id, order_id, merchant_id, customer_id, created_channel, environment, stage, version, created_at, updated_at
    INTO v_row FROM public.oxygen_workflows WHERE order_id = p_order_id
    AND customer_id = v_order.customer_id AND merchant_id = v_order.merchant_id;
  IF FOUND THEN
    RETURN jsonb_build_object('id',v_row.id,'order_id',v_row.order_id,'stage',v_row.stage,
      'version',v_row.version,'environment',v_row.environment,
      'created_at',v_row.created_at,'updated_at',v_row.updated_at);
  END IF;
  IF oxygen_private.order_net_payable_for_order(v_order.id, v_order.total, v_order.amount_paid, v_order.wallet_amount_used, v_order.payment_status) <= 0
    OR v_order.currency IS DISTINCT FROM 'NGN'
    OR COALESCE(NULLIF(pg_catalog.lower(pg_catalog.btrim(v_order.payment_status)), ''), 'unpaid') NOT IN ('unpaid', 'pending')
    OR v_order.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION 'Order unavailable' USING ERRCODE = '22023';
  END IF;
  SELECT b.environment INTO v_environment FROM oxygen_private.runtime_bindings b
    WHERE b.merchant_id=v_order.merchant_id AND b.enabled FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Provider connection unavailable' USING ERRCODE='55000'; END IF;
  IF v_environment = 'production' AND NOT EXISTS (
    SELECT 1 FROM oxygen_private.production_admission_policy p
    WHERE p.merchant_id = v_order.merchant_id AND (
      p.mode = 'open' OR (p.mode = 'pilot' AND EXISTS (
        SELECT 1 FROM oxygen_private.production_pilot_customers a
        WHERE a.merchant_id = v_order.merchant_id AND a.user_id = auth.uid()
      ))
    )
  ) THEN RAISE EXCEPTION 'Provider connection unavailable' USING ERRCODE='42501'; END IF;
  INSERT INTO public.oxygen_workflows(order_id,merchant_id,customer_id,created_channel,environment)
    VALUES (v_order.id,v_order.merchant_id,v_order.customer_id,p_channel,v_environment)
    ON CONFLICT (order_id) DO NOTHING;
  SELECT id, order_id, merchant_id, customer_id, created_channel, environment, stage, version, created_at, updated_at
    INTO STRICT v_row FROM public.oxygen_workflows WHERE order_id = p_order_id AND customer_id = v_order.customer_id AND merchant_id = v_order.merchant_id;
  RETURN jsonb_build_object('id',v_row.id,'order_id',v_row.order_id,'stage',v_row.stage,
    'version',v_row.version,'environment',v_row.environment,
    'created_at',v_row.created_at,'updated_at',v_row.updated_at);
END $$;

-- Pay-for-Me borrower-aware update from 20261111183000_oxygen_abandon_legacy_queued_booking.sql
CREATE OR REPLACE FUNCTION public.oxygen_abandon_legacy_queued_approval(p_workflow_id uuid,p_version integer,p_key uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w public.oxygen_workflows%ROWTYPE; c oxygen_private.commands%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR p_workflow_id IS NULL OR p_version IS NULL OR p_key IS NULL THEN RETURN false; END IF;
 SELECT w0.* INTO w FROM public.oxygen_workflows w0
 JOIN public.orders o ON o.id=w0.order_id AND o.merchant_id=w0.merchant_id AND oxygen_private.order_borrower_customer_id(o.id, o.customer_id)=w0.customer_id
 JOIN public.customers u ON u.id=w0.customer_id AND u.merchant_id=w0.merchant_id
 WHERE w0.id=p_workflow_id AND u.user_id=auth.uid()
   AND o.payment_method='oxygen' AND o.payment_status='unpaid' AND o.cancelled_at IS NULL
   AND o.currency='NGN' AND o.total>0
 FOR UPDATE OF w0;
 IF NOT FOUND OR w.version IS DISTINCT FROM p_version THEN RETURN false; END IF;
 SELECT * INTO c FROM oxygen_private.commands WHERE workflow_id=w.id AND idempotency_key=p_key FOR UPDATE;
 IF NOT FOUND OR c.expected_version IS DISTINCT FROM p_version OR c.status IS DISTINCT FROM 'queued'
   OR coalesce(c.command->>'action','') NOT IN ('trigger_approval_otp','approve_booking','book') THEN RETURN false; END IF;
 IF NOT EXISTS (SELECT 1 FROM oxygen_private.provider_states s WHERE s.workflow_id=w.id
   AND s.state->>'applicationReference' IS NOT NULL AND NOT (s.state ? 'offers')
   AND NOT coalesce((s.state->>'paymentComplete')::boolean,false)
   AND NOT coalesce((s.state->>'setupComplete')::boolean,false)
   AND ((c.command->>'action' IN ('trigger_approval_otp','approve_booking')
      AND w.stage IN ('booked','approval_required') AND s.state->'booking'->>'status'='BOOKED' AND s.state->>'bookingReference' IS NOT NULL)
    OR (c.command->>'action'='book' AND ((w.stage='plan_required' AND s.state->>'bookingReference' IS NULL)
      OR (w.stage IN ('booked','approval_required') AND s.state->'booking'->>'status'='BOOKED'
       AND s.state->>'bookingReference' IS NOT NULL AND NOT (s.state ? 'activityToken')))))) THEN RETURN false; END IF;
 UPDATE oxygen_private.commands SET status='failed',completed_at=clock_timestamp() WHERE id=c.id AND status='queued';
 RETURN FOUND;
END $$;

-- Pay-for-Me borrower-aware update from 20261103230000_oxygen_abandon_queued_address.sql
CREATE OR REPLACE FUNCTION public.oxygen_abandon_queued_address(p_workflow_id uuid,p_version integer,p_key uuid,p_reference uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w public.oxygen_workflows%ROWTYPE; c oxygen_private.commands%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR p_workflow_id IS NULL OR p_version IS NULL OR p_key IS NULL OR p_reference IS NULL THEN RETURN false; END IF;
 SELECT w0.* INTO w FROM public.oxygen_workflows w0 WHERE w0.id=p_workflow_id FOR UPDATE;
 IF NOT FOUND OR w.version IS DISTINCT FROM p_version OR w.stage IS DISTINCT FROM 'booked' THEN RETURN false; END IF;
 -- Match runtime lock order: workflow first, then lock and recheck the order
 -- and customer before touching the command.
 PERFORM o.id FROM public.orders o
 JOIN public.customers u ON u.id=oxygen_private.order_borrower_customer_id(o.id, o.customer_id) AND u.merchant_id=o.merchant_id
 WHERE o.id=w.order_id AND o.merchant_id=w.merchant_id AND oxygen_private.order_borrower_customer_id(o.id, o.customer_id)=w.customer_id
 AND u.user_id=auth.uid() AND o.payment_method='oxygen' AND o.payment_status='unpaid'
 AND o.cancelled_at IS NULL AND o.currency='NGN' AND o.total>0 FOR SHARE OF o,u;
 IF NOT FOUND THEN RETURN false; END IF;
 IF NOT EXISTS (SELECT 1 FROM oxygen_private.provider_states s WHERE s.workflow_id=w.id
 AND s.state->>'bookingReference'=p_reference::text AND s.state->'booking'->>'status'='BOOKED'
 AND s.state->'kyc'->>'address_status'='NOT_DONE') THEN RETURN false; END IF;
 SELECT * INTO c FROM oxygen_private.commands WHERE workflow_id=w.id AND idempotency_key=p_key FOR UPDATE;
 IF NOT FOUND OR c.expected_version IS DISTINCT FROM p_version OR c.status IS DISTINCT FROM 'queued' OR c.command->>'action' IS DISTINCT FROM 'submit_address' THEN RETURN false; END IF;
 UPDATE oxygen_private.commands SET status='failed',completed_at=clock_timestamp() WHERE id=c.id;
 RETURN true;
END $$;

-- Pay-for-Me borrower-aware update from 20261103223000_oxygen_abandon_queued_phone_verification.sql
CREATE OR REPLACE FUNCTION public.oxygen_abandon_queued_phone_verification(p_workflow_id uuid,p_version integer,p_key uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w public.oxygen_workflows%ROWTYPE; c oxygen_private.commands%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR p_workflow_id IS NULL OR p_version IS NULL OR p_key IS NULL THEN RETURN false; END IF;
 SELECT w0.* INTO w FROM public.oxygen_workflows w0
 JOIN public.orders o ON o.id=w0.order_id AND o.merchant_id=w0.merchant_id AND oxygen_private.order_borrower_customer_id(o.id, o.customer_id)=w0.customer_id
 JOIN public.customers u ON u.id=w0.customer_id AND u.merchant_id=w0.merchant_id
 WHERE w0.id=p_workflow_id AND u.user_id=auth.uid()
   AND o.payment_method='oxygen' AND o.payment_status='unpaid' AND o.cancelled_at IS NULL
   AND o.currency='NGN' AND o.total>0
 FOR UPDATE OF w0;
 IF NOT FOUND OR w.version IS DISTINCT FROM p_version OR w.stage IS DISTINCT FROM 'eligibility_required' THEN RETURN false; END IF;
 IF NOT EXISTS (SELECT 1 FROM oxygen_private.provider_states s WHERE s.workflow_id=w.id
   AND s.state->>'applicationReference' IS NOT NULL AND coalesce(s.state->>'validated','false')='false') THEN RETURN false; END IF;
 SELECT * INTO c FROM oxygen_private.commands WHERE workflow_id=w.id AND idempotency_key=p_key FOR UPDATE;
 IF NOT FOUND OR c.expected_version IS DISTINCT FROM p_version OR c.status IS DISTINCT FROM 'queued' OR c.command->>'action' IS DISTINCT FROM 'validate_customer' THEN RETURN false; END IF;
 UPDATE oxygen_private.commands SET status='failed',completed_at=clock_timestamp() WHERE id=c.id;
 RETURN true;
END $$;

-- Pay-for-Me borrower-aware update from 20261111190000_oxygen_preserve_retry_after_eligibility.sql
CREATE OR REPLACE FUNCTION public.oxygen_accept_saved_plan(p_workflow_id uuid,p_booking_reference uuid,p_version integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w public.oxygen_workflows%ROWTYPE; v_order record; current_state jsonb; plan_state jsonb;
BEGIN
 IF auth.uid() IS NULL OR p_booking_reference IS NULL OR p_version IS NULL THEN
  RAISE EXCEPTION 'Plan unavailable' USING ERRCODE='42501';
 END IF;
 SELECT id,order_id,merchant_id,customer_id,environment,stage,version INTO w.id,w.order_id,w.merchant_id,w.customer_id,w.environment,w.stage,w.version
 FROM public.oxygen_workflows WHERE id=p_workflow_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Plan unavailable' USING ERRCODE='42501'; END IF;
 SELECT o.total,o.currency,o.payment_status,o.payment_method,o.cancelled_at,c.user_id INTO v_order
 FROM public.orders o JOIN public.customers c ON c.id=oxygen_private.order_borrower_customer_id(o.id, o.customer_id) AND c.merchant_id=o.merchant_id
 WHERE o.id=w.order_id AND o.merchant_id=w.merchant_id AND oxygen_private.order_borrower_customer_id(o.id, o.customer_id)=w.customer_id FOR SHARE OF o,c;
 IF NOT FOUND OR v_order.user_id IS DISTINCT FROM auth.uid() OR NOT EXISTS (
  SELECT 1 FROM oxygen_private.runtime_bindings b WHERE b.merchant_id=w.merchant_id AND b.environment=w.environment AND b.enabled
 ) THEN RAISE EXCEPTION 'Plan unavailable' USING ERRCODE='42501'; END IF;
 SELECT state INTO current_state FROM oxygen_private.provider_states WHERE workflow_id=w.id FOR UPDATE;
 IF NOT FOUND OR w.version<>p_version OR w.stage NOT IN ('booked','approval_required')
 OR v_order.payment_status IS DISTINCT FROM 'unpaid' OR v_order.payment_method IS DISTINCT FROM 'oxygen' OR v_order.cancelled_at IS NOT NULL OR v_order.currency IS DISTINCT FROM 'NGN'
 OR current_state->'booking'->>'status' IS DISTINCT FROM 'BOOKED'
 OR current_state ?| ARRAY['activityToken','paymentUrl','setupUrl']
 OR coalesce((current_state->>'paymentComplete')::boolean,false) OR coalesce((current_state->>'setupComplete')::boolean,false)
 OR EXISTS (SELECT 1 FROM oxygen_private.commands c WHERE c.workflow_id=w.id AND
  (c.status IN ('queued','executing','indeterminate')
   OR (c.status='succeeded' AND c.command->>'action'='approve_booking')
   OR (c.status='succeeded' AND c.command->>'action'='trigger_approval_otp' AND NOT EXISTS (
    SELECT 1 FROM oxygen_private.commands cancelled
    WHERE cancelled.workflow_id=w.id AND cancelled.status='succeeded'
     AND cancelled.command->>'action'='cancel_booking'
     AND cancelled.cancelled_booking_reference IS NOT NULL
     AND cancelled.expected_version>c.expected_version
   ) AND NOT (
    w.environment='staging' AND current_state->>'bookingReference'=p_booking_reference::text
    AND EXISTS (SELECT 1 FROM oxygen_private.approval_retry_authorizations a
     JOIN oxygen_private.commands prior ON prior.id=a.command_id AND prior.workflow_id=a.workflow_id
     WHERE a.workflow_id=w.id AND a.booking_reference=p_booking_reference
      AND (a.previous_version+1=w.version OR (
       a.previous_version+2=w.version AND EXISTS (
        SELECT 1 FROM oxygen_private.history h JOIN oxygen_private.commands read_command
         ON read_command.id=h.command_id AND read_command.workflow_id=h.workflow_id
        WHERE h.workflow_id=w.id AND h.version=w.version
         AND read_command.expected_version=a.previous_version+1
         AND read_command.status='succeeded' AND read_command.command->>'action'='refresh_eligibility'
       ))) AND prior.status='superseded'
      AND prior.command->>'action'='approve_booking')
   ))))
 OR EXISTS (SELECT 1 FROM oxygen_private.payment_recovery WHERE workflow_id=w.id)
 OR EXISTS (SELECT 1 FROM oxygen_private.general_activations WHERE workflow_id=w.id)
 OR EXISTS (SELECT 1 FROM oxygen_private.activation_trials WHERE workflow_id=w.id)
 THEN RAISE EXCEPTION 'Plan unavailable' USING ERRCODE='40001'; END IF;
 SELECT state INTO plan_state FROM oxygen_private.saved_plans
 WHERE workflow_id=w.id AND booking_reference=p_booking_reference AND product_amount=v_order.total;
 IF NOT FOUND OR plan_state->>'bookingReference' IS DISTINCT FROM p_booking_reference::text
 OR plan_state->'booking'->>'loan_reference' IS DISTINCT FROM p_booking_reference::text
 OR plan_state->'booking'->>'status' IS DISTINCT FROM 'BOOKED' THEN
  RAISE EXCEPTION 'Plan unavailable' USING ERRCODE='22023';
 END IF;
 -- A saved plan is selectable only if current provider offers still cover it.
 IF jsonb_typeof(current_state->'offers') IS DISTINCT FROM 'array'
 OR jsonb_typeof(current_state->'eligibleAmount') IS DISTINCT FROM 'number'
 OR jsonb_typeof(current_state->'minimumAmount') IS DISTINCT FROM 'number'
 OR jsonb_typeof(current_state->'maxTenure') IS DISTINCT FROM 'number'
 OR jsonb_typeof(plan_state->'booking'->'loan_amount') IS DISTINCT FROM 'number'
 OR jsonb_typeof(plan_state->'booking'->'loan_tenure') IS DISTINCT FROM 'number'
 THEN RAISE EXCEPTION 'Plan unavailable' USING ERRCODE='22023'; END IF;
 IF NOT coalesce(
  (plan_state->'booking'->>'loan_tenure')::numeric <= (current_state->>'maxTenure')::numeric
  AND (plan_state->'booking'->>'loan_amount')::numeric >= (current_state->>'minimumAmount')::numeric
  AND (plan_state->'booking'->>'loan_amount')::numeric <= (current_state->>'eligibleAmount')::numeric
  AND EXISTS (SELECT 1 FROM jsonb_array_elements(current_state->'offers') o
   WHERE (o->>'tenure')::numeric=(plan_state->'booking'->>'loan_tenure')::numeric
    AND (plan_state->'booking'->>'loan_amount')::numeric <= (o->>'loanAmount')::numeric), false)
 THEN RAISE EXCEPTION 'Plan unavailable' USING ERRCODE='22023'; END IF;
 IF current_state->>'bookingReference' IS DISTINCT FROM p_booking_reference::text THEN
  UPDATE oxygen_private.provider_states SET state=(current_state-ARRAY['bookingReference','booking','schedule','quotedCharges'])
   ||jsonb_build_object('bookingReference',plan_state->'bookingReference','booking',plan_state->'booking','schedule',plan_state->'schedule')
   ||CASE WHEN plan_state ? 'quotedCharges' THEN jsonb_build_object('quotedCharges',plan_state->'quotedCharges') ELSE '{}'::jsonb END
  WHERE workflow_id=w.id;
  UPDATE public.oxygen_workflows SET version=version+1,updated_at=now() WHERE id=w.id RETURNING version INTO w.version;
  INSERT INTO oxygen_private.history(workflow_id,stage,version) VALUES(w.id,w.stage,w.version);
 END IF;
 INSERT INTO oxygen_private.plan_selections(workflow_id,booking_reference) VALUES(w.id,p_booking_reference)
 ON CONFLICT(workflow_id) DO UPDATE SET booking_reference=excluded.booking_reference;
 RETURN jsonb_build_object('bookingReference',p_booking_reference,'version',w.version);
END $$;

-- Pay-for-Me borrower-aware update from 20261118203000_oxygen_eligibility_background.sql
CREATE OR REPLACE FUNCTION public.oxygen_eligibility_background(p_operation text,p_partner text,p_environment text,p_payload jsonb DEFAULT '{}')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE candidate record; queued jsonb; targets jsonb; choice text; new_key uuid;
BEGIN
  IF auth.uid() IS NULL OR p_environment NOT IN ('staging','production')
     OR NOT EXISTS (SELECT 1 FROM oxygen_private.runtime_bindings b
       WHERE b.worker_user_id=auth.uid() AND b.partner_reference=p_partner
         AND b.environment=p_environment AND b.enabled) THEN
    RAISE EXCEPTION 'Worker unavailable' USING ERRCODE='42501';
  END IF;
  IF p_operation='claim_check' THEN
    SELECT w.id,w.version,c.id AS current_command_id,c.status AS current_command_status INTO candidate
    FROM oxygen_private.eligibility_jobs j
    JOIN public.oxygen_workflows w ON w.id=j.workflow_id
    JOIN oxygen_private.provider_states s ON s.workflow_id=w.id
    JOIN oxygen_private.runtime_bindings b ON b.merchant_id=w.merchant_id
    JOIN public.orders o ON o.id=w.order_id AND o.merchant_id=w.merchant_id AND oxygen_private.order_borrower_customer_id(o.id, o.customer_id)=w.customer_id
    LEFT JOIN oxygen_private.commands c ON c.id=j.command_id AND c.workflow_id=w.id
      AND c.command->>'action'='refresh_eligibility' AND c.expected_version=w.version
      AND (c.status='queued' OR (c.status='executing' AND c.started_at<now()-interval '10 minutes'))
    WHERE b.worker_user_id=auth.uid() AND b.partner_reference=p_partner AND b.enabled
      AND b.environment=p_environment AND w.environment=p_environment
      AND w.stage IN ('eligibility_required','kyc_required')
      AND o.cancelled_at IS NULL AND o.payment_status='unpaid' AND o.payment_method='oxygen'
      AND j.notification_status='waiting' AND j.next_check_at<=now()
      AND j.expires_at>now() AND j.attempts<64
      AND s.state->>'applicationReference'=j.application_reference::text
      AND s.state->>'eligibilityStatus'='pending' AND NOT (s.state ? 'bookingReference' OR s.state ? 'eligible')
      AND s.state->'validated'='true'::jsonb
      AND s.state#>>'{kyc,phone_status}'='DONE' AND s.state#>>'{kyc,bvn_status}'='DONE'
      AND s.state#>>'{kyc,selfie_status}'='DONE'
      AND NOT EXISTS (SELECT 1 FROM oxygen_private.commands active WHERE active.workflow_id=w.id
        AND active.status IN ('queued','executing','indeterminate')
        AND active.id IS DISTINCT FROM c.id)
    ORDER BY j.next_check_at,w.id LIMIT 1 FOR UPDATE OF w SKIP LOCKED;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF candidate.current_command_status='executing' THEN
      -- This is a worker-owned status read. A dead worker has no provider
      -- mutation to reconcile. Finishing the old command later rolls back.
      PERFORM oxygen_private.record_command(candidate.current_command_id,'failed','eligibility_required');
      candidate.version := candidate.version+1;
    END IF;
    IF candidate.current_command_status IS DISTINCT FROM 'queued' THEN
      new_key := gen_random_uuid();
      UPDATE oxygen_private.eligibility_jobs SET claim_key=new_key WHERE workflow_id=candidate.id;
      queued := oxygen_private.runtime('reconcile',candidate.id,jsonb_build_object(
        'version',candidate.version,'idempotencyKey',new_key,
        'command',jsonb_build_object('action','refresh_eligibility')));
    ELSE
      queued := jsonb_build_object('commandId',candidate.current_command_id);
    END IF;
    UPDATE oxygen_private.eligibility_jobs
      SET claim_key=NULL,attempts=attempts+1,command_id=(queued->>'commandId')::uuid,
          next_check_at=now()+make_interval(mins=>LEAST(30,5*(1<<LEAST(attempts+1,3))))
      WHERE workflow_id=candidate.id;
    RETURN queued || jsonb_build_object('workflowId',candidate.id);
  ELSIF p_operation='claim_notification' AND p_environment='production' THEN
    UPDATE oxygen_private.eligibility_jobs j SET notification_status='unconfirmed'
    FROM public.oxygen_workflows w JOIN oxygen_private.runtime_bindings b ON b.merchant_id=w.merchant_id
    WHERE j.workflow_id=w.id AND j.notification_status='sending' AND j.claimed_at<now()-interval '10 minutes'
      AND b.worker_user_id=auth.uid() AND b.partner_reference=p_partner AND b.enabled
      AND b.environment=p_environment AND w.environment=p_environment;
    SELECT w.id,w.order_id,w.merchant_id,w.created_channel,cu.user_id,cu.email,m.slug INTO candidate
    FROM oxygen_private.eligibility_jobs j
    JOIN public.oxygen_workflows w ON w.id=j.workflow_id
    JOIN oxygen_private.provider_states s ON s.workflow_id=w.id
    JOIN oxygen_private.runtime_bindings b ON b.merchant_id=w.merchant_id
    JOIN public.orders o ON o.id=w.order_id AND o.merchant_id=w.merchant_id AND oxygen_private.order_borrower_customer_id(o.id, o.customer_id)=w.customer_id
    JOIN public.customers cu ON cu.id=w.customer_id AND cu.merchant_id=w.merchant_id
    JOIN public.merchants m ON m.id=w.merchant_id
    WHERE b.worker_user_id=auth.uid() AND b.partner_reference=p_partner AND b.enabled
      AND b.environment=p_environment AND w.environment=p_environment
      AND j.notification_status='ready' AND j.expires_at>now()
      AND w.stage IN ('kyc_required','plan_required') AND o.cancelled_at IS NULL AND o.payment_status='unpaid' AND o.payment_method='oxygen'
      AND s.state->>'applicationReference'=j.application_reference::text
      AND s.state->>'eligibilityStatus'='completed' AND s.state->'eligible'='true'::jsonb
      AND NOT (s.state ? 'bookingReference')
      AND jsonb_array_length(coalesce(s.state->'offers','[]'::jsonb))>0
      AND NOT EXISTS (SELECT 1 FROM oxygen_private.commands active WHERE active.workflow_id=w.id
        AND active.status IN ('queued','executing','indeterminate'))
    ORDER BY j.next_check_at,w.id LIMIT 1 FOR UPDATE OF w SKIP LOCKED;
    IF NOT FOUND THEN RETURN NULL; END IF;
    UPDATE oxygen_private.eligibility_jobs SET notification_status='sending',claimed_at=now()
    WHERE workflow_id=candidate.id;
    SELECT to_jsonb(t.token) INTO targets FROM public.push_tokens t
    WHERE candidate.created_channel='mobile' AND t.user_id=candidate.user_id
      AND t.merchant_id=candidate.merchant_id AND t.app_type='storefront' AND t.is_active
    ORDER BY t.last_used_at DESC NULLS LAST,t.id LIMIT 1;
    RETURN jsonb_build_object('workflowId',candidate.id,'orderId',candidate.order_id,
      'merchantId',candidate.merchant_id,'merchantSlug',candidate.slug,'email',candidate.email,'pushToken',targets);
  ELSIF p_operation='finish_notification' AND p_environment='production' THEN
    choice := p_payload->>'status';
    IF choice IS NULL OR choice NOT IN ('sent','unconfirmed') THEN
      RAISE EXCEPTION 'Invalid delivery status' USING ERRCODE='22023';
    END IF;
    UPDATE oxygen_private.eligibility_jobs j SET notification_status=choice
    FROM public.oxygen_workflows w JOIN oxygen_private.runtime_bindings b ON b.merchant_id=w.merchant_id
    WHERE j.workflow_id=w.id AND w.id=(p_payload->>'workflowId')::uuid AND j.notification_status='sending'
      AND b.worker_user_id=auth.uid() AND b.partner_reference=p_partner AND b.enabled
      AND b.environment=p_environment AND w.environment=p_environment;
    RETURN jsonb_build_object('recorded',FOUND);
  END IF;
  RAISE EXCEPTION 'Unsupported eligibility job operation' USING ERRCODE='22023';
END $$;

-- Pay-for-Me borrower-aware update from 20261118154500_oxygen_follow_up_eligibility_capacity.sql
CREATE OR REPLACE FUNCTION public.oxygen_follow_up_candidates(p_merchant_id uuid)
RETURNS TABLE (order_id uuid, follow_up_status text, last_activity_at timestamptz, order_customer_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR p_merchant_id IS NULL
    OR public.has_merchant_access(p_merchant_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Merchant access required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH relevant_orders AS (
    SELECT w.order_id AS id FROM public.oxygen_workflows w
    WHERE w.merchant_id = p_merchant_id AND w.environment = 'production'
    UNION
    SELECT o.id FROM public.orders o
    WHERE o.merchant_id = p_merchant_id AND o.payment_method = 'oxygen'
      AND o.created_at >= now() - interval '90 days'
  ), candidates AS (
    SELECT o.id, o.created_at, o.payment_status, o.payment_method, o.cancelled_at, oxygen_private.order_borrower_customer_id(o.id, o.customer_id) AS customer_id, o.total, o.currency,
      w.id AS workflow_id, w.stage, coalesce(s.state, '{}'::jsonb) AS state,
      (w.id IS NOT NULL AND w.customer_id IS DISTINCT FROM oxygen_private.order_borrower_customer_id(o.id, o.customer_id)) AS binding_mismatch,
      greatest(coalesce(w.updated_at, o.created_at), coalesce(o.updated_at, o.created_at), pending.last_started_at, activation.created_at, activation.finished_at, recovery.last_activity_at, conflict.observed_at) AS activity_at,
      coalesce(pending.indeterminate, false) AS indeterminate,
      coalesce(pending.in_flight, false) AS in_flight,
      coalesce(recovery.indeterminate, false) AS recovery_indeterminate,
      coalesce(recovery.in_flight, false) AS recovery_in_flight,
      activation.status AS activation_status,
      (conflict.workflow_id IS NOT NULL) AS activation_conflict,
      coalesce(w.stage IN ('booked','approval_required','payment_required','ready_for_activation','activated')
        OR s.state ? 'bookingReference' OR s.state ? 'booking'
        OR EXISTS (SELECT 1 FROM oxygen_private.provider_reference_history h
          WHERE h.workflow_id = w.id AND h.booking_reference IS NOT NULL), false) AS has_booking,
      EXISTS (
        SELECT 1 FROM oxygen_private.commands c
        JOIN oxygen_private.provider_reference_history r ON r.command_id = c.id AND r.workflow_id = c.workflow_id
        WHERE c.workflow_id = w.id AND c.status = 'succeeded'
          AND c.command->>'action' = 'submit_address'
          AND r.booking_reference::text = s.state->>'bookingReference'
      ) AS address_submitted
    FROM relevant_orders relevant
    JOIN public.orders o ON o.id = relevant.id
    LEFT JOIN public.oxygen_workflows w ON w.order_id = o.id
      AND w.merchant_id = o.merchant_id
    LEFT JOIN oxygen_private.provider_states s ON s.workflow_id = w.id
    LEFT JOIN oxygen_private.general_activations activation ON activation.workflow_id = w.id
    LEFT JOIN oxygen_private.general_activation_reconcile_conflicts conflict
      ON conflict.workflow_id = w.id AND conflict.resolved_at IS NULL
    LEFT JOIN LATERAL (
      SELECT bool_or(c.status = 'indeterminate' AND NOT coalesce(
        c.command->>'action' = 'approve_booking'
        AND w.stage = 'activated'
        AND activation.status = 'activated'
        AND activation.booking_reference::text = s.state->>'bookingReference'
        AND activation.booking_reference::text = s.state->'booking'->>'loan_reference'
        AND s.state->'booking'->>'status' = 'ACTIVATED', false
      )) AS indeterminate,
        bool_or(c.status IN ('queued', 'executing')) AS in_flight,
        max(CASE WHEN c.status = 'executing' THEN coalesce(c.started_at, c.created_at)
          ELSE c.created_at END) FILTER (WHERE c.status IN ('queued', 'executing')) AS last_started_at
      FROM oxygen_private.commands c
      WHERE c.workflow_id = w.id AND c.status IN ('queued', 'executing', 'indeterminate')
    ) pending ON true
    LEFT JOIN LATERAL (
      SELECT bool_or(r.status = 'indeterminate' AND r.action IN ('resend_upfront','resend_repayment')) AS indeterminate,
        bool_or(r.status IN ('queued','executing')) AS in_flight,
        max(CASE
          WHEN r.status = 'indeterminate' THEN coalesce(r.completed_at, r.started_at, r.created_at)
          WHEN r.status = 'executing' THEN coalesce(r.started_at, r.created_at)
          ELSE r.created_at
        END) FILTER (WHERE r.status IN ('queued','executing')
          OR (r.status = 'indeterminate' AND r.action IN ('resend_upfront','resend_repayment'))) AS last_activity_at
      FROM oxygen_private.payment_recovery r
      WHERE r.workflow_id = w.id AND w.stage IS DISTINCT FROM 'activated'
        AND (s.state->>'bookingReference' IS NULL OR r.booking_reference::text = s.state->>'bookingReference')
        AND r.status IN ('queued','executing','indeterminate')
    ) recovery ON true
    WHERE o.merchant_id = p_merchant_id AND (o.payment_method = 'oxygen' OR w.id IS NOT NULL)
      AND (w.id IS NOT NULL
        OR (o.payment_method = 'oxygen' AND o.payment_status IN ('bnpl_pending','failed','expired'))
        OR (
        o.recorded_by_user_id IS NULL AND o.external_source IS NULL AND o.import_job_id IS NULL
        AND (o.source IS NULL OR o.source NOT IN ('physical','instagram','whatsapp','facebook','tiktok','jumia','jiji','konga','manual','staff_entry'))
      ))
      AND (w.id IS NULL OR w.environment = 'production')
  ), classified AS (
    SELECT c.*,
      (c.stage = 'reconciliation_required' OR c.indeterminate OR c.recovery_indeterminate OR c.activation_conflict
        OR (c.binding_mismatch AND c.has_booking)
        OR c.activation_status = 'indeterminate'
        OR (c.activation_status = 'activated' AND c.stage IS DISTINCT FROM 'activated')
        OR (c.activation_status = 'executing' AND c.stage = 'activated') OR
        (c.workflow_id IS NOT NULL AND c.has_booking AND
          (c.payment_method IS DISTINCT FROM 'oxygen' OR c.cancelled_at IS NOT NULL
            OR (c.stage IS DISTINCT FROM 'activated' AND c.payment_status IS DISTINCT FROM 'unpaid')
            OR (c.stage = 'activated' AND coalesce(c.payment_status, '') NOT IN ('unpaid','paid'))))) AS urgent_review,
      CASE
        -- Match the detail-read guard before the SQL category quota is assigned.
        WHEN c.total IS NULL OR c.total <= 0 OR c.total::text IN ('NaN','Infinity','-Infinity')
          OR c.currency IS DISTINCT FROM 'NGN' OR c.customer_id IS NULL
          OR c.cancelled_at IS NOT NULL OR c.payment_status IS DISTINCT FROM 'unpaid'
          OR c.payment_method IS DISTINCT FROM 'oxygen' THEN 'needs_review'
        WHEN c.stage = 'reconciliation_required' OR c.indeterminate OR c.in_flight OR c.recovery_indeterminate OR c.recovery_in_flight
          OR c.activation_conflict OR c.activation_status IN ('executing','indeterminate')
          OR (c.activation_status = 'activated' AND c.stage IS DISTINCT FROM 'activated') THEN 'needs_review'
        WHEN c.binding_mismatch THEN 'needs_review'
        WHEN c.state->>'eligibilityStatus' = 'failed'
          OR (c.state->>'eligibilityStatus' = 'completed' AND c.state->>'eligible' = 'false') THEN 'needs_review'
        WHEN c.stage IN ('payment_required','ready_for_activation')
          THEN CASE WHEN c.state->'booking'->>'status' = 'APPROVED' THEN 'approved_pending' ELSE 'needs_review' END
        WHEN c.state->'booking'->>'status' = 'APPROVED' THEN 'needs_review'
        WHEN c.state->>'eligibilityStatus' = 'pending'
          OR c.state->'kyc'->>'address_status' = 'PROCESSING'
          OR c.state->'kyc'->>'bank_status' = 'PROCESSING'
          OR c.state->'kyc'->>'selfie_status' = 'PROCESSING'
          OR c.state->'kyc'->>'bvn_status' = 'PROCESSING'
          OR c.state->'kyc'->>'nin_status' = 'PROCESSING'
          OR c.state->'kyc'->>'phone_status' = 'PROCESSING'
          OR (c.stage = 'booked' AND c.address_submitted
            AND c.state->'kyc'->>'address_status' = 'NOT_DONE') THEN 'oxygen_processing'
        WHEN c.stage = 'booked' AND c.state->'kyc'->>'address_status' IS DISTINCT FROM 'NOT_DONE' THEN 'needs_review'
        WHEN c.workflow_id IS NULL OR c.stage IN ('application_required','eligibility_required','kyc_required','plan_required','booked','approval_required') THEN 'customer_action'
        ELSE 'needs_review'
      END AS status
    FROM candidates c
  ), ranked AS (
    SELECT c.*, row_number() OVER (
      PARTITION BY coalesce(c.urgent_review, false), (c.status = 'needs_review')
      ORDER BY c.activity_at DESC, c.id
    ) AS category_rank
    FROM classified c
  WHERE (c.stage IS DISTINCT FROM 'activated' OR c.urgent_review)
    AND (c.payment_method = 'oxygen' OR c.has_booking OR c.indeterminate OR c.in_flight
      OR c.recovery_indeterminate OR c.recovery_in_flight OR c.activation_status IS NOT NULL
      OR c.activation_conflict OR c.stage = 'reconciliation_required')
    AND (
      (c.cancelled_at IS NULL AND c.payment_status IN ('pending','unpaid','bnpl_pending','bnpl_approved','failed','expired'))
      OR c.urgent_review
    )
    AND (c.created_at >= now() - interval '90 days' OR c.urgent_review)
    AND (c.activity_at < now() - interval '30 minutes' OR c.urgent_review
      OR c.payment_status IN ('bnpl_pending','failed','expired'))
  )
  SELECT c.id, c.status, c.activity_at,
    CASE WHEN c.status = 'customer_action' THEN c.customer_id END
  FROM ranked c
  -- Keep the urgent/routine split; share routine capacity between active and review-only rows.
  ORDER BY row_number() OVER (PARTITION BY coalesce(c.urgent_review, false)
    ORDER BY c.category_rank, (c.status = 'needs_review'), c.activity_at DESC, c.id),
    coalesce(c.urgent_review, false) DESC
  LIMIT 250;
END;
$$;

-- Pay-for-Me borrower-aware update from 20261204220655_oxygen_resume_reconciliation.sql
CREATE OR REPLACE FUNCTION public.oxygen_home_resume(p_merchant_id uuid, p_environment text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH candidate AS (
    SELECT w.id, w.order_id, w.stage
    FROM public.oxygen_workflows w
    JOIN public.customers c
      ON c.id = w.customer_id AND c.merchant_id = w.merchant_id
    JOIN public.orders o
      ON o.id = w.order_id AND oxygen_private.order_borrower_customer_id(o.id, o.customer_id) = w.customer_id
      AND o.merchant_id = w.merchant_id
    LEFT JOIN oxygen_private.provider_states s ON s.workflow_id = w.id
    WHERE c.user_id = (SELECT auth.uid())
      AND w.merchant_id = p_merchant_id
      AND w.environment = p_environment
      AND w.stage IN (
        'application_required', 'kyc_required', 'eligibility_required',
        'plan_required', 'booked', 'approval_required', 'payment_required',
        'ready_for_activation', 'reconciliation_required'
      )
      AND o.payment_method = 'oxygen'
      AND o.payment_status IN ('unpaid', 'pending')
      AND o.cancelled_at IS NULL
      AND COALESCE(o.shipping_status::text, '') NOT IN (
        'cancelled', 'canceled', 'returned', 'refunded', 'delivered', 'completed'
      )
      AND NOT (
        COALESCE(s.state->>'eligibilityStatus', '') = 'completed'
        AND COALESCE(s.state->>'eligible', '') = 'false'
      )
    ORDER BY w.created_at DESC, w.id DESC
    LIMIT 1
  )
  SELECT jsonb_build_object(
    'orderId', candidate.order_id,
    'needsBankLink', COALESCE(candidate.stage = 'eligibility_required' AND latest.link_sent, false)
  )
  FROM candidate
  LEFT JOIN LATERAL (
    -- Match the same normalized provider signal as provider.ts. Other wording
    -- leaves the generic resume action available without claiming email was sent.
    SELECT d.diagnostic->>'httpStatus' = '400'
      AND d.diagnostic->>'operation' = 'eligibility'
      AND d.diagnostic->>'outcome' = 'rejected'
      AND regexp_replace(
        lower(btrim(regexp_replace(d.diagnostic->>'providerMessage', '[[:space:]]+', ' ', 'g'))),
        '[.!?]+$', ''
      ) = 'we have sent the account linking details to link your account to your email'
      AS link_sent
    FROM oxygen_private.commands cmd
    LEFT JOIN oxygen_private.attempt_diagnostics d
      ON d.command_id = cmd.id AND d.workflow_id = candidate.id AND d.expires_at > now()
    WHERE cmd.workflow_id = candidate.id
      AND cmd.command->>'action' = 'refresh_eligibility'
      AND cmd.completed_at IS NOT NULL
      AND candidate.stage = 'eligibility_required'
    ORDER BY cmd.completed_at DESC, cmd.id DESC
    LIMIT 1
  ) latest ON true;
$$;

-- Pay-for-Me borrower-aware update from 20261103024340_oxygen_nin_attempt_status.sql
CREATE OR REPLACE FUNCTION public.oxygen_nin_attempt_status(p_workflow_id uuid, p_version integer)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce((
  SELECT CASE
   WHEN oxygen_private.nin_retry_proof(w.id,p_version) THEN 'safe_retry'
   WHEN w.version=p_version
    AND w.stage IN ('eligibility_required','kyc_required')
    AND s.state->>'validated'='true' AND s.state->>'eligible'='true'
    AND s.state->'kyc'->>'phone_status'='DONE'
    AND s.state->'kyc'->>'bvn_status'='DONE'
    AND s.state->'kyc'->>'selfie_status'='DONE'
    AND s.state->'kyc'->>'nin_status'='NOT_DONE'
    AND NOT (s.state ? 'bookingReference')
    AND NOT EXISTS (SELECT 1 FROM oxygen_private.commands c
      WHERE c.workflow_id=w.id AND (c.command->>'action'='validate_nin'
       OR c.status IN ('queued','executing','indeterminate')))
   THEN 'first_attempt' ELSE 'blocked' END
  FROM public.oxygen_workflows w
  JOIN public.orders o ON o.id=w.order_id AND o.merchant_id=w.merchant_id AND oxygen_private.order_borrower_customer_id(o.id, o.customer_id)=w.customer_id
  JOIN public.customers c ON c.id=w.customer_id AND c.merchant_id=w.merchant_id
  JOIN oxygen_private.runtime_bindings b ON b.merchant_id=w.merchant_id AND b.environment=w.environment AND b.enabled
  JOIN oxygen_private.provider_states s ON s.workflow_id=w.id
  WHERE w.id=p_workflow_id AND c.user_id=auth.uid() AND auth.uid() IS NOT NULL
   AND o.payment_method='oxygen' AND o.payment_status='unpaid'
   AND o.cancelled_at IS NULL AND o.currency='NGN' AND o.total>0
 ),'blocked');
$$;

-- Pay-for-Me borrower-aware update from 20261103022614_oxygen_safe_nin_retry.sql
CREATE OR REPLACE FUNCTION public.oxygen_nin_retry_status(p_workflow_id uuid, p_version integer)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce((
  SELECT oxygen_private.nin_retry_proof(w.id,p_version)
  FROM public.oxygen_workflows w
  JOIN public.orders o ON o.id=w.order_id AND o.merchant_id=w.merchant_id AND oxygen_private.order_borrower_customer_id(o.id, o.customer_id)=w.customer_id
  JOIN public.customers c ON c.id=w.customer_id AND c.merchant_id=w.merchant_id
  JOIN oxygen_private.runtime_bindings b ON b.merchant_id=w.merchant_id AND b.environment=w.environment AND b.enabled
  WHERE w.id=p_workflow_id AND c.user_id=auth.uid() AND auth.uid() IS NOT NULL
   AND o.payment_method='oxygen' AND o.payment_status='unpaid' AND o.cancelled_at IS NULL AND o.currency='NGN'
 ),false);
$$;

-- Pay-for-Me borrower-aware update from 20261120014523_oxygen_order_repayment_receipts.sql
CREATE OR REPLACE FUNCTION public.oxygen_order_repayment_receipts(p_order_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(jsonb_agg(
    jsonb_build_object('id', i.id, 'recordedAt', i.received_at)
    ORDER BY i.received_at DESC, i.id
  ), '[]'::jsonb)
  FROM (
    SELECT i.id, i.received_at
    FROM public.oxygen_workflows AS w
    JOIN public.orders AS o
      ON o.id = w.order_id AND o.merchant_id = w.merchant_id
      AND oxygen_private.order_borrower_customer_id(o.id, o.customer_id) = w.customer_id
    JOIN public.customers AS c
      ON c.id = w.customer_id AND c.merchant_id = w.merchant_id
    JOIN oxygen_private.provider_states AS s ON s.workflow_id = w.id
    JOIN oxygen_private.repayment_booking_bindings AS b
      ON b.workflow_id = w.id AND b.environment = w.environment
      AND b.booking_reference = lower(s.state->>'bookingReference')
    -- A callback tagged with a different environment has no authority for
    -- this booking, even after a runtime binding switch. Do not reattribute it.
    JOIN oxygen_private.callback_inbox AS i
      ON i.partner_reference = b.partner_reference AND i.environment = b.environment
      AND lower(i.event->>'bookedLoanReference') = b.booking_reference
    WHERE w.order_id = p_order_id
      AND c.user_id = (SELECT auth.uid())
      AND w.stage = 'activated'
      AND s.state#>>'{booking,status}' = 'ACTIVATED'
      AND lower(s.state#>>'{booking,loan_reference}') = b.booking_reference
      -- The provider-state uniqueness constraint compares raw JSON text.
      -- Reject case-equivalent references across workflows, including legacy
      -- workflows without a pinned binding.
      AND NOT EXISTS (
        SELECT 1 FROM oxygen_private.provider_states AS other
        WHERE other.state->>'bookingReference' IS NOT NULL
          AND lower(other.state->>'bookingReference') = b.booking_reference
          AND other.workflow_id <> w.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM oxygen_private.repayment_booking_bindings AS other
        WHERE other.booking_reference = b.booking_reference
          AND other.workflow_id <> w.id
      )
      AND i.event->>'kind' = 'transaction'
      AND nullif(i.event->>'transactionReference', '') IS NOT NULL
      AND i.deduplication_key = 'transaction-loan_repayment:' || (i.event->>'transactionReference')
      -- The webhook's stringMoney schema accepts bounded decimal text with
      -- up to two fractional digits and preserves that text in the inbox.
      AND char_length(i.event->>'providerAmountSent') <= 32
      AND i.event->>'providerAmountSent' ~ '^[0-9]{1,32}([.][0-9]{1,2})?$'
      AND i.event->>'providerAmountSent' ~ '[1-9]'
    ORDER BY i.received_at DESC, i.id
    LIMIT 50
  ) AS i
$$;

-- Pay-for-Me borrower-aware update from 20261103220000_oxygen_queued_booking_terms.sql
CREATE OR REPLACE FUNCTION public.oxygen_queued_booking_terms(p_workflow_id uuid, p_version integer, p_key uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT jsonb_build_object('equityPercentage',cmd.command->'equityPercentage','tenure',cmd.command->'tenure')
 FROM public.oxygen_workflows w
 JOIN public.orders o ON o.id=w.order_id AND o.merchant_id=w.merchant_id AND oxygen_private.order_borrower_customer_id(o.id, o.customer_id)=w.customer_id
 JOIN public.customers customer ON customer.id=w.customer_id AND customer.merchant_id=w.merchant_id
 JOIN oxygen_private.commands cmd ON cmd.workflow_id=w.id
 WHERE auth.uid() IS NOT NULL AND customer.user_id=auth.uid()
   AND w.id=p_workflow_id AND w.version=p_version
   AND cmd.expected_version=p_version AND cmd.idempotency_key=p_key
   AND cmd.status='queued' AND cmd.command->>'action'='book'
 LIMIT 1;
$$;

-- Pay-for-Me borrower-aware update from 20261103031000_oxygen_draft_workflow_first_write.sql
CREATE OR REPLACE FUNCTION public.oxygen_save_form_draft(
 p_workflow_id uuid,p_expected_version integer,p_mutation_id uuid,
 p_ciphertext text,p_residential_ciphertext text,p_expires_at timestamptz
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_user uuid:=auth.uid(); v_stage text; v_version integer; v_owner uuid;
BEGIN
 IF v_user IS NULL OR p_workflow_id IS NULL OR p_mutation_id IS NULL
  OR p_expected_version IS NULL OR p_expected_version<0 OR p_expected_version>=2147483647
  OR p_ciphertext IS NULL OR length(p_ciphertext) NOT BETWEEN 32 AND 16384
  OR p_residential_ciphertext IS NULL OR length(p_residential_ciphertext) NOT BETWEEN 32 AND 16384
  OR p_expires_at IS NULL OR p_expires_at<=now() THEN
  RAISE EXCEPTION 'Draft unavailable' USING ERRCODE='22023';
 END IF;
 -- The customer/order binding is independently checked even though SELECT on
 -- the underlying tables is normally protected by RLS.
 SELECT w.stage INTO v_stage FROM public.oxygen_workflows w
 JOIN public.customers c ON c.id=w.customer_id AND c.merchant_id=w.merchant_id
 JOIN public.orders o ON o.id=w.order_id AND oxygen_private.order_borrower_customer_id(o.id, o.customer_id)=c.id AND o.merchant_id=c.merchant_id
 WHERE w.id=p_workflow_id AND c.user_id=v_user FOR UPDATE OF w;
 IF NOT FOUND THEN RAISE EXCEPTION 'Draft unavailable' USING ERRCODE='42501'; END IF;
 IF v_stage <> 'application_required' THEN RAISE EXCEPTION 'Draft unavailable' USING ERRCODE='40001'; END IF;
 SELECT version,user_id INTO v_version,v_owner FROM public.oxygen_form_drafts WHERE workflow_id=p_workflow_id FOR UPDATE;
 IF FOUND THEN
  IF v_owner IS DISTINCT FROM v_user OR v_version<>p_expected_version THEN
   RAISE EXCEPTION 'Draft conflict' USING ERRCODE='40001';
  END IF;
  UPDATE public.oxygen_form_drafts SET ciphertext=p_ciphertext,
   residential_ciphertext=p_residential_ciphertext,residential_version=p_expected_version+1,
   version=p_expected_version+1,mutation_id=p_mutation_id,expires_at=p_expires_at
  WHERE workflow_id=p_workflow_id;
 ELSE
  IF p_expected_version<>0 THEN RAISE EXCEPTION 'Draft conflict' USING ERRCODE='40001'; END IF;
  INSERT INTO public.oxygen_form_drafts(workflow_id,user_id,ciphertext,residential_ciphertext,residential_version,version,mutation_id,expires_at)
  VALUES(p_workflow_id,v_user,p_ciphertext,p_residential_ciphertext,1,1,p_mutation_id,p_expires_at);
 END IF;
 RETURN jsonb_build_object('version',p_expected_version+1);
END $$;

-- Pay-for-Me borrower-aware update from 20261023220920_oxygen_saved_payment_plans.sql
CREATE OR REPLACE FUNCTION public.oxygen_saved_plans(p_workflow_id uuid,p_booking_reference uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE amount numeric; chosen uuid; answer jsonb;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501'; END IF;
 SELECT o.total INTO amount FROM public.oxygen_workflows w
 JOIN public.orders o ON o.id=w.order_id AND o.merchant_id=w.merchant_id AND oxygen_private.order_borrower_customer_id(o.id, o.customer_id)=w.customer_id
 JOIN public.customers c ON c.id=w.customer_id AND c.merchant_id=w.merchant_id
 WHERE w.id=p_workflow_id AND c.user_id=auth.uid() AND w.environment='staging'
 FOR UPDATE OF w;
 IF NOT FOUND THEN RAISE EXCEPTION 'Unavailable' USING ERRCODE='42501'; END IF;
 IF p_booking_reference IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM oxygen_private.saved_plans WHERE workflow_id=p_workflow_id AND booking_reference=p_booking_reference AND product_amount=amount) THEN
   RAISE EXCEPTION 'Plan unavailable' USING ERRCODE='22023';
  END IF;
  INSERT INTO oxygen_private.plan_selections(workflow_id,booking_reference) VALUES(p_workflow_id,p_booking_reference)
  ON CONFLICT(workflow_id) DO UPDATE SET booking_reference=excluded.booking_reference;
 END IF;
 SELECT s.booking_reference INTO chosen FROM oxygen_private.plan_selections s
 JOIN oxygen_private.saved_plans p USING(workflow_id,booking_reference)
 WHERE s.workflow_id=p_workflow_id AND p.product_amount=amount;
 IF chosen IS NULL THEN
  SELECT p.booking_reference INTO chosen FROM oxygen_private.saved_plans p
  LEFT JOIN oxygen_private.provider_states s ON s.workflow_id=p.workflow_id
  WHERE p.workflow_id=p_workflow_id AND p.product_amount=amount
  ORDER BY (p.booking_reference::text=s.state->>'bookingReference') DESC,p.updated_at DESC LIMIT 1;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('bookingReference',booking_reference,
  'productAmount',product_amount,'equityPercentage',equity_percentage,'tenure',tenure,
  'state',state,'updatedAt',updated_at) ORDER BY equity_percentage,tenure),'[]'::jsonb)
 INTO answer FROM oxygen_private.saved_plans WHERE workflow_id=p_workflow_id AND product_amount=amount;
 RETURN jsonb_build_object('plans',answer,'selectedReference',chosen);
END $$;

-- Pay-for-Me borrower-aware update from 20261125153000_add_oxygen_enabled_feature_setting.sql
CREATE OR REPLACE FUNCTION public.oxygen_start_workflow(
  p_order_id uuid,
  p_channel text DEFAULT 'web'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_merchant_id uuid;
BEGIN
  IF auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.oxygen_workflows AS w
    JOIN public.customers AS c
      ON c.id = w.customer_id
     AND c.merchant_id = w.merchant_id
    WHERE w.order_id = p_order_id
      AND c.user_id = auth.uid()
  ) THEN
    RETURN oxygen_private.start_workflow(p_order_id, p_channel);
  END IF;

  SELECT o.merchant_id
  INTO v_merchant_id
  FROM public.orders AS o
  JOIN public.customers AS c
    ON c.id = oxygen_private.order_borrower_customer_id(o.id, o.customer_id)
   AND c.merchant_id = o.merchant_id
  WHERE o.id = p_order_id
    AND c.user_id = auth.uid()
    AND o.payment_method = 'oxygen'
  FOR SHARE OF o, c;

  IF FOUND THEN
    PERFORM 1
    FROM public.merchant_feature_settings AS s
    WHERE s.merchant_id = v_merchant_id
      AND s.oxygen_enabled IS TRUE
    FOR SHARE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Provider connection unavailable' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN oxygen_private.start_workflow(p_order_id, p_channel);
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
