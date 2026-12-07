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
  dva_provisioning_customer_code text,
  dva_provisioning_payer_email text,
  dva_provisioning_indeterminate boolean NOT NULL DEFAULT false,
  credit_direct_session_id text,
  credit_direct_signed_amount numeric,
  credit_direct_payer_email text,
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
GRANT SELECT (
  id,
  order_id,
  merchant_id,
  token,
  requester_display_name,
  payer_name,
  note,
  expires_at,
  created_at,
  updated_at
) ON TABLE public.pay_for_me_links TO authenticated;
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
  IF v_clean = ''
     OR pg_catalog.strpos(v_clean, '@') > 0
     OR pg_catalog.length(pg_catalog.regexp_replace(v_clean, '[^0-9]', '', 'g')) >= 6
     OR v_clean ~ '^[0-9[:space:]+().-]+$' THEN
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

-- Pure helper to check whether an order still has active (non-reversed) wallet
-- or device-savings credit so fully reversed redemptions never permanently
-- disqualify Oxygen financing.
CREATE OR REPLACE FUNCTION private.pay_for_me_has_active_local_credit(
  p_order_id uuid,
  p_merchant_id uuid,
  p_wallet_amount_used numeric
)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH wallet_stats AS (
    SELECT
      COALESCE(SUM(GREATEST(wt.amount, 0)) FILTER (
        WHERE wt.source_type = 'order_redemption'
          AND wt.type = 'redemption'
          AND wt.status = 'completed'
      ), 0) AS redeemed,
      COALESCE(SUM(GREATEST(wt.amount, 0)) FILTER (
        WHERE wt.source_type = 'order_reversal'
          AND wt.status = 'completed'
      ), 0) AS reversed,
      BOOL_OR(wt.source_type = 'order_reversal' AND wt.status = 'completed') AS has_reversal
    FROM public.customer_wallet_transactions wt
    WHERE wt.source_id = p_order_id
      AND wt.merchant_id = p_merchant_id
  ),
  savings_stats AS (
    SELECT COALESCE(SUM(GREATEST(sr.amount, 0)), 0) AS active_savings
    FROM public.customer_savings_redemptions sr
    WHERE sr.order_id = p_order_id
      AND sr.merchant_id = p_merchant_id
      AND NOT (COALESCE(sr.metadata, '{}'::jsonb) ? 'reversed_at')
  )
  SELECT
    GREATEST(ws.redeemed - ws.reversed, 0) > 0
    OR (
      NOT COALESCE(ws.has_reversal, false)
      AND COALESCE(p_wallet_amount_used, 0) > 0
    )
    OR (
      COALESCE(ws.has_reversal, false)
      AND GREATEST(COALESCE(p_wallet_amount_used, 0) - ws.reversed, 0) > 0
    )
    OR ss.active_savings > 0
  FROM wallet_stats ws
  CROSS JOIN savings_stats ss;
$$;

REVOKE ALL ON FUNCTION private.pay_for_me_has_active_local_credit(uuid, uuid, numeric)
  FROM PUBLIC, anon, authenticated, service_role;

-- Pure helper to verify at least one downstream payer rail is configured and
-- eligible for an order's currency and net payable before creating a Pay for Me
-- order or shareable link.
CREATE OR REPLACE FUNCTION private.pay_for_me_merchant_has_eligible_rail(
  p_merchant_id uuid,
  p_currency text,
  p_net_payable numeric,
  p_has_local_credit boolean,
  p_retained_shipping_kobo bigint DEFAULT 0
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_subaccount text;
  v_settings record;
  v_currency text := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_currency, 'NGN')));
  v_is_ngn boolean;
  v_amount_kobo bigint;
  v_retained_kobo bigint := GREATEST(COALESCE(p_retained_shipping_kobo, 0), 0);
  v_paystack_platform_fee_kobo bigint;
BEGIN
  IF p_merchant_id IS NULL OR p_net_payable IS NULL OR p_net_payable <= 0 THEN
    RETURN false;
  END IF;
  IF v_currency = '' THEN
    v_currency := 'NGN';
  END IF;
  v_is_ngn := v_currency = 'NGN';
  v_amount_kobo := pg_catalog.round(p_net_payable * 100)::bigint;
  v_paystack_platform_fee_kobo := LEAST(
    pg_catalog.round((v_amount_kobo::numeric * 2) / 100)::bigint,
    205000::bigint
  );

  SELECT m.paystack_subaccount_code
  INTO v_subaccount
  FROM public.merchants m
  WHERE m.id = p_merchant_id
  LIMIT 1;

  SELECT
    COALESCE(s.paystack_enabled, true) AS paystack_enabled,
    COALESCE(s.korapay_enabled, false) AS korapay_enabled,
    COALESCE(s.juicyway_enabled, false) AS juicyway_enabled,
    COALESCE(s.credit_direct_enabled, false) AS credit_direct_enabled,
    COALESCE(s.credit_direct_min_amount, 10000)::numeric AS credit_direct_min_amount,
    COALESCE(s.credit_direct_max_amount, 5000000)::numeric AS credit_direct_max_amount,
    COALESCE(s.oxygen_enabled, false) AS oxygen_enabled
  INTO v_settings
  FROM public.merchant_feature_settings s
  WHERE s.merchant_id = p_merchant_id
  LIMIT 1;

  RETURN
    (
      v_is_ngn
      AND COALESCE(v_settings.paystack_enabled, true)
      AND NULLIF(pg_catalog.btrim(COALESCE(v_subaccount, '')), '') IS NOT NULL
      AND v_amount_kobo >= 100
      AND (v_paystack_platform_fee_kobo + v_retained_kobo) < v_amount_kobo
    )
    OR (
      COALESCE(v_settings.korapay_enabled, false)
      AND v_currency IN ('NGN', 'KES', 'GHS', 'ZAR', 'XAF', 'XOF')
    )
    OR (v_is_ngn AND COALESCE(v_settings.juicyway_enabled, false))
    OR (
      v_is_ngn
      AND COALESCE(v_settings.credit_direct_enabled, false)
      AND p_net_payable >= COALESCE(v_settings.credit_direct_min_amount, 10000)::numeric
      AND p_net_payable <= COALESCE(v_settings.credit_direct_max_amount, 5000000)::numeric
    )
    OR (
      v_is_ngn
      AND COALESCE(v_settings.oxygen_enabled, false)
      AND public.oxygen_storefront_pilot_available(p_merchant_id)
      AND NOT COALESCE(p_has_local_credit, false)
    );
END;
$$;

REVOKE ALL ON FUNCTION private.pay_for_me_merchant_has_eligible_rail(uuid, text, numeric, boolean, bigint)
  FROM PUBLIC, anon, authenticated, service_role;

-- Enforce downstream payer rail availability atomically BEFORE committing any
-- payforme order so a mid-checkout disable rolls back cleanly without creating
-- an unpayable orphan order.
CREATE OR REPLACE FUNCTION private.guard_pay_for_me_order_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_net_payable numeric;
  v_retained_shipping_kobo bigint;
BEGIN
  IF pg_catalog.lower(pg_catalog.btrim(COALESCE(NEW.payment_method, ''))) <> 'payforme' THEN
    RETURN NEW;
  END IF;

  -- private.create_storefront_order_with_savings sets this transaction-local
  -- flag around private.create_storefront_order so savings redemption can
  -- reduce the order's net payable before rail eligibility is asserted.
  IF COALESCE(pg_catalog.current_setting('baci.pay_for_me_defer_rail_guard', true), '') = 'on' THEN
    RETURN NEW;
  END IF;

  v_net_payable := GREATEST(
    COALESCE(NEW.total, 0) - COALESCE(NEW.amount_paid, 0) - COALESCE(NEW.wallet_amount_used, 0),
    0
  );
  v_retained_shipping_kobo := CASE
    WHEN NEW.shipping_funding_source = 'customer_checkout'
     AND pg_catalog.upper(pg_catalog.btrim(COALESCE(NEW.shipping_provider, ''))) = 'GIGL'
     AND NEW.shipping_pricing_version = 'gigl_platform_margin_v1'
    THEN pg_catalog.round(
      GREATEST(
        COALESCE(NEW.shipping_platform_retained_amount, 0)
          - GREATEST(COALESCE(NEW.wallet_amount_used, 0), 0),
        0
      ) * 100
    )::bigint
    ELSE 0
  END;

  IF NOT private.pay_for_me_merchant_has_eligible_rail(
    NEW.merchant_id,
    NEW.currency,
    v_net_payable,
    COALESCE(NEW.wallet_amount_used, 0) > 0,
    v_retained_shipping_kobo
  ) THEN
    RAISE EXCEPTION 'pay_for_me_no_available_rail' USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_pay_for_me_order_insert()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_guard_pay_for_me_order_insert ON public.orders;
CREATE TRIGGER trg_guard_pay_for_me_order_insert
  BEFORE INSERT ON public.orders
  FOR EACH ROW
  WHEN (NEW.payment_method = 'payforme')
  EXECUTE FUNCTION private.guard_pay_for_me_order_insert();

-- Shared post-insert assertion used by both local-credit triggers and
-- private.create_storefront_order_with_savings to verify downstream payer
-- rail availability against the final post-redemption net payable.
CREATE OR REPLACE FUNCTION private.assert_pay_for_me_order_has_eligible_rail(
  p_order_id uuid,
  p_has_local_credit boolean DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order record;
  v_net_payable numeric;
  v_retained_shipping_kobo bigint;
  v_has_local_credit boolean;
BEGIN
  SELECT
    o.id,
    o.merchant_id,
    o.currency,
    o.total,
    o.amount_paid,
    o.wallet_amount_used,
    o.payment_method,
    o.payment_status
  INTO v_order
  FROM public.orders o
  WHERE o.id = p_order_id
  LIMIT 1;

  IF NOT FOUND
     OR pg_catalog.lower(pg_catalog.btrim(COALESCE(v_order.payment_method, ''))) <> 'payforme' THEN
    RETURN;
  END IF;

  v_net_payable := GREATEST(
    COALESCE(
      private.credit_direct_net_payable(
        v_order.id,
        v_order.merchant_id,
        v_order.total,
        v_order.amount_paid,
        v_order.wallet_amount_used,
        v_order.payment_status
      ),
      0
    ),
    0
  );

  -- If local credit covers the entire order, no downstream payer rail is needed.
  IF v_net_payable <= 0 THEN
    RETURN;
  END IF;

  v_retained_shipping_kobo := pg_catalog.round(
    COALESCE(private.gigl_order_remaining_retained_shipping(v_order.id, v_order.merchant_id), 0) * 100
  )::bigint;

  v_has_local_credit := COALESCE(
    p_has_local_credit,
    private.pay_for_me_has_active_local_credit(
      v_order.id,
      v_order.merchant_id,
      v_order.wallet_amount_used
    )
  );

  IF NOT private.pay_for_me_merchant_has_eligible_rail(
    v_order.merchant_id,
    v_order.currency,
    v_net_payable,
    v_has_local_credit,
    v_retained_shipping_kobo
  ) THEN
    RAISE EXCEPTION 'pay_for_me_no_available_rail' USING ERRCODE = '22023';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION private.assert_pay_for_me_order_has_eligible_rail(uuid, boolean)
  FROM PUBLIC, anon, authenticated, service_role;

-- Re-validate downstream payer rail eligibility atomically when savings or wallet
-- credit is attached after orders INSERT (e.g. create_storefront_order_with_savings)
-- so an Oxygen-only merchant cannot commit an unpayable Pay-for-Me order or burn
-- customer savings before create_storefront_pay_for_me_link rejects it.
CREATE OR REPLACE FUNCTION private.guard_pay_for_me_local_credit_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'customer_savings_redemptions' THEN
    IF NEW.order_id IS NULL OR NEW.metadata ->> 'reversed_at' IS NOT NULL THEN
      RETURN NEW;
    END IF;
    v_order_id := NEW.order_id;
  ELSIF TG_TABLE_NAME = 'customer_wallet_transactions' THEN
    IF NEW.source_type IS DISTINCT FROM 'order_redemption'
       OR NEW.status IS DISTINCT FROM 'completed'
       OR NEW.source_id IS NULL THEN
      RETURN NEW;
    END IF;
    v_order_id := NEW.source_id;
  ELSE
    RETURN NEW;
  END IF;

  PERFORM private.assert_pay_for_me_order_has_eligible_rail(v_order_id, true);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_pay_for_me_local_credit_insert()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_guard_pay_for_me_savings_redemption ON public.customer_savings_redemptions;
CREATE TRIGGER trg_guard_pay_for_me_savings_redemption
  AFTER INSERT ON public.customer_savings_redemptions
  FOR EACH ROW
  EXECUTE FUNCTION private.guard_pay_for_me_local_credit_insert();

DROP TRIGGER IF EXISTS trg_guard_pay_for_me_wallet_redemption ON public.customer_wallet_transactions;
CREATE TRIGGER trg_guard_pay_for_me_wallet_redemption
  AFTER INSERT ON public.customer_wallet_transactions
  FOR EACH ROW
  WHEN (NEW.source_type = 'order_redemption' AND NEW.status = 'completed')
  EXECUTE FUNCTION private.guard_pay_for_me_local_credit_insert();

-- Defer the pre-redemption Pay-for-Me rail guard inside
-- private.create_storefront_order_with_savings so savings-adjusted orders
-- (e.g. bringing a Credit-Direct-only order within credit_direct_max_amount)
-- are validated against the final post-redemption net payable.
DO $$
DECLARE
  v_fn_oid oid;
  v_def text;
  v_start_anchor text := E'  SELECT\n    created.id,';
  v_after_create_anchor text := E'  IF v_order.id IS NULL THEN';
  v_after_redeem_anchor text := E'  IF v_savings.success IS NOT TRUE THEN\n    RAISE EXCEPTION ''savings_redemption_failed''\n      USING ERRCODE = ''P0001'';\n  END IF;';
  v_patched text;
BEGIN
  SELECT p.oid
  INTO v_fn_oid
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private'
    AND p.proname = 'create_storefront_order_with_savings'
  LIMIT 1;

  IF v_fn_oid IS NULL THEN
    RAISE EXCEPTION 'private.create_storefront_order_with_savings not found';
  END IF;

  v_def := pg_catalog.pg_get_functiondef(v_fn_oid);
  IF pg_catalog.strpos(v_def, 'baci.pay_for_me_defer_rail_guard') = 0 THEN
    IF pg_catalog.strpos(v_def, v_start_anchor) = 0
       OR pg_catalog.strpos(v_def, v_after_create_anchor) = 0
       OR pg_catalog.strpos(v_def, v_after_redeem_anchor) = 0 THEN
      RAISE EXCEPTION 'private.create_storefront_order_with_savings body changed; update Pay for Me savings rail guard patch';
    END IF;

    v_patched := pg_catalog.replace(
      v_def,
      v_start_anchor,
      E'  IF pg_catalog.lower(pg_catalog.btrim(COALESCE(p_payment_method, ''''))) = ''payforme'' THEN\n'
      || E'    PERFORM pg_catalog.set_config(''baci.pay_for_me_defer_rail_guard'', ''on'', true);\n'
      || E'  END IF;\n\n'
      || v_start_anchor
    );
    v_patched := pg_catalog.replace(
      v_patched,
      v_after_create_anchor,
      E'  PERFORM pg_catalog.set_config(''baci.pay_for_me_defer_rail_guard'', '''', true);\n\n'
      || v_after_create_anchor
    );
    v_patched := pg_catalog.replace(
      v_patched,
      v_after_redeem_anchor,
      v_after_redeem_anchor
      || E'\n\n  IF pg_catalog.lower(pg_catalog.btrim(COALESCE(v_order.payment_method, ''''))) = ''payforme'' THEN\n'
      || E'    PERFORM private.assert_pay_for_me_order_has_eligible_rail(v_order.id, true);\n'
      || E'  END IF;'
    );
    EXECUTE v_patched;
  END IF;
END;
$$;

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

-- Server-only HMAC verifier for retiring provider-verified terminal failed attempts.
CREATE OR REPLACE FUNCTION private.pay_for_me_fail_proof_valid(
  p_proof jsonb,
  p_token text,
  p_gateway_reference text,
  p_terminal_status text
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
    OR v_version <> 'pay-for-me-fail:v1'
    OR v_scope <> 'pay_for_me_provider_failed'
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
    || E'\n' || pg_catalog.lower(pg_catalog.btrim(COALESCE(p_terminal_status, '')))
    || E'\n' || v_issued_at;

  v_expected_signature := pg_catalog.encode(
    extensions.hmac(v_canonical, v_secret, 'sha256'),
    'hex'
  );

  RETURN extensions.digest(v_signature, 'sha256') =
    extensions.digest(v_expected_signature, 'sha256');
END;
$$;

REVOKE ALL ON FUNCTION private.pay_for_me_fail_proof_valid(
  jsonb, text, text, text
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

-- Server-only HMAC verifier for atomic Pay-for-Me Credit Direct session activation.
-- Prevents direct anon PostgREST callers holding a shared link from activating
-- Credit Direct sessions and locking out legitimate payers without server signing.
CREATE OR REPLACE FUNCTION private.pay_for_me_credit_direct_proof_valid(
  p_proof jsonb,
  p_merchant_slug text,
  p_token text,
  p_session_id text,
  p_payer_email text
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
    OR v_version <> 'pay-for-me-cd:v1'
    OR v_scope <> 'pay_for_me_credit_direct_session'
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
    || E'\n' || pg_catalog.lower(pg_catalog.btrim(COALESCE(p_merchant_slug, '')))
    || E'\n' || pg_catalog.btrim(COALESCE(p_token, ''))
    || E'\n' || pg_catalog.btrim(COALESCE(p_session_id, ''))
    || E'\n' || pg_catalog.lower(pg_catalog.btrim(COALESCE(p_payer_email, '')))
    || E'\n' || v_issued_at;

  v_expected_signature := pg_catalog.encode(
    extensions.hmac(v_canonical, v_secret, 'sha256'),
    'hex'
  );

  RETURN extensions.digest(v_signature, 'sha256') =
    extensions.digest(v_expected_signature, 'sha256');
END;
$$;

REVOKE ALL ON FUNCTION private.pay_for_me_credit_direct_proof_valid(
  jsonb, text, text, text, text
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
  v_settings record;
  v_merchant_subaccount text;
  v_net_payable numeric;
  v_is_ngn boolean;
  v_has_payer_rail boolean;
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

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_order_payment:' || p_order_id::text, 0)
  );

  SELECT
    o.id,
    o.merchant_id,
    o.customer_id,
    o.customer_name,
    o.currency,
    o.total,
    o.amount_paid,
    o.wallet_amount_used,
    o.payment_method,
    o.payment_status,
    o.shipping_status,
    o.cancelled_at,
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

  -- Idempotent replay returns the persisted link while it is still active and
  -- unpaid (even after the 10-minute creation window or an Oxygen claim), but
  -- never re-emits expired, cancelled, or settled links as live share URLs.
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
    IF v_existing.expires_at <= pg_catalog.now()
       OR v_order.cancelled_at IS NOT NULL
       OR pg_catalog.lower(COALESCE(v_order.shipping_status, '')) IN ('cancelled', 'canceled')
       OR pg_catalog.lower(COALESCE(v_order.payment_status, 'unpaid')) IN (
         'paid',
         'bnpl_approved',
         'refunded',
         'cancelled',
         'canceled',
         'failed',
         'abandoned',
         'expired',
         'declined',
         'reversed'
       ) THEN
      RETURN;
    END IF;
    token := v_existing.token;
    expires_at := v_existing.expires_at;
    requester_display_name := v_existing.requester_display_name;
    payer_name := v_existing.payer_name;
    note := v_existing.note;
    RETURN NEXT;
    RETURN;
  END IF;

  IF v_order.cancelled_at IS NOT NULL
     OR pg_catalog.lower(COALESCE(v_order.shipping_status, '')) IN ('cancelled', 'canceled')
     OR pg_catalog.lower(COALESCE(v_order.payment_status, 'unpaid')) NOT IN ('unpaid', 'pending')
     OR v_order.created_at < pg_catalog.now() - INTERVAL '10 minutes' THEN
    RETURN;
  END IF;

  -- Allow an idempotent checkout replay that switched from another untouched
  -- payment method to Pay for Me within the 10-minute creation window, while
  -- rejecting orders that already started another payment rail.
  IF pg_catalog.lower(pg_catalog.btrim(COALESCE(v_order.payment_method, ''))) <> 'payforme' THEN
    IF pg_catalog.lower(pg_catalog.btrim(COALESCE(v_order.payment_method, ''))) IN ('oxygen', 'credit_direct')
       OR EXISTS (
         SELECT 1
         FROM public.transactions t
         WHERE t.order_id = v_order.id
           AND t.transaction_type = 'payment'
           AND t.status IN ('pending', 'completed')
       )
       OR EXISTS (
         SELECT 1
         FROM public.order_payment_accounts opa
         WHERE opa.order_id = v_order.id
       )
       OR EXISTS (
         SELECT 1
         FROM public.oxygen_workflows w
         WHERE w.order_id = v_order.id
       )
       OR EXISTS (
         SELECT 1
         FROM public.credit_direct_checkout_tokens cd
         WHERE cd.order_id = v_order.id
           AND cd.consumed_at IS NOT NULL
       ) THEN
      RAISE EXCEPTION 'order_payment_rail_locked';
    END IF;

    UPDATE public.orders
    SET
      payment_method = 'payforme',
      updated_at = pg_catalog.now()
    WHERE id = v_order.id;

    UPDATE public.commerce_cart_checkout_sessions
    SET result = pg_catalog.jsonb_set(
      result,
      '{order,payment_method}',
      '"payforme"'::jsonb,
      false
    )
    WHERE order_id = v_order.id
      AND result IS NOT NULL
      AND result ? 'order';
  END IF;

  -- Ensure at least one downstream payer rail is configured and eligible for
  -- this order's currency and net payable before creating a shareable link.
  v_net_payable := GREATEST(
    COALESCE(
      private.credit_direct_net_payable(
        v_order.id,
        v_order.merchant_id,
        v_order.total,
        v_order.amount_paid,
        v_order.wallet_amount_used,
        v_order.payment_status
      ),
      0
    ),
    0
  );
  v_has_payer_rail := private.pay_for_me_merchant_has_eligible_rail(
    v_order.merchant_id,
    v_order.currency,
    v_net_payable,
    private.pay_for_me_has_active_local_credit(
      v_order.id,
      v_order.merchant_id,
      v_order.wallet_amount_used
    ),
    pg_catalog.round(
      COALESCE(private.gigl_order_remaining_retained_shipping(v_order.id, v_order.merchant_id), 0) * 100
    )::bigint
  );
  IF NOT v_has_payer_rail THEN
    RAISE EXCEPTION 'pay_for_me_no_available_rail' USING ERRCODE = '22023';
  END IF;

  v_display_name := private.format_pay_for_me_display_name(v_order.customer_name);
  v_payer_name := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_payer_name, '')), 100), '');
  v_payer_email := NULLIF(pg_catalog.lower(pg_catalog.left(pg_catalog.btrim(COALESCE(p_payer_email, '')), 254)), '');
  v_note := NULLIF(pg_catalog.left(pg_catalog.btrim(COALESCE(p_note, '')), 300), '');
  v_token := 'pfm_' || pg_catalog.encode(extensions.gen_random_bytes(16), 'hex');
  -- Align link expiry with mark_abandoned_orders(72) so recipients never see a
  -- nominally unexpired link whose unpaid order has already been cancelled.
  v_expires_at := v_order.created_at + INTERVAL '72 hours';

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
  pending_crypto_payment jsonb,
  has_pending_juicyway_session boolean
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
      OR pg_catalog.lower(COALESCE(o.payment_status, '')) IN (
        'cancelled', 'canceled', 'refunded', 'failed', 'abandoned', 'expired', 'declined', 'reversed'
      )
    ) AS is_cancelled,
    EXISTS (
      SELECT 1
      FROM public.transactions t
      WHERE t.order_id = o.id
        AND t.transaction_type = 'payment'
        AND t.status IN ('pending', 'completed')
    ) AS has_gateway_attempt,
    private.pay_for_me_has_active_local_credit(
      o.id,
      o.merchant_id,
      o.wallet_amount_used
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
      ORDER BY opa.assigned_at DESC NULLS LAST, opa.created_at DESC NULLS LAST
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
    ) AS pending_crypto_payment,
    EXISTS (
      SELECT 1
      FROM public.transactions t
      WHERE t.order_id = o.id
        AND t.transaction_type = 'payment'
        AND t.gateway = 'juicyway'
        AND t.status = 'pending'
        AND NULLIF(pg_catalog.btrim(COALESCE(t.metadata->>'crypto_address', '')), '') IS NULL
        AND NULLIF(pg_catalog.btrim(COALESCE(t.metadata->>'session_id', '')), '') IS NOT NULL
    ) AS has_pending_juicyway_session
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
-- Proof-bound via Vault HMAC so direct anon/authenticated PostgREST callers
-- cannot read merchant paystack_subaccount_code or pending checkout URLs.
CREATE OR REPLACE FUNCTION private.pay_for_me_context_proof_valid(
  p_proof jsonb,
  p_merchant_slug text,
  p_token text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_secret text;
  v_version text := COALESCE(p_proof->>'version', '');
  v_scope text := COALESCE(p_proof->>'scope', '');
  v_issued_at text := COALESCE(p_proof->>'issued_at', '');
  v_signature text := COALESCE(p_proof->>'signature', '');
  v_issued_at_ts timestamptz;
  v_canonical text;
  v_expected_signature text;
BEGIN
  IF pg_catalog.to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
    EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = $1 LIMIT 1'
      INTO v_secret
      USING 'service_role_key';
  END IF;

  IF p_proof IS NULL
     OR v_secret IS NULL
     OR v_version <> 'pay-for-me-context:v1'
     OR v_scope <> 'pay_for_me_payment_context'
     OR v_signature !~ '^[0-9a-f]{64}$'
     OR v_issued_at = '' THEN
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

  v_canonical := v_version || E'\n' || v_scope
    || E'\n' || pg_catalog.lower(pg_catalog.btrim(COALESCE(p_merchant_slug, '')))
    || E'\n' || pg_catalog.btrim(COALESCE(p_token, ''))
    || E'\n' || v_issued_at;

  v_expected_signature := pg_catalog.encode(
    extensions.hmac(v_canonical, v_secret, 'sha256'),
    'hex'
  );

  RETURN extensions.digest(v_signature, 'sha256') =
    extensions.digest(v_expected_signature, 'sha256');
END;
$$;

REVOKE ALL ON FUNCTION private.pay_for_me_context_proof_valid(jsonb, text, text)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_pay_for_me_payment_context(
  p_merchant_slug text,
  p_token text,
  p_server_proof jsonb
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
  has_gateway_attempt boolean,
  paystack_enabled boolean,
  korapay_enabled boolean,
  wallet_paystack_dva_enabled boolean,
  juicyway_enabled boolean,
  preferred_local_gateway text,
  preferred_international_gateway text,
  existing_dva jsonb,
  pending_crypto_payment jsonb,
  pending_checkout_attempt jsonb,
  pending_juicyway_session jsonb,
  items jsonb,
  has_dva_provisioning_fence boolean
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

  IF NOT private.pay_for_me_context_proof_valid(p_server_proof, v_slug, v_token) THEN
    RAISE EXCEPTION 'invalid_server_proof' USING ERRCODE = '42501';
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
      OR pg_catalog.lower(COALESCE(o.payment_status, '')) IN (
        'cancelled', 'canceled', 'refunded', 'failed', 'abandoned', 'expired', 'declined', 'reversed'
      )
    ) AS is_cancelled,
    (l.claimed_for_oxygen_at IS NOT NULL) AS oxygen_claimed,
    EXISTS (
      SELECT 1
      FROM public.transactions t
      WHERE t.order_id = o.id
        AND t.transaction_type = 'payment'
        AND t.status IN ('pending', 'completed')
    ) AS has_gateway_attempt,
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
      ORDER BY opa.assigned_at DESC NULLS LAST, opa.created_at DESC NULLS LAST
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
    (
      SELECT pg_catalog.jsonb_build_object(
        'gateway', t.gateway,
        'reference', t.gateway_reference,
        'authorization_url', t.metadata->>'pay_for_me_authorization_url',
        'created_at', t.created_at
      )
      FROM public.transactions t
      WHERE t.order_id = o.id
        AND t.transaction_type = 'payment'
        AND t.gateway IN ('paystack', 'korapay')
        AND t.status = 'pending'
      ORDER BY t.created_at DESC
      LIMIT 1
    ) AS pending_checkout_attempt,
    (
      SELECT pg_catalog.jsonb_build_object(
        'reference', t.gateway_reference,
        'session_id', t.metadata->>'session_id',
        'chain', COALESCE(NULLIF(t.metadata->>'crypto_chain', ''), 'TRX'),
        'currency', COALESCE(NULLIF(t.metadata->>'crypto_currency', ''), 'USDT'),
        'expected_session_amount', t.metadata->>'juicyway_expected_amount',
        'expected_session_currency', COALESCE(NULLIF(t.metadata->>'juicyway_expected_currency', ''), COALESCE(NULLIF(t.metadata->>'crypto_currency', ''), 'USDT')),
        'conversion_rate', t.metadata->>'juicyway_fx_rate',
        'platform_fee', COALESCE(t.platform_fee, 0),
        'merchant_amount', COALESCE(t.merchant_amount, t.amount)
      )
      FROM public.transactions t
      WHERE t.order_id = o.id
        AND t.transaction_type = 'payment'
        AND t.gateway = 'juicyway'
        AND t.status = 'pending'
        AND NULLIF(pg_catalog.btrim(COALESCE(t.metadata->>'crypto_address', '')), '') IS NULL
        AND NULLIF(pg_catalog.btrim(COALESCE(t.metadata->>'session_id', '')), '') IS NOT NULL
      ORDER BY t.created_at DESC
      LIMIT 1
    ) AS pending_juicyway_session,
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
    ) AS items,
    (
      l.dva_provisioning_started_at IS NOT NULL
      OR COALESCE(l.dva_provisioning_indeterminate, false)
    ) AS has_dva_provisioning_fence
  FROM public.pay_for_me_links l
  JOIN public.orders o ON o.id = l.order_id
  JOIN public.merchants m ON m.id = l.merchant_id
  LEFT JOIN public.merchant_feature_settings s ON s.merchant_id = m.id
  WHERE l.token = v_token
    AND pg_catalog.lower(m.slug) = v_slug
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.get_pay_for_me_payment_context(text, text, jsonb)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_pay_for_me_payment_context(text, text, jsonb)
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
  v_existing_status text;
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

  SELECT l.id, l.order_id, l.merchant_id, l.expires_at, l.claimed_for_oxygen_at, l.dva_provisioning_started_at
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

  -- Re-read and lock the link row under the order payment lock so concurrent
  -- Oxygen claims and DVA provisioning leases serialize cleanly.
  SELECT l.id, l.order_id, l.merchant_id, l.expires_at, l.claimed_for_oxygen_at, l.dva_provisioning_started_at, l.dva_provisioning_indeterminate
  INTO v_link
  FROM public.pay_for_me_links l
  WHERE l.id = v_link.id
  FOR UPDATE;

  IF v_link.expires_at <= pg_catalog.now() THEN
    RAISE EXCEPTION 'pay_for_me_expired';
  END IF;

  IF v_order.cancelled_at IS NOT NULL
     OR pg_catalog.lower(COALESCE(v_order.shipping_status, '')) IN ('cancelled', 'canceled')
     OR pg_catalog.lower(COALESCE(v_order.payment_status, 'unpaid')) IN (
       'paid',
       'bnpl_approved',
       'refunded',
       'cancelled',
       'canceled',
       'failed',
       'abandoned',
       'expired',
       'declined',
       'reversed'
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

  -- Block any new payment rail while an active DVA provisioning lease, a live
  -- bank-transfer DVA, or a pending crypto deposit address exists on this order;
  -- also reject starting a Juicyway crypto session while any card payment is pending.
  IF (
    v_link.dva_provisioning_started_at IS NOT NULL
    OR v_link.dva_provisioning_indeterminate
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
  ) OR EXISTS (
    SELECT 1
    FROM public.transactions t
    WHERE t.order_id = v_order.id
      AND t.transaction_type = 'payment'
      AND t.gateway = 'juicyway'
      AND t.status = 'pending'
      AND t.gateway_reference IS DISTINCT FROM v_reference
      AND NULLIF(pg_catalog.btrim(COALESCE(t.metadata->>'crypto_address', '')), '') IS NOT NULL
  ) OR (
    v_gateway = 'juicyway'
    AND EXISTS (
      SELECT 1
      FROM public.transactions t
      WHERE t.order_id = v_order.id
        AND t.transaction_type = 'payment'
        AND t.status IN ('pending', 'completed')
        AND t.gateway_reference IS DISTINCT FROM v_reference
    )
  ) THEN
    RAISE EXCEPTION 'transfer_instructions_active';
  END IF;

  -- Reject parallel card/gateway checkout sessions while another pending or
  -- completed payment transaction already exists for this order so two
  -- recipients cannot concurrently pay two live provider sessions.
  IF EXISTS (
    SELECT 1
    FROM public.transactions t
    WHERE t.order_id = v_order.id
      AND t.transaction_type = 'payment'
      AND t.status IN ('pending', 'completed')
      AND t.gateway_reference IS DISTINCT FROM v_reference
  ) THEN
    RAISE EXCEPTION 'payment_attempt_in_progress';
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

  SELECT t.id, t.order_id, t.merchant_id, t.status
  INTO v_existing_id, v_existing_order_id, v_existing_merchant_id, v_existing_status
  FROM public.transactions t
  WHERE t.gateway_reference = v_reference
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    IF v_existing_order_id IS DISTINCT FROM v_order.id
       OR v_existing_merchant_id IS DISTINCT FROM v_order.merchant_id THEN
      RAISE EXCEPTION 'reference_in_use';
    END IF;
    -- Fence slow/retried initializers: if this reservation was already retired
    -- to a terminal non-paid status, reject final persistence instead of
    -- returning the retired row ID and allowing a live checkout URL to leak.
    IF v_existing_status IN ('failed', 'abandoned', 'reversed', 'cancelled', 'expired') THEN
      RAISE EXCEPTION 'payment_attempt_in_progress';
    END IF;
    IF v_gateway = 'juicyway'
       AND v_existing_status = 'pending'
       AND (
         NULLIF(pg_catalog.btrim(COALESCE(p_metadata->>'crypto_address', '')), '') IS NOT NULL
         OR p_metadata ? 'juicyway_expected_amount'
         OR p_metadata ? 'juicyway_expected_currency'
       ) THEN
      UPDATE public.transactions
      SET
        metadata = COALESCE(metadata, '{}'::jsonb) || (
          pg_catalog.jsonb_strip_nulls(COALESCE(p_metadata, '{}'::jsonb))
          - CASE
              WHEN NULLIF(pg_catalog.btrim(COALESCE(p_metadata->>'crypto_address', '')), '') IS NULL
                THEN 'crypto_address'
              ELSE ''
            END
        ),
        updated_at = pg_catalog.now()
      WHERE id = v_existing_id;
    ELSIF v_gateway IN ('paystack', 'korapay')
       AND v_existing_status = 'pending'
       AND NULLIF(pg_catalog.btrim(COALESCE(p_metadata->>'pay_for_me_authorization_url', '')), '') IS NOT NULL THEN
      UPDATE public.transactions
      SET
        metadata = COALESCE(metadata, '{}'::jsonb) || pg_catalog.jsonb_strip_nulls(
          pg_catalog.jsonb_build_object(
            'pay_for_me_authorization_url',
            pg_catalog.btrim(p_metadata->>'pay_for_me_authorization_url')
          )
        ),
        updated_at = pg_catalog.now()
      WHERE id = v_existing_id;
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

-- 5a. Order-level DVA provisioning fence so concurrent or timed-out Pay-for-Me
-- requests never create duplicate live Paystack virtual accounts for an order.
CREATE OR REPLACE FUNCTION public.claim_pay_for_me_dva_provisioning(
  p_merchant_slug text,
  p_token text,
  p_claim_id uuid,
  p_release boolean,
  p_proof jsonb,
  p_customer_code text DEFAULT NULL,
  p_payer_email text DEFAULT NULL,
  p_mark_indeterminate boolean DEFAULT false,
  p_clear_indeterminate boolean DEFAULT false
)
RETURNS TABLE (
  status text,
  account_number text,
  bank_name text,
  account_name text,
  expires_at timestamptz,
  customer_code text,
  payer_email text,
  started_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_slug text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_merchant_slug, '')));
  v_token text := pg_catalog.btrim(COALESCE(p_token, ''));
  v_customer_code text := NULLIF(pg_catalog.btrim(COALESCE(p_customer_code, '')), '');
  v_payer_email text := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_payer_email, ''))), '');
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

  SELECT l.order_id
  INTO v_link
  FROM public.pay_for_me_links l
  JOIN public.merchants m ON m.id = l.merchant_id
  WHERE l.token = v_token
    AND pg_catalog.lower(m.slug) = v_slug
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'pay_for_me_not_found';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_order_payment:' || v_link.order_id::text, 0)
  );

  SELECT
    l.id,
    l.order_id,
    l.expires_at,
    l.claimed_for_oxygen_at,
    l.dva_provisioning_started_at,
    l.dva_provisioning_claim_id,
    l.dva_provisioning_customer_code,
    l.dva_provisioning_payer_email,
    l.dva_provisioning_indeterminate,
    o.payment_method,
    o.payment_status,
    o.shipping_status,
    o.cancelled_at,
    o.currency
  INTO v_link
  FROM public.orders o
  JOIN public.pay_for_me_links l ON l.order_id = o.id
  JOIN public.merchants m ON m.id = l.merchant_id
  WHERE l.token = v_token
    AND pg_catalog.lower(m.slug) = v_slug
  LIMIT 1
  FOR UPDATE OF o, l;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'pay_for_me_not_found';
  END IF;

  IF COALESCE(p_mark_indeterminate, false) THEN
    UPDATE public.pay_for_me_links l
    SET
      dva_provisioning_indeterminate = true,
      dva_provisioning_customer_code = COALESCE(v_customer_code, l.dva_provisioning_customer_code),
      dva_provisioning_payer_email = COALESCE(v_payer_email, l.dva_provisioning_payer_email),
      updated_at = pg_catalog.now()
    WHERE l.id = v_link.id
      AND l.dva_provisioning_claim_id = p_claim_id;

    status := 'indeterminate';
    customer_code := COALESCE(v_customer_code, v_link.dva_provisioning_customer_code);
    payer_email := COALESCE(v_payer_email, v_link.dva_provisioning_payer_email);
    started_at := v_link.dva_provisioning_started_at;
    RETURN NEXT;
    RETURN;
  END IF;

  IF COALESCE(p_release, false) AND COALESCE(p_clear_indeterminate, false) THEN
    -- Public automatic clearing is permitted ONLY when customer_code was never
    -- persisted (proving POST /dedicated_account was never dispatched) and the
    -- 2-minute settle window has elapsed. Once POST /dedicated_account was
    -- dispatched, the fence stays locked until Paystack returns the DVA or a
    -- merchant operator calls resolve_indeterminate_pay_for_me_dva(order_id).
    IF v_link.dva_provisioning_indeterminate
       AND v_link.dva_provisioning_customer_code IS NULL
       AND v_link.dva_provisioning_started_at IS NOT NULL
       AND v_link.dva_provisioning_started_at <= pg_catalog.now() - INTERVAL '2 minutes'
       AND NOT EXISTS (
         SELECT 1
         FROM public.order_payment_accounts opa
         WHERE opa.order_id = v_link.order_id
           AND opa.provider = 'paystack'
           AND COALESCE(
             opa.expires_at,
             opa.assigned_at + INTERVAL '90 minutes',
             opa.created_at + INTERVAL '90 minutes'
           ) > pg_catalog.now()
       ) THEN
      UPDATE public.pay_for_me_links l
      SET
        dva_provisioning_started_at = NULL,
        dva_provisioning_claim_id = NULL,
        dva_provisioning_customer_code = NULL,
        dva_provisioning_payer_email = NULL,
        dva_provisioning_indeterminate = false,
        updated_at = pg_catalog.now()
      WHERE l.id = v_link.id;

      status := 'cleared';
      RETURN NEXT;
      RETURN;
    END IF;

    status := 'indeterminate';
    customer_code := v_link.dva_provisioning_customer_code;
    payer_email := v_link.dva_provisioning_payer_email;
    started_at := v_link.dva_provisioning_started_at;
    RETURN NEXT;
    RETURN;
  END IF;

  IF COALESCE(p_release, false) THEN
    UPDATE public.pay_for_me_links l
    SET
      dva_provisioning_started_at = NULL,
      dva_provisioning_claim_id = NULL,
      dva_provisioning_customer_code = NULL,
      dva_provisioning_payer_email = NULL,
      dva_provisioning_indeterminate = false,
      updated_at = pg_catalog.now()
    WHERE l.id = v_link.id
      AND l.dva_provisioning_claim_id = p_claim_id
      AND NOT l.dva_provisioning_indeterminate;

    status := 'released';
    RETURN NEXT;
    RETURN;
  END IF;

  IF v_link.payment_method IS DISTINCT FROM 'payforme'
     OR v_link.claimed_for_oxygen_at IS NOT NULL
     OR v_link.cancelled_at IS NOT NULL
     OR pg_catalog.lower(COALESCE(v_link.shipping_status, '')) IN ('cancelled', 'canceled', 'refunded')
     OR pg_catalog.lower(COALESCE(v_link.payment_status, 'unpaid')) IN (
       'paid', 'cancelled', 'canceled', 'refunded', 'failed', 'abandoned', 'expired', 'declined', 'reversed', 'bnpl_pending', 'bnpl_approved'
     )
     OR COALESCE(NULLIF(pg_catalog.upper(pg_catalog.btrim(v_link.currency)), ''), 'NGN') <> 'NGN'
     OR EXISTS (
       SELECT 1
       FROM public.transactions t
       WHERE t.order_id = v_link.order_id
         AND t.transaction_type = 'payment'
         AND t.status IN ('pending', 'completed')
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

  -- Never expire an in-flight or indeterminate DVA provisioning attempt into a
  -- fresh claim that could dispatch a second POST /dedicated_account. Once
  -- started, only the original claim may update its customer_code before
  -- dispatch (and only before link expiry); any later caller must reconcile
  -- read-only via Paystack even if the share link has since expired.
  IF v_link.dva_provisioning_started_at IS NOT NULL
     OR v_link.dva_provisioning_indeterminate THEN
    IF NOT v_link.dva_provisioning_indeterminate
       AND v_link.dva_provisioning_claim_id = p_claim_id THEN
      IF v_link.expires_at <= pg_catalog.now() THEN
        status := 'ineligible';
        RETURN NEXT;
        RETURN;
      END IF;

      UPDATE public.pay_for_me_links l
      SET
        dva_provisioning_customer_code = COALESCE(v_customer_code, l.dva_provisioning_customer_code),
        dva_provisioning_payer_email = COALESCE(v_payer_email, l.dva_provisioning_payer_email),
        updated_at = pg_catalog.now()
      WHERE l.id = v_link.id;

      status := 'claimed';
      customer_code := COALESCE(v_customer_code, v_link.dva_provisioning_customer_code);
      payer_email := COALESCE(v_payer_email, v_link.dva_provisioning_payer_email);
      RETURN NEXT;
      RETURN;
    END IF;

    IF NOT v_link.dva_provisioning_indeterminate
       AND v_link.dva_provisioning_started_at > pg_catalog.now() - INTERVAL '90 seconds' THEN
      status := 'in_progress';
      RETURN NEXT;
      RETURN;
    END IF;

    IF NOT v_link.dva_provisioning_indeterminate THEN
      UPDATE public.pay_for_me_links l
      SET
        dva_provisioning_indeterminate = true,
        updated_at = pg_catalog.now()
      WHERE l.id = v_link.id;
    END IF;

    status := 'indeterminate';
    customer_code := v_link.dva_provisioning_customer_code;
    payer_email := v_link.dva_provisioning_payer_email;
    started_at := v_link.dva_provisioning_started_at;
    RETURN NEXT;
    RETURN;
  END IF;

  -- Reject brand-new DVA provisioning once the share link has expired.
  IF v_link.expires_at <= pg_catalog.now() THEN
    status := 'ineligible';
    RETURN NEXT;
    RETURN;
  END IF;

  UPDATE public.pay_for_me_links l
  SET
    dva_provisioning_started_at = pg_catalog.now(),
    dva_provisioning_claim_id = p_claim_id,
    dva_provisioning_customer_code = v_customer_code,
    dva_provisioning_payer_email = v_payer_email,
    dva_provisioning_indeterminate = false,
    updated_at = pg_catalog.now()
  WHERE l.id = v_link.id;

  status := 'claimed';
  customer_code := v_customer_code;
  payer_email := v_payer_email;
  started_at := pg_catalog.now();
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_pay_for_me_dva_provisioning(
  text, text, uuid, boolean, jsonb, text, text, boolean, boolean
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_pay_for_me_dva_provisioning(
  text, text, uuid, boolean, jsonb, text, text, boolean, boolean
) TO anon, authenticated;

-- 5a-ii. Merchant/operator recovery RPC to retire an indeterminate DVA fence
-- after confirming in Paystack that no virtual account was created.
CREATE OR REPLACE FUNCTION public.resolve_indeterminate_pay_for_me_dva(
  p_order_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_auth_role text := COALESCE(auth.role(), '');
  v_link record;
BEGIN
  IF v_auth_role IS DISTINCT FROM 'service_role' AND v_user_id IS NULL THEN
    RAISE EXCEPTION 'authentication_required' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'pay_for_me_not_found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_order_payment:' || p_order_id::text, 0)
  );

  SELECT l.id, l.order_id, l.merchant_id, l.dva_provisioning_indeterminate
  INTO v_link
  FROM public.pay_for_me_links l
  JOIN public.merchants m ON m.id = l.merchant_id
  WHERE l.order_id = p_order_id
    AND (
      v_auth_role = 'service_role'
      OR m.user_id = v_user_id
      OR COALESCE(
        public.check_staff_permission(v_user_id, l.merchant_id, 'orders', 'edit'),
        false
      )
    )
  LIMIT 1
  FOR UPDATE OF l;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'pay_for_me_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT v_link.dva_provisioning_indeterminate THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.order_payment_accounts opa
    WHERE opa.order_id = v_link.order_id
      AND opa.provider = 'paystack'
      AND COALESCE(
        opa.expires_at,
        opa.assigned_at + INTERVAL '90 minutes',
        opa.created_at + INTERVAL '90 minutes'
      ) > pg_catalog.now()
  ) THEN
    RETURN false;
  END IF;

  UPDATE public.pay_for_me_links
  SET
    dva_provisioning_started_at = NULL,
    dva_provisioning_claim_id = NULL,
    dva_provisioning_customer_code = NULL,
    dva_provisioning_payer_email = NULL,
    dva_provisioning_indeterminate = false,
    updated_at = pg_catalog.now()
  WHERE id = v_link.id;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_indeterminate_pay_for_me_dva(uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_indeterminate_pay_for_me_dva(uuid)
  TO authenticated, service_role;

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
  v_has_dva_fence boolean := false;
  v_existing_account text;
  v_result text;
BEGIN
  IF v_slug = '' OR v_token = '' OR v_token !~ '^[A-Za-z0-9_-]{24,128}$' THEN
    RAISE EXCEPTION 'pay_for_me_not_found';
  END IF;

  SELECT l.order_id
  INTO v_link
  FROM public.pay_for_me_links l
  JOIN public.merchants m ON m.id = l.merchant_id
  WHERE l.token = v_token
    AND pg_catalog.lower(m.slug) = v_slug
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'pay_for_me_not_found';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_order_payment:' || v_link.order_id::text, 0)
  );

  SELECT
    l.id,
    l.order_id,
    l.expires_at,
    l.claimed_for_oxygen_at,
    l.dva_provisioning_started_at,
    l.dva_provisioning_indeterminate,
    o.payment_method,
    o.payment_status,
    o.shipping_status,
    o.cancelled_at,
    o.currency
  INTO v_link
  FROM public.orders o
  JOIN public.pay_for_me_links l ON l.order_id = o.id
  JOIN public.merchants m ON m.id = l.merchant_id
  WHERE l.token = v_token
    AND pg_catalog.lower(m.slug) = v_slug
  LIMIT 1
  FOR UPDATE OF o, l;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'pay_for_me_not_found';
  END IF;

  v_has_dva_fence := (
    v_link.dva_provisioning_started_at IS NOT NULL
    OR COALESCE(v_link.dva_provisioning_indeterminate, false)
  );

  IF (v_link.expires_at <= pg_catalog.now() AND NOT v_has_dva_fence)
     OR v_link.payment_method IS DISTINCT FROM 'payforme'
     OR v_link.claimed_for_oxygen_at IS NOT NULL
     OR v_link.cancelled_at IS NOT NULL
     OR pg_catalog.lower(COALESCE(v_link.shipping_status, '')) IN ('cancelled', 'canceled', 'refunded')
     OR pg_catalog.lower(COALESCE(v_link.payment_status, 'unpaid')) IN (
       'paid', 'cancelled', 'canceled', 'refunded', 'failed', 'abandoned', 'expired', 'declined', 'reversed', 'bnpl_pending', 'bnpl_approved'
     )
     OR COALESCE(NULLIF(pg_catalog.upper(pg_catalog.btrim(v_link.currency)), ''), 'NGN') <> 'NGN'
     OR EXISTS (
       SELECT 1
       FROM public.transactions t
       WHERE t.order_id = v_link.order_id
         AND t.transaction_type = 'payment'
         AND t.status IN ('pending', 'completed')
     ) THEN
    UPDATE public.pay_for_me_links l
    SET
      dva_provisioning_started_at = NULL,
      dva_provisioning_claim_id = NULL,
      dva_provisioning_customer_code = NULL,
      dva_provisioning_payer_email = NULL,
      dva_provisioning_indeterminate = false,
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

  -- Never persist a second distinct DVA for the same order while an unexpired
  -- Paystack DVA exists (expired assignments remain in history for late webhooks).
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
      dva_provisioning_customer_code = NULL,
      dva_provisioning_payer_email = NULL,
      dva_provisioning_indeterminate = false,
      updated_at = pg_catalog.now()
    WHERE l.id = v_link.id;
    RETURN 'existing_other';
  END IF;

  PERFORM pg_catalog.set_config('baci.paystack_dva_reservation_verified', 'on', true);
  PERFORM pg_catalog.set_config(
    'baci.paystack_dva_assignment_email',
    pg_catalog.lower(pg_catalog.btrim(COALESCE(p_payer_email, ''))),
    true
  );

  v_result := public.reserve_paystack_order_payment_account(
    v_link.order_id,
    p_account_number,
    p_bank_name,
    p_account_name,
    p_assigned_at,
    p_expires_at
  );

  PERFORM pg_catalog.set_config('baci.paystack_dva_assignment_email', '', true);
  PERFORM pg_catalog.set_config('baci.paystack_dva_reservation_verified', '', true);

  UPDATE public.pay_for_me_links l
  SET
    dva_provisioning_started_at = NULL,
    dva_provisioning_claim_id = NULL,
    dva_provisioning_customer_code = NULL,
    dva_provisioning_payer_email = NULL,
    dva_provisioning_indeterminate = false,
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
     AND t.transaction_type = 'payment'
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

-- 7b. Retire a pending Pay-for-Me transaction when server-side gateway verify
-- confirms a terminal failed/abandoned/reversed status (HMAC proof required).
CREATE OR REPLACE FUNCTION public.mark_pay_for_me_payment_failed(
  p_token text,
  p_gateway_reference text,
  p_terminal_status text,
  p_proof jsonb
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_token text := pg_catalog.btrim(COALESCE(p_token, ''));
  v_ref text := pg_catalog.btrim(COALESCE(p_gateway_reference, ''));
  v_terminal text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_terminal_status, '')));
  v_tx record;
BEGIN
  IF v_token = ''
     OR v_ref = ''
     OR v_terminal NOT IN ('failed', 'abandoned', 'reversed') THEN
    RETURN false;
  END IF;

  IF NOT private.pay_for_me_fail_proof_valid(
    p_proof,
    v_token,
    v_ref,
    v_terminal
  ) THEN
    RAISE EXCEPTION 'invalid_fail_proof' USING ERRCODE = '42501';
  END IF;

  SELECT t.id, t.order_id
  INTO v_tx
  FROM public.pay_for_me_links l
  JOIN public.transactions t ON t.order_id = l.order_id
  WHERE l.token = v_token
    AND t.gateway_reference = v_ref
    AND t.transaction_type = 'payment'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_order_payment:' || v_tx.order_id::text, 0)
  );

  SELECT
    t.id,
    t.status,
    t.metadata,
    o.payment_status
  INTO v_tx
  FROM public.transactions t
  JOIN public.orders o ON o.id = t.order_id
  WHERE t.id = v_tx.id
  FOR UPDATE OF t, o;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_tx.status = 'failed' THEN
    RETURN true;
  END IF;

  IF v_tx.status <> 'pending'
     OR COALESCE(v_tx.metadata->>'guest_provider_confirmed', 'false') = 'true'
     OR pg_catalog.lower(COALESCE(v_tx.payment_status, 'unpaid')) IN ('paid', 'bnpl_approved') THEN
    RETURN false;
  END IF;

  UPDATE public.transactions
  SET
    status = 'failed',
    metadata = COALESCE(metadata, '{}'::jsonb) || pg_catalog.jsonb_build_object(
      'provider_terminal_status', v_terminal,
      'failed_verified_at', pg_catalog.now()
    ),
    updated_at = pg_catalog.now()
  WHERE id = v_tx.id;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_pay_for_me_payment_failed(text, text, text, jsonb)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mark_pay_for_me_payment_failed(text, text, text, jsonb)
  TO anon, authenticated;

-- 8. Single-use Credit Direct capability token issuer (with deterministic
-- same-session resume) bound to pay_for_me_links.token and a short-lived server
-- HMAC proof. Atomically activates set_credit_direct_session inside the same
-- order-payment lock so no full-payment rail can interleave and no raw
-- checkout_token is exposed to anon callers.
CREATE OR REPLACE FUNCTION public.issue_pay_for_me_credit_direct_token(
  p_merchant_slug text,
  p_token text,
  p_session_id text,
  p_payer_email text DEFAULT NULL,
  p_server_proof jsonb DEFAULT NULL
)
RETURNS TABLE (
  order_id uuid,
  merchant_id uuid,
  checkout_token text,
  signed_amount numeric,
  expires_at timestamptz,
  resumed boolean,
  active_session_id text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_slug text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_merchant_slug, '')));
  v_link_token text := pg_catalog.btrim(COALESCE(p_token, ''));
  v_session_id text := NULLIF(pg_catalog.btrim(COALESCE(p_session_id, '')), '');
  v_payer_email text := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_payer_email, ''))), '');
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

  IF NOT private.pay_for_me_credit_direct_proof_valid(
    p_server_proof,
    v_slug,
    v_link_token,
    v_session_id,
    COALESCE(v_payer_email, '')
  ) THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT l.id, l.order_id, l.merchant_id
  INTO v_link
  FROM public.pay_for_me_links l
  JOIN public.merchants m ON m.id = l.merchant_id
  WHERE l.token = v_link_token
    AND pg_catalog.lower(m.slug) = v_slug
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found';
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

  SELECT
    l.id,
    l.order_id,
    l.merchant_id,
    l.expires_at,
    l.claimed_for_oxygen_at,
    l.dva_provisioning_started_at,
    l.dva_provisioning_indeterminate,
    l.credit_direct_session_id,
    l.credit_direct_signed_amount,
    l.credit_direct_payer_email
  INTO v_link
  FROM public.pay_for_me_links l
  WHERE l.id = v_link.id
  FOR UPDATE;

  IF v_link.expires_at <= pg_catalog.now() THEN
    RAISE EXCEPTION 'order_not_payable';
  END IF;

  IF v_link.claimed_for_oxygen_at IS NOT NULL
     OR v_link.dva_provisioning_started_at IS NOT NULL
     OR v_link.dva_provisioning_indeterminate THEN
    RAISE EXCEPTION 'order_not_payable';
  END IF;

  -- Reciprocal mutual exclusion with gateway payments and Paystack DVAs.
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

  IF v_order.cancelled_at IS NOT NULL
     OR pg_catalog.lower(COALESCE(v_order.shipping_status, '')) IN ('cancelled', 'canceled')
     OR v_order.payment_status IS NULL
     OR v_order.payment_status NOT IN ('unpaid', 'pending', 'partially_paid', 'bnpl_pending') THEN
    RAISE EXCEPTION 'order_not_payable';
  END IF;

  -- Resume the existing active Credit Direct session deterministically without
  -- issuing a second session or superseding orders.notes, even if the merchant
  -- subsequently disabled new Credit Direct applications.
  IF v_order.payment_method = 'credit_direct'
     OR pg_catalog.lower(COALESCE(v_order.payment_status, 'unpaid')) = 'bnpl_pending' THEN
    IF v_link.credit_direct_session_id IS NULL
       OR COALESCE(v_link.credit_direct_signed_amount, 0) <= 0 THEN
      RAISE EXCEPTION 'order_not_payable';
    END IF;
    IF v_link.credit_direct_payer_email IS NOT NULL
       AND v_payer_email IS DISTINCT FROM v_link.credit_direct_payer_email THEN
      RAISE EXCEPTION 'credit_direct_session_owner_mismatch';
    END IF;

    order_id := v_order.id;
    merchant_id := v_order.merchant_id;
    checkout_token := NULL;
    signed_amount := v_link.credit_direct_signed_amount;
    expires_at := NULL;
    resumed := true;
    active_session_id := v_link.credit_direct_session_id;
    RETURN NEXT;
    RETURN;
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

  IF v_order.payment_method IS DISTINCT FROM 'payforme' THEN
    RAISE EXCEPTION 'order_not_payable';
  END IF;

  -- If a previous pre-consume attempt already reserved a session_id before
  -- set_credit_direct_session committed, reuse that exact session_id for the
  -- same payer email instead of minting a second session.
  IF v_link.credit_direct_session_id IS NOT NULL THEN
    IF v_link.credit_direct_payer_email IS NOT NULL
       AND v_payer_email IS DISTINCT FROM v_link.credit_direct_payer_email THEN
      RAISE EXCEPTION 'credit_direct_session_owner_mismatch';
    END IF;
    v_session_id := v_link.credit_direct_session_id;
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

  UPDATE public.pay_for_me_links l
  SET
    credit_direct_session_id = v_session_id,
    credit_direct_signed_amount = v_amount,
    credit_direct_payer_email = COALESCE(v_payer_email, l.credit_direct_payer_email),
    updated_at = pg_catalog.now()
  WHERE l.id = v_link.id;

  -- Consume the token and transition the order to credit_direct/bnpl_pending
  -- atomically inside the same order-payment lock so no full-payment rail can
  -- interleave and no raw checkout_token escapes to anon callers.
  PERFORM public.set_credit_direct_session(
    v_token,
    v_order.id,
    v_order.merchant_id,
    v_session_id,
    v_amount
  );

  order_id := v_order.id;
  merchant_id := v_order.merchant_id;
  checkout_token := NULL;
  signed_amount := v_amount;
  expires_at := NULL;
  resumed := false;
  active_session_id := v_session_id;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.issue_pay_for_me_credit_direct_token(text, text, text, text, jsonb)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.issue_pay_for_me_credit_direct_token(text, text, text, text, jsonb)
  TO anon, authenticated;

-- 8b. Token-bound Credit Direct SDK client-completion handoff for Pay for Me.
-- Records untrusted SDK completion evidence into orders.notes and reconciliation_review
-- via record_credit_direct_client_completion without exposing tracking_token to the payer.
CREATE OR REPLACE FUNCTION private.pay_for_me_cd_completion_proof_valid(
  p_proof jsonb,
  p_merchant_slug text,
  p_token text,
  p_checkout_transaction_id text,
  p_session_id text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_secret text;
  v_version text := COALESCE(p_proof->>'version', '');
  v_scope text := COALESCE(p_proof->>'scope', '');
  v_issued_at text := COALESCE(p_proof->>'issued_at', '');
  v_signature text := COALESCE(p_proof->>'signature', '');
  v_issued_at_ts timestamptz;
  v_canonical text;
  v_expected_signature text;
BEGIN
  IF pg_catalog.to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
    EXECUTE 'SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = $1 LIMIT 1'
      INTO v_secret
      USING 'service_role_key';
  END IF;

  IF p_proof IS NULL
     OR v_secret IS NULL
     OR v_version <> 'pay-for-me-cd-complete:v1'
     OR v_scope <> 'pay_for_me_credit_direct_client_completion'
     OR v_signature !~ '^[0-9a-f]{64}$'
     OR v_issued_at = '' THEN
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

  v_canonical := v_version || E'\n' || v_scope
    || E'\n' || pg_catalog.lower(pg_catalog.btrim(COALESCE(p_merchant_slug, '')))
    || E'\n' || pg_catalog.btrim(COALESCE(p_token, ''))
    || E'\n' || pg_catalog.btrim(COALESCE(p_checkout_transaction_id, ''))
    || E'\n' || pg_catalog.btrim(COALESCE(p_session_id, ''))
    || E'\n' || v_issued_at;

  v_expected_signature := pg_catalog.encode(
    extensions.hmac(v_canonical, v_secret, 'sha256'),
    'hex'
  );

  RETURN extensions.digest(v_signature, 'sha256') =
    extensions.digest(v_expected_signature, 'sha256');
END;
$$;

REVOKE ALL ON FUNCTION private.pay_for_me_cd_completion_proof_valid(jsonb, text, text, text, text)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.record_pay_for_me_credit_direct_client_completion(
  p_merchant_slug text,
  p_token text,
  p_checkout_transaction_id text DEFAULT NULL::text,
  p_session_id text DEFAULT NULL::text,
  p_server_proof jsonb DEFAULT NULL::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_slug text := pg_catalog.lower(pg_catalog.btrim(COALESCE(p_merchant_slug, '')));
  v_token text := pg_catalog.btrim(COALESCE(p_token, ''));
  v_session_id text := NULLIF(pg_catalog.btrim(COALESCE(p_session_id, '')), '');
  v_link record;
BEGIN
  IF v_slug = '' OR v_token = '' OR v_token !~ '^[A-Za-z0-9_-]{24,128}$' THEN
    RAISE EXCEPTION 'order_not_found';
  END IF;

  IF NOT private.pay_for_me_cd_completion_proof_valid(
    p_server_proof,
    v_slug,
    v_token,
    p_checkout_transaction_id,
    p_session_id
  ) THEN
    RAISE EXCEPTION 'invalid_server_proof' USING ERRCODE = '42501';
  END IF;

  SELECT l.order_id, l.credit_direct_session_id, o.tracking_token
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

  -- Bind client completion evidence to the server-issued Credit Direct session
  -- so an anon link holder cannot pollute reconciliation queues with arbitrary
  -- transaction/session IDs.
  IF v_link.credit_direct_session_id IS NULL
     OR v_session_id IS NULL
     OR v_session_id IS DISTINCT FROM v_link.credit_direct_session_id THEN
    RAISE EXCEPTION 'reference_mismatch';
  END IF;

  RETURN public.record_credit_direct_client_completion(
    v_link.order_id,
    p_checkout_transaction_id,
    v_session_id,
    v_link.tracking_token,
    NULL
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_pay_for_me_credit_direct_client_completion(text, text, text, text, jsonb)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_pay_for_me_credit_direct_client_completion(text, text, text, text, jsonb)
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
           AND t.status IN ('pending', 'completed')
       )
       AND NOT EXISTS (
         SELECT 1
         FROM public.order_payment_accounts opa
         WHERE opa.order_id = OLD.id
           AND (
             opa.provider <> 'paystack'
             OR COALESCE(
               opa.expires_at,
               opa.assigned_at + INTERVAL '90 minutes',
               opa.created_at + INTERVAL '90 minutes'
             ) > pg_catalog.now()
           )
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
  v_auth_email_confirmed_at timestamptz;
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
    o.customer_id,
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
    l.claimed_for_oxygen_at,
    l.dva_provisioning_started_at,
    l.dva_provisioning_indeterminate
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
     OR COALESCE(v_order.amount_paid, 0) <> 0 THEN
    RAISE EXCEPTION 'pay_for_me_oxygen_ineligible' USING ERRCODE = '22023';
  END IF;

  IF v_link.dva_provisioning_started_at IS NOT NULL
     OR v_link.dva_provisioning_indeterminate
     OR EXISTS (
    SELECT 1 FROM public.credit_direct_checkout_tokens cd
    WHERE cd.order_id = v_order.id
      AND (cd.consumed_at IS NOT NULL OR cd.expires_at > pg_catalog.now())
  ) OR EXISTS (
    SELECT 1 FROM public.transactions t
    WHERE t.order_id = v_order.id
      AND t.transaction_type = 'payment'
      AND t.status IN ('pending', 'completed')
  ) OR EXISTS (
    SELECT 1 FROM public.order_payment_accounts opa
    WHERE opa.order_id = v_order.id
      AND (
        opa.provider <> 'paystack'
        OR COALESCE(
          opa.expires_at,
          opa.assigned_at + INTERVAL '90 minutes',
          opa.created_at + INTERVAL '90 minutes'
        ) > pg_catalog.now()
      )
  ) OR private.pay_for_me_has_active_local_credit(
    v_order.id,
    v_order.merchant_id,
    v_order.wallet_amount_used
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
    SELECT u.email, u.email_confirmed_at, COALESCE(u.raw_user_meta_data, '{}'::jsonb)
    INTO v_auth_email, v_auth_email_confirmed_at, v_auth_meta
    FROM auth.users u
    WHERE u.id = v_user_id
    LIMIT 1;

    -- Only adopt a pre-existing unlinked guest customer row when the caller's
    -- email is confirmed AND there is a single deterministic unlinked match
    -- for this merchant; otherwise create a fresh borrower customer row.
    IF v_auth_email IS NOT NULL
       AND pg_catalog.btrim(v_auth_email) <> ''
       AND v_auth_email_confirmed_at IS NOT NULL THEN
      SELECT
        CASE WHEN pg_catalog.count(*) = 1 THEN (pg_catalog.array_agg(c.id))[1] ELSE NULL END
      INTO v_borrower_customer_id
      FROM public.customers c
      WHERE c.merchant_id = v_order.merchant_id
        AND pg_catalog.lower(COALESCE(c.email, '')) = pg_catalog.lower(pg_catalog.btrim(v_auth_email))
        AND c.user_id IS NULL
        AND c.deleted_at IS NULL;

      IF v_borrower_customer_id IS NOT NULL THEN
        UPDATE public.customers
        SET user_id = v_user_id, updated_at = pg_catalog.now()
        WHERE id = v_borrower_customer_id
          AND user_id IS NULL;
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
  ON CONFLICT DO NOTHING;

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
  items jsonb,
  pay_for_me_token text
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
    ) AS items,
    l.token AS pay_for_me_token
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
    CASE
      WHEN v_is_token_lookup
        AND pfm.token IS NOT NULL
        AND pfm.expires_at > pg_catalog.now()
      THEN pfm.token
      ELSE NULL
    END AS pay_for_me_token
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

-- 13. Live-patch accumulated Oxygen workflow RPCs in place using pg_get_functiondef
-- so all previously migrated production fixes (environment contracts, offers,
-- store-credit net payable, eligibility progress, NIN retry, payment recovery)
-- are preserved while resolving third-party Pay-for-Me borrowers via
-- oxygen_private.order_borrower_customer_id(o.id, o.customer_id), and redacting
-- requester phone/shipping_address from oxygen_private.runtime for borrowers.
DO $pay_for_me_oxygen_patch$
DECLARE
  v_fn regprocedure;
  v_def text;
  v_updated text;
  v_needle text;
  v_occurrences integer;
BEGIN
  -- 13a. Patch the 24 Oxygen functions whose order-customer references are strictly join/filter predicates.
  FOR v_fn IN
    SELECT unnest(ARRAY[
      'oxygen_private.activation_trial(text,jsonb)'::regprocedure,
      'oxygen_private.approval_code_window(uuid)'::regprocedure,
      'oxygen_private.authorize_staging_approval_retry(uuid,uuid,uuid,integer,text)'::regprocedure,
      'oxygen_private.callback_payment(uuid,uuid,uuid)'::regprocedure,
      'oxygen_private.general_activation(text,uuid,jsonb)'::regprocedure,
      'oxygen_private.general_activation_reconcile_conflict(uuid)'::regprocedure,
      'oxygen_private.nin_retry_proof(uuid,integer)'::regprocedure,
      'oxygen_private.payment_recovery_access(text,uuid,jsonb)'::regprocedure,
      'oxygen_private.phone_handoff(text,uuid,text,jsonb)'::regprocedure,
      'oxygen_private.reconcile_activation(uuid,uuid)'::regprocedure,
      'oxygen_private.runtime(text,uuid,jsonb)'::regprocedure,
      'public.oxygen_abandon_legacy_queued_approval(uuid,integer,uuid)'::regprocedure,
      'public.oxygen_abandon_queued_address(uuid,integer,uuid,uuid)'::regprocedure,
      'public.oxygen_abandon_queued_phone_verification(uuid,integer,uuid)'::regprocedure,
      'public.oxygen_accept_saved_plan(uuid,uuid,integer)'::regprocedure,
      'public.oxygen_eligibility_background(text,text,text,jsonb)'::regprocedure,
      'public.oxygen_home_resume(uuid,text)'::regprocedure,
      'public.oxygen_nin_attempt_status(uuid,integer)'::regprocedure,
      'public.oxygen_nin_retry_status(uuid,integer)'::regprocedure,
      'public.oxygen_order_repayment_receipts(uuid)'::regprocedure,
      'public.oxygen_queued_booking_terms(uuid,integer,uuid)'::regprocedure,
      'public.oxygen_save_form_draft(uuid,integer,uuid,text,text,timestamptz)'::regprocedure,
      'public.oxygen_saved_plans(uuid,uuid)'::regprocedure,
      'public.oxygen_start_workflow(uuid,text)'::regprocedure
    ])
  LOOP
    v_def := pg_catalog.pg_get_functiondef(v_fn);
    -- Rewrite strictly equality join/filter predicates (never SELECT projections
    -- or assignments), and fail loudly if any unrewritten reference remains.
    v_updated := pg_catalog.regexp_replace(
      pg_catalog.regexp_replace(
        pg_catalog.regexp_replace(
          pg_catalog.regexp_replace(
            v_def,
            '(=\s*)o1\.customer_id\M',
            '\1oxygen_private.order_borrower_customer_id(o1.id, o1.customer_id)',
            'g'
          ),
          '\mo1\.customer_id(\s*=)',
          'oxygen_private.order_borrower_customer_id(o1.id, o1.customer_id)\1',
          'g'
        ),
        '(=\s*)o\.customer_id\M',
        '\1oxygen_private.order_borrower_customer_id(o.id, o.customer_id)',
        'g'
      ),
      '\mo\.customer_id(\s*=)',
      'oxygen_private.order_borrower_customer_id(o.id, o.customer_id)\1',
      'g'
    );
    IF v_updated = v_def THEN
      RAISE EXCEPTION 'Expected borrower customer_id predicate replacement in %', v_fn;
    END IF;
    IF pg_catalog.replace(
      pg_catalog.replace(
        v_updated,
        'oxygen_private.order_borrower_customer_id(o1.id, o1.customer_id)',
        ''
      ),
      'oxygen_private.order_borrower_customer_id(o.id, o.customer_id)',
      ''
    ) ~ '\mo1?\.customer_id\M' THEN
      RAISE EXCEPTION 'Unexpected non-predicate o.customer_id reference in %', v_fn;
    END IF;
    EXECUTE v_updated;
  END LOOP;

  -- 13b. Patch oxygen_private.start_workflow(uuid,text) preserving the customer_id column alias.
  v_def := pg_catalog.pg_get_functiondef('oxygen_private.start_workflow(uuid,text)'::regprocedure);
  v_needle := 'SELECT o.id, o.merchant_id, o.customer_id, o.total';
  v_occurrences := (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_needle, ''))) / pg_catalog.length(v_needle);
  IF v_occurrences <> 1 THEN
    RAISE EXCEPTION 'Unexpected start_workflow customer_id projection count: %', v_occurrences;
  END IF;
  v_updated := pg_catalog.replace(
    v_def,
    v_needle,
    'SELECT o.id, o.merchant_id, oxygen_private.order_borrower_customer_id(o.id, o.customer_id) AS customer_id, o.total'
  );
  v_needle := 'ON c.id = o.customer_id AND c.merchant_id = o.merchant_id';
  v_occurrences := (pg_catalog.length(v_updated) - pg_catalog.length(pg_catalog.replace(v_updated, v_needle, ''))) / pg_catalog.length(v_needle);
  IF v_occurrences <> 1 THEN
    RAISE EXCEPTION 'Unexpected start_workflow customer_id join count: %', v_occurrences;
  END IF;
  v_updated := pg_catalog.replace(
    v_updated,
    v_needle,
    'ON c.id = oxygen_private.order_borrower_customer_id(o.id, o.customer_id) AND c.merchant_id = o.merchant_id'
  );
  EXECUTE v_updated;

  -- 13c. Patch public.oxygen_follow_up_candidates(uuid) preserving the customer_id column alias.
  v_def := pg_catalog.pg_get_functiondef('public.oxygen_follow_up_candidates(uuid)'::regprocedure);
  v_needle := 'o.cancelled_at, o.customer_id, o.total';
  v_occurrences := (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_needle, ''))) / pg_catalog.length(v_needle);
  IF v_occurrences <> 1 THEN
    RAISE EXCEPTION 'Unexpected oxygen_follow_up_candidates projection count: %', v_occurrences;
  END IF;
  v_updated := pg_catalog.replace(
    v_def,
    v_needle,
    'o.cancelled_at, oxygen_private.order_borrower_customer_id(o.id, o.customer_id) AS customer_id, o.total'
  );
  v_needle := 'w.customer_id IS DISTINCT FROM o.customer_id';
  v_occurrences := (pg_catalog.length(v_updated) - pg_catalog.length(pg_catalog.replace(v_updated, v_needle, ''))) / pg_catalog.length(v_needle);
  IF v_occurrences <> 1 THEN
    RAISE EXCEPTION 'Unexpected oxygen_follow_up_candidates mismatch guard count: %', v_occurrences;
  END IF;
  v_updated := pg_catalog.replace(
    v_updated,
    v_needle,
    'w.customer_id IS DISTINCT FROM oxygen_private.order_borrower_customer_id(o.id, o.customer_id)'
  );
  EXECUTE v_updated;

  -- 13d. Redact requester customer_phone and shipping_address from oxygen_private.runtime
  -- whenever the workflow borrower (u.id) differs from the original order requester (o.customer_id).
  v_def := pg_catalog.pg_get_functiondef('oxygen_private.runtime(text,uuid,jsonb)'::regprocedure);

  v_needle := 'o.wallet_amount_used,o.customer_phone,o.order_number';
  v_occurrences := (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_needle, ''))) / pg_catalog.length(v_needle);
  IF v_occurrences <> 1 THEN
    RAISE EXCEPTION 'Unexpected oxygen_private.runtime customer_phone projection count: %', v_occurrences;
  END IF;
  v_updated := pg_catalog.replace(
    v_def,
    v_needle,
    'o.wallet_amount_used,CASE WHEN o.customer_id IS DISTINCT FROM u.id THEN coalesce(u.phone,'''') ELSE o.customer_phone END AS customer_phone,o.order_number'
  );

  v_needle := 'o.cancelled_at,o.shipping_address,o.payment_method,';
  v_occurrences := (pg_catalog.length(v_updated) - pg_catalog.length(pg_catalog.replace(v_updated, v_needle, ''))) / pg_catalog.length(v_needle);
  IF v_occurrences <> 1 THEN
    RAISE EXCEPTION 'Unexpected oxygen_private.runtime shipping_address projection count: %', v_occurrences;
  END IF;
  v_updated := pg_catalog.replace(
    v_updated,
    v_needle,
    'o.cancelled_at,CASE WHEN o.customer_id IS DISTINCT FROM u.id THEN ''{}''::jsonb ELSE o.shipping_address END AS shipping_address,o.payment_method,'
  );

  v_needle := 'coalesce(o.shipping_address->>''address'',o.shipping_address->>''address_line1'','''') AS address';
  v_occurrences := (pg_catalog.length(v_updated) - pg_catalog.length(pg_catalog.replace(v_updated, v_needle, ''))) / pg_catalog.length(v_needle);
  IF v_occurrences <> 1 THEN
    RAISE EXCEPTION 'Unexpected oxygen_private.runtime address projection count: %', v_occurrences;
  END IF;
  v_updated := pg_catalog.replace(
    v_updated,
    v_needle,
    'CASE WHEN o.customer_id IS DISTINCT FROM u.id THEN '''' ELSE coalesce(o.shipping_address->>''address'',o.shipping_address->>''address_line1'','''') END AS address'
  );

  EXECUTE v_updated;

  -- 13e. Revalidate competing Pay-for-Me rails inside set_credit_direct_session
  -- under the baci_order_payment advisory lock + row locks so concurrent
  -- gateway/DVA/Oxygen starts cannot coexist with a signed Credit Direct session.
  v_def := pg_catalog.pg_get_functiondef('public.set_credit_direct_session(text,uuid,uuid,text,numeric)'::regprocedure);

  v_needle := 'SELECT o.notes, o.total, o.amount_paid, o.wallet_amount_used,';
  v_occurrences := (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_needle, ''))) / pg_catalog.length(v_needle);
  IF v_occurrences <> 1 THEN
    RAISE EXCEPTION 'Unexpected set_credit_direct_session lock needle count: %', v_occurrences;
  END IF;
  v_updated := pg_catalog.replace(
    v_def,
    v_needle,
    'PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(''baci_order_payment:'' || p_order_id::text, 0));'
    || E'\n  ' || v_needle
  );

  v_needle := 'UPDATE public.credit_direct_checkout_tokens';
  v_occurrences := (pg_catalog.length(v_updated) - pg_catalog.length(pg_catalog.replace(v_updated, v_needle, ''))) / pg_catalog.length(v_needle);
  IF v_occurrences <> 1 THEN
    RAISE EXCEPTION 'Unexpected set_credit_direct_session consume needle count: %', v_occurrences;
  END IF;
  v_updated := pg_catalog.replace(
    v_updated,
    v_needle,
    $pfm_cd$PERFORM 1
  FROM public.pay_for_me_links pfm_l
  WHERE pfm_l.order_id = p_order_id
  FOR UPDATE;
  IF FOUND THEN
    IF EXISTS (
      SELECT 1
      FROM public.pay_for_me_links pfm_l
      JOIN public.orders pfm_o ON pfm_o.id = pfm_l.order_id
      WHERE pfm_l.order_id = p_order_id
        AND (
          pfm_l.expires_at <= pg_catalog.now()
          OR pfm_l.claimed_for_oxygen_at IS NOT NULL
          OR pfm_l.dva_provisioning_started_at IS NOT NULL
          OR pfm_l.dva_provisioning_indeterminate
          OR pfm_o.payment_method IS DISTINCT FROM 'payforme'
          OR pg_catalog.lower(COALESCE(pfm_o.payment_status, 'unpaid')) IN (
            'paid', 'bnpl_pending', 'cancelled', 'failed', 'abandoned', 'expired', 'declined', 'reversed'
          )
          OR pfm_o.cancelled_at IS NOT NULL
          OR pg_catalog.lower(COALESCE(pfm_o.shipping_status, '')) IN ('cancelled', 'canceled')
        )
    ) OR EXISTS (
      SELECT 1
      FROM public.transactions pfm_t
      WHERE pfm_t.order_id = p_order_id
        AND pfm_t.transaction_type = 'payment'
        AND pfm_t.status IN ('pending', 'completed')
    ) OR EXISTS (
      SELECT 1
      FROM public.order_payment_accounts pfm_opa
      WHERE pfm_opa.order_id = p_order_id
        AND pfm_opa.provider = 'paystack'
        AND COALESCE(
          pfm_opa.expires_at,
          pfm_opa.assigned_at + INTERVAL '90 minutes',
          pfm_opa.created_at + INTERVAL '90 minutes'
        ) > pg_catalog.now()
    ) THEN
      RAISE EXCEPTION 'order_not_payable';
    END IF;
  END IF;

  UPDATE public.credit_direct_checkout_tokens$pfm_cd$
  );

  EXECUTE v_updated;

  -- 13f. Persist the proof-validated Pay-for-Me payer email on order_payment_accounts
  -- so Paystack DVA webhook matching (matchPaystackDvaCandidates) matches the actual
  -- payer's transfer without mutating orders.customer_email.
  v_def := pg_catalog.pg_get_functiondef('public.snapshot_paystack_order_alias_email()'::regprocedure);
  v_needle := 'IF NEW.assignment_customer_email IS NOT NULL THEN';
  v_occurrences := (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_needle, ''))) / pg_catalog.length(v_needle);
  IF v_occurrences <> 1 THEN
    RAISE EXCEPTION 'Unexpected snapshot_paystack_order_alias_email needle count: %', v_occurrences;
  END IF;
  v_updated := pg_catalog.replace(
    v_def,
    v_needle,
    $pfm_email$IF pg_catalog.current_setting('baci.paystack_dva_reservation_verified', true) = 'on'
     AND NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(pg_catalog.current_setting('baci.paystack_dva_assignment_email', true), ''))), '') IS NOT NULL THEN
    NEW.assignment_customer_email := pg_catalog.lower(pg_catalog.btrim(pg_catalog.current_setting('baci.paystack_dva_assignment_email', true)));
    NEW.assignment_customer_email_source := 'pay_for_me_payer';
    RETURN NEW;
  END IF;
  IF NEW.assignment_customer_email IS NOT NULL THEN$pfm_email$
  );
  EXECUTE v_updated;
END;
$pay_for_me_oxygen_patch$;

-- 14. Append boolean `paystack_subaccount_configured` to get_storefront_payment_settings
-- so mobile storefronts can verify Paystack subaccount readiness before advertising
-- Pay for Me without exposing the raw paystack_subaccount_code.
DROP FUNCTION IF EXISTS public.get_storefront_payment_settings(uuid);
CREATE FUNCTION public.get_storefront_payment_settings(
  p_merchant_id uuid
) RETURNS TABLE(
  paystack_enabled boolean,
  korapay_enabled boolean,
  juicyway_enabled boolean,
  credpal_enabled boolean,
  credit_direct_enabled boolean,
  klump_enabled boolean,
  pay_on_delivery_enabled boolean,
  vat_registration_status text,
  vat_rate numeric,
  klump_min_amount numeric,
  klump_max_amount numeric,
  wallet_paystack_dva_enabled boolean,
  wallet_order_auto_debit_enabled boolean,
  shipping_insurance_enabled boolean,
  oxygen_enabled boolean,
  paystack_subaccount_configured boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT
    COALESCE(s.paystack_enabled, true) AS paystack_enabled,
    COALESCE(s.korapay_enabled, false) AS korapay_enabled,
    COALESCE(s.juicyway_enabled, false) AS juicyway_enabled,
    COALESCE(s.credpal_enabled, false) AS credpal_enabled,
    COALESCE(s.credit_direct_enabled, false) AS credit_direct_enabled,
    COALESCE(s.klump_enabled, false) AS klump_enabled,
    COALESCE(s.pay_on_delivery_enabled, false) AS pay_on_delivery_enabled,
    COALESCE(m.vat_registration_status, 'not_registered') AS vat_registration_status,
    COALESCE(m.vat_rate, 7.5) AS vat_rate,
    COALESCE(s.klump_min_amount, 10000) AS klump_min_amount,
    COALESCE(s.klump_max_amount, 1000000) AS klump_max_amount,
    COALESCE(s.wallet_paystack_dva_enabled, false) AS wallet_paystack_dva_enabled,
    COALESCE(s.wallet_order_auto_debit_enabled, false) AS wallet_order_auto_debit_enabled,
    COALESCE(s.shipping_insurance_enabled, false) AS shipping_insurance_enabled,
    COALESCE(s.oxygen_enabled, false) AS oxygen_enabled,
    (NULLIF(pg_catalog.btrim(COALESCE(m.paystack_subaccount_code, '')), '') IS NOT NULL) AS paystack_subaccount_configured
  FROM public.merchants m
  LEFT JOIN public.merchant_feature_settings s ON s.merchant_id = m.id
  WHERE m.id = p_merchant_id
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_storefront_payment_settings(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_storefront_payment_settings(uuid) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
