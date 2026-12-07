-- Merchant Agent Phase 1: Private approval/idempotency/pilot tables and
-- atomic, permission-checked, server-proof-verified PostgreSQL RPCs.
--
-- Security model:
-- 1. All agent state tables live in `private.*` with RLS enabled + forced and
--    ALL privileges revoked from PUBLIC, anon, authenticated, and service_role.
-- 2. Every callable `public.*` RPC validates `(SELECT auth.uid())`, checks
--    `private.is_merchant_agent_pilot_enabled(p_merchant_id)` (Step 1 kill-switch),
--    verifies a fresh HMAC-SHA256 `p_server_proof` (using `private.canonical_jsonb`
--    + `extensions.hmac`), and enforces `public.check_staff_permission(...)`
--    BEFORE executing any write OR returning any replayed receipt.
-- 3. Order mutations acquire each canonical operation's existing advisory lock
--    BEFORE locking `public.orders FOR UPDATE`. Simple-product mutations lock
--    `public.products FOR UPDATE` first (matching `save_mobile_admin_product_with_variants`,
--    `restock_variant_inventory_units`, and web `PUT /api/products/[id]`) and
--    reject multi-variant (`has_variants = true` / `sku_matrix`) products.

CREATE SCHEMA IF NOT EXISTS private;

-- ============================================================================
-- 1. PRIVATE TABLES (ZERO DIRECT CLIENT ACCESS)
-- ============================================================================

CREATE TABLE IF NOT EXISTS private.merchant_agent_pilot_merchants (
  merchant_id uuid PRIMARY KEY REFERENCES public.merchants(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT true,
  note text,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);
ALTER TABLE private.merchant_agent_pilot_merchants ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.merchant_agent_pilot_merchants FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.merchant_agent_pilot_merchants
  FROM PUBLIC, anon, authenticated, service_role;
DROP POLICY IF EXISTS merchant_agent_pilot_merchants_deny_all
  ON private.merchant_agent_pilot_merchants;
CREATE POLICY merchant_agent_pilot_merchants_deny_all
  ON private.merchant_agent_pilot_merchants
  FOR ALL USING (false) WITH CHECK (false);

CREATE TABLE IF NOT EXISTS private.merchant_agent_server_secrets (
  secret_name text PRIMARY KEY CHECK (secret_name IN ('current', 'previous')),
  secret text NOT NULL CHECK (pg_catalog.length(pg_catalog.btrim(secret)) >= 32),
  expires_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);
ALTER TABLE private.merchant_agent_server_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.merchant_agent_server_secrets FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.merchant_agent_server_secrets
  FROM PUBLIC, anon, authenticated, service_role;
DROP POLICY IF EXISTS merchant_agent_server_secrets_deny_all
  ON private.merchant_agent_server_secrets;
CREATE POLICY merchant_agent_server_secrets_deny_all
  ON private.merchant_agent_server_secrets
  FOR ALL USING (false) WITH CHECK (false);

CREATE TABLE IF NOT EXISTS private.merchant_agent_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  tool_name text NOT NULL CHECK (
    tool_name IN (
      'updateOrderStatus',
      'selfFulfillOrder',
      'sendPaymentReminder',
      'adjustProductStockOrPrice'
    )
  ),
  args_json jsonb NOT NULL,
  args_hash text NOT NULL,
  expected_state_json jsonb NOT NULL,
  displayed_diff_json jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN (
      'pending',
      'executing',
      'consumed',
      'rejected',
      'stale',
      'expired',
      'failed',
      'delivery_uncertain'
    )
  ),
  idempotency_key text,
  result_json jsonb,
  error_code text,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS merchant_agent_approvals_merchant_user_status_idx
  ON private.merchant_agent_approvals (merchant_id, user_id, status);
CREATE INDEX IF NOT EXISTS merchant_agent_approvals_expires_at_idx
  ON private.merchant_agent_approvals (expires_at);
CREATE INDEX IF NOT EXISTS merchant_agent_approvals_merchant_id_idx
  ON private.merchant_agent_approvals (merchant_id);

ALTER TABLE private.merchant_agent_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.merchant_agent_approvals FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.merchant_agent_approvals
  FROM PUBLIC, anon, authenticated, service_role;
DROP POLICY IF EXISTS merchant_agent_approvals_deny_all
  ON private.merchant_agent_approvals;
CREATE POLICY merchant_agent_approvals_deny_all
  ON private.merchant_agent_approvals
  FOR ALL USING (false) WITH CHECK (false);

CREATE TABLE IF NOT EXISTS private.merchant_agent_idempotency (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  action_type text NOT NULL CHECK (
    action_type IN ('create_order', 'create_product')
  ),
  idempotency_key text NOT NULL,
  request_hash text NOT NULL,
  resource_id uuid NOT NULL,
  response_json jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  expires_at timestamptz NOT NULL DEFAULT pg_catalog.now() + interval '24 hours'
);
CREATE UNIQUE INDEX IF NOT EXISTS merchant_agent_idempotency_scope_key_uidx
  ON private.merchant_agent_idempotency (merchant_id, user_id, action_type, idempotency_key);
CREATE INDEX IF NOT EXISTS merchant_agent_idempotency_merchant_id_idx
  ON private.merchant_agent_idempotency (merchant_id);

ALTER TABLE private.merchant_agent_idempotency ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.merchant_agent_idempotency FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.merchant_agent_idempotency
  FROM PUBLIC, anon, authenticated, service_role;
DROP POLICY IF EXISTS merchant_agent_idempotency_deny_all
  ON private.merchant_agent_idempotency;
CREATE POLICY merchant_agent_idempotency_deny_all
  ON private.merchant_agent_idempotency
  FOR ALL USING (false) WITH CHECK (false);

CREATE TABLE IF NOT EXISTS private.merchant_agent_reminder_dispatches (
  approval_id uuid PRIMARY KEY REFERENCES private.merchant_agent_approvals(id) ON DELETE CASCADE,
  attempt_id uuid NOT NULL,
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  recipient_email text,
  client_reference text NOT NULL UNIQUE,
  dispatch_state text NOT NULL CHECK (
    dispatch_state IN (
      'claimed',
      'transport_dispatched',
      'accepted',
      'failed_before_dispatch',
      'delivery_uncertain'
    )
  ),
  claim_expires_at timestamptz NOT NULL,
  order_reminder_id uuid REFERENCES public.order_reminders(id),
  provider_message_id text,
  payment_link text NOT NULL,
  dva_summary jsonb,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);
CREATE INDEX IF NOT EXISTS merchant_agent_reminder_dispatches_merchant_id_idx
  ON private.merchant_agent_reminder_dispatches (merchant_id);
CREATE INDEX IF NOT EXISTS merchant_agent_reminder_dispatches_order_id_idx
  ON private.merchant_agent_reminder_dispatches (order_id);
CREATE INDEX IF NOT EXISTS merchant_agent_reminder_dispatches_order_reminder_id_idx
  ON private.merchant_agent_reminder_dispatches (order_reminder_id);

ALTER TABLE private.merchant_agent_reminder_dispatches ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.merchant_agent_reminder_dispatches FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.merchant_agent_reminder_dispatches
  FROM PUBLIC, anon, authenticated, service_role;
DROP POLICY IF EXISTS merchant_agent_reminder_dispatches_deny_all
  ON private.merchant_agent_reminder_dispatches;
CREATE POLICY merchant_agent_reminder_dispatches_deny_all
  ON private.merchant_agent_reminder_dispatches
  FOR ALL USING (false) WITH CHECK (false);

-- ============================================================================
-- 2. PRIVATE HELPERS (PILOT, HMAC PROOF, RBAC, EFFECTIVE TRACKING MODE)
-- ============================================================================

CREATE OR REPLACE FUNCTION private.is_merchant_agent_pilot_enabled(
  p_merchant_id uuid
) RETURNS boolean
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_merchant_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM private.merchant_agent_pilot_merchants AS pilot
    WHERE pilot.merchant_id = p_merchant_id
      AND pilot.enabled IS TRUE
  );
$$;
ALTER FUNCTION private.is_merchant_agent_pilot_enabled(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.is_merchant_agent_pilot_enabled(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.compare_merchant_agent_hex(
  p_left text,
  p_right text
) RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_len integer;
  v_diff integer := 0;
  v_idx integer;
BEGIN
  IF p_left IS NULL OR p_right IS NULL THEN
    RETURN false;
  END IF;
  v_len := pg_catalog.length(p_left);
  IF v_len = 0 OR v_len <> pg_catalog.length(p_right) THEN
    RETURN false;
  END IF;
  FOR v_idx IN 1..v_len LOOP
    v_diff := v_diff | (
      pg_catalog.ascii(pg_catalog.substr(p_left, v_idx, 1))
      # pg_catalog.ascii(pg_catalog.substr(p_right, v_idx, 1))
    );
  END LOOP;
  RETURN v_diff = 0;
END;
$$;
ALTER FUNCTION private.compare_merchant_agent_hex(text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.compare_merchant_agent_hex(text, text)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.merchant_agent_payload_hash(
  p_payload jsonb
) RETURNS text
LANGUAGE sql
IMMUTABLE
STRICT
SET search_path = ''
AS $$
  SELECT pg_catalog.encode(
    extensions.digest(private.canonical_jsonb(p_payload), 'sha256'),
    'hex'
  );
$$;
ALTER FUNCTION private.merchant_agent_payload_hash(jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.merchant_agent_payload_hash(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.verify_merchant_agent_server_proof(
  p_proof jsonb,
  p_expected_action text,
  p_expected_merchant_id uuid,
  p_expected_user_id uuid,
  p_expected_payload_hash text
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_version text := COALESCE(p_proof->>'version', '');
  v_scope text := COALESCE(p_proof->>'scope', '');
  v_action text := COALESCE(p_proof->>'action', '');
  v_merchant_id text := COALESCE(p_proof->>'merchant_id', '');
  v_user_id text := COALESCE(p_proof->>'user_id', '');
  v_issued_at text := COALESCE(p_proof->>'issued_at', '');
  v_issued_at_ts timestamptz;
  v_payload_hash text := COALESCE(p_proof->>'payload_hash', '');
  v_signature text := COALESCE(p_proof->>'signature', '');
  v_current_secret text;
  v_previous_secret text;
  v_previous_expires_at timestamptz;
  v_canonical text;
  v_expected_sig text;
BEGIN
  IF p_proof IS NULL OR pg_catalog.jsonb_typeof(p_proof) <> 'object' THEN
    RETURN false;
  END IF;

  IF v_version <> 'merchant-agent-rpc-proof:v1'
     OR v_scope <> 'merchant_agent_phase1'
     OR v_action <> COALESCE(p_expected_action, '')
     OR v_merchant_id <> COALESCE(p_expected_merchant_id::text, '')
     OR v_user_id <> COALESCE(p_expected_user_id::text, '')
     OR v_issued_at = ''
     OR COALESCE(p_proof->>'proof_id', '') = ''
     OR v_payload_hash !~ '^[0-9a-f]{64}$'
     OR v_signature !~ '^[0-9a-f]{64}$'
     OR NOT private.compare_merchant_agent_hex(v_payload_hash, p_expected_payload_hash) THEN
    RETURN false;
  END IF;

  BEGIN
    v_issued_at_ts := v_issued_at::timestamptz;
  EXCEPTION WHEN others THEN
    RETURN false;
  END;

  IF v_issued_at_ts < pg_catalog.now() - interval '5 minutes'
     OR v_issued_at_ts > pg_catalog.now() + interval '30 seconds' THEN
    RETURN false;
  END IF;

  v_current_secret := NULLIF(
    pg_catalog.current_setting('app.merchant_agent_rpc_secret_current', true),
    ''
  );
  IF v_current_secret IS NULL THEN
    SELECT NULLIF(secret, '')
    INTO v_current_secret
    FROM private.merchant_agent_server_secrets
    WHERE secret_name = 'current'
      AND (expires_at IS NULL OR expires_at > pg_catalog.now())
    LIMIT 1;
  END IF;

  v_previous_secret := NULLIF(
    pg_catalog.current_setting('app.merchant_agent_rpc_secret_previous', true),
    ''
  );
  IF v_previous_secret IS NULL THEN
    SELECT NULLIF(secret, ''), expires_at
    INTO v_previous_secret, v_previous_expires_at
    FROM private.merchant_agent_server_secrets
    WHERE secret_name = 'previous'
      AND expires_at > pg_catalog.now()
    LIMIT 1;
  ELSE
    BEGIN
      v_previous_expires_at := NULLIF(
        pg_catalog.current_setting('app.merchant_agent_rpc_secret_previous_expires_at', true),
        ''
      )::timestamptz;
    EXCEPTION WHEN others THEN
      v_previous_expires_at := NULL;
    END;
  END IF;

  v_canonical := v_version
    || E'\n' || v_scope
    || E'\n' || v_action
    || E'\n' || v_merchant_id
    || E'\n' || v_user_id
    || E'\n' || v_issued_at
    || E'\n' || v_payload_hash;

  IF v_current_secret IS NOT NULL THEN
    v_expected_sig := pg_catalog.encode(
      extensions.hmac(v_canonical, v_current_secret, 'sha256'),
      'hex'
    );
    IF private.compare_merchant_agent_hex(v_signature, v_expected_sig) THEN
      RETURN true;
    END IF;
  END IF;

  IF v_previous_secret IS NOT NULL
     AND v_previous_expires_at IS NOT NULL
     AND v_previous_expires_at > pg_catalog.now() THEN
    v_expected_sig := pg_catalog.encode(
      extensions.hmac(v_canonical, v_previous_secret, 'sha256'),
      'hex'
    );
    IF private.compare_merchant_agent_hex(v_signature, v_expected_sig) THEN
      RETURN true;
    END IF;
  END IF;

  RETURN false;
END;
$$;
ALTER FUNCTION private.verify_merchant_agent_server_proof(jsonb, text, uuid, uuid, text)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION private.verify_merchant_agent_server_proof(jsonb, text, uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.merchant_agent_tool_permitted(
  p_user_id uuid,
  p_merchant_id uuid,
  p_tool_name text,
  p_args jsonb DEFAULT '{}'::jsonb
) RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_has_price boolean;
  v_has_stock boolean;
BEGIN
  IF p_user_id IS NULL OR p_merchant_id IS NULL OR p_tool_name IS NULL THEN
    RETURN false;
  END IF;

  IF p_tool_name = 'updateOrderStatus' THEN
    RETURN public.check_staff_permission(p_user_id, p_merchant_id, 'orders', 'edit');
  END IF;

  IF p_tool_name = 'selfFulfillOrder' THEN
    RETURN public.check_staff_permission(p_user_id, p_merchant_id, 'orders', 'fulfill');
  END IF;

  IF p_tool_name = 'sendPaymentReminder' THEN
    RETURN public.check_staff_permission(p_user_id, p_merchant_id, 'orders', 'edit');
  END IF;

  IF p_tool_name = 'adjustProductStockOrPrice' THEN
    v_has_price := (p_args ? 'newPrice') AND (p_args->>'newPrice') IS NOT NULL;
    v_has_stock := (p_args ? 'newStock') AND (p_args->>'newStock') IS NOT NULL;
    IF v_has_price THEN
      RETURN public.check_staff_permission(p_user_id, p_merchant_id, 'products', 'edit');
    END IF;
    IF v_has_stock THEN
      RETURN public.check_staff_permission(p_user_id, p_merchant_id, 'products', 'edit')
        OR public.check_staff_permission(p_user_id, p_merchant_id, 'products', 'manage_inventory');
    END IF;
    RETURN false;
  END IF;

  RETURN false;
END;
$$;
ALTER FUNCTION private.merchant_agent_tool_permitted(uuid, uuid, text, jsonb)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION private.merchant_agent_tool_permitted(uuid, uuid, text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.resolve_merchant_agent_effective_parent_stock(
  p_stock_quantity integer,
  p_legacy_stock integer
) RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_stock_quantity IS NULL THEN GREATEST(COALESCE(p_legacy_stock, 0), 0)
    WHEN GREATEST(p_stock_quantity, 0) = 0
      AND GREATEST(COALESCE(p_legacy_stock, 0), 0) > 0
      THEN GREATEST(COALESCE(p_legacy_stock, 0), 0)
    ELSE GREATEST(p_stock_quantity, 0)
  END;
$$;
ALTER FUNCTION private.resolve_merchant_agent_effective_parent_stock(integer, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.resolve_merchant_agent_effective_parent_stock(integer, integer)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.resolve_merchant_agent_effective_tracking(
  p_product_policy text,
  p_target_or_anchor_policy text,
  p_manage_stock boolean
) RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN COALESCE(p_target_or_anchor_policy, 'inherit') IN (
      'serialized_strict', 'serialized_then_unlimited'
    ) THEN p_target_or_anchor_policy
    WHEN COALESCE(p_target_or_anchor_policy, 'inherit') = 'off' THEN
      CASE WHEN COALESCE(p_manage_stock, true) IS FALSE THEN 'unmanaged' ELSE 'count' END
    WHEN COALESCE(p_product_policy, 'off') IN (
      'serialized_strict', 'serialized_then_unlimited'
    ) THEN p_product_policy
    WHEN COALESCE(p_manage_stock, true) IS FALSE THEN 'unmanaged'
    ELSE 'count'
  END;
$$;
ALTER FUNCTION private.resolve_merchant_agent_effective_tracking(text, text, boolean)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION private.resolve_merchant_agent_effective_tracking(text, text, boolean)
  FROM PUBLIC, anon, authenticated, service_role;

-- ============================================================================
-- 3. MERCHANT-SCOPED, BRANCH-AWARE, ANCHOR-AWARE ADMIN INVENTORY READ
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_merchant_agent_product_inventory(
  p_merchant_id uuid,
  p_product_ids uuid[],
  p_branch_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_result jsonb;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;

  IF p_merchant_id IS NULL THEN
    RAISE EXCEPTION 'merchant_id_required' USING ERRCODE = '22023';
  END IF;

  IF NOT private.is_merchant_agent_pilot_enabled(p_merchant_id) THEN
    RAISE EXCEPTION 'merchant_agent_pilot_disabled' USING ERRCODE = '42501';
  END IF;

  IF NOT public.check_staff_permission(v_actor, p_merchant_id, 'products', 'view') THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;

  IF p_product_ids IS NULL OR pg_catalog.cardinality(p_product_ids) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'invalid_product_ids' USING ERRCODE = '22023';
  END IF;

  IF p_branch_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.branches AS b
    WHERE b.id = p_branch_id
      AND b.merchant_id = p_merchant_id
  ) THEN
    RAISE EXCEPTION 'branch_not_owned' USING ERRCODE = '42501';
  END IF;

  WITH requested AS (
    SELECT
      p.id,
      p.name,
      p.slug,
      p.status,
      p.price,
      p.stock,
      p.stock_quantity,
      COALESCE(p.manage_stock, true) AS manage_stock,
      COALESCE(p.has_variants, false) AS has_variants,
      COALESCE(p.variant_model, 'legacy') AS variant_model,
      COALESCE(p.inventory_tracking_policy, 'off') AS inventory_tracking_policy,
      p.inventory_anchor_variant_id,
      p.updated_at
    FROM public.products AS p
    WHERE p.merchant_id = p_merchant_id
      AND p.id = ANY (p_product_ids)
  ),
  anchors AS (
    SELECT DISTINCT ON (pv.product_id)
      pv.product_id,
      pv.id AS anchor_variant_id,
      pv.inventory_tracking_policy AS anchor_policy,
      pv.updated_at AS anchor_updated_at
    FROM public.product_variants AS pv
    JOIN requested AS r ON r.id = pv.product_id
    WHERE pv.merchant_id = p_merchant_id
      AND (
        pv.id = r.inventory_anchor_variant_id
        OR COALESCE(pv.is_inventory_anchor, false) IS TRUE
      )
    ORDER BY pv.product_id, (pv.id = r.inventory_anchor_variant_id) DESC, pv.id ASC
  ),
  unit_counts AS (
    SELECT
      pv.product_id,
      COUNT(vi.id) FILTER (
        WHERE p_branch_id IS NULL OR vi.branch_id = p_branch_id
      )::integer AS scoped_units,
      COUNT(vi.id)::integer AS total_units
    FROM public.product_variants AS pv
    JOIN requested AS r ON r.id = pv.product_id
    JOIN public.variant_inventory AS vi ON vi.variant_id = pv.id
    WHERE pv.merchant_id = p_merchant_id
      AND vi.merchant_id = p_merchant_id
      AND vi.status = 'available'
      AND vi.order_id IS NULL
      AND vi.order_item_id IS NULL
      AND vi.sold_at IS NULL
      AND (
        (r.has_variants IS FALSE AND (pv.id = r.inventory_anchor_variant_id OR COALESCE(pv.is_inventory_anchor, false) IS TRUE))
        OR (r.has_variants IS TRUE AND COALESCE(pv.is_inventory_anchor, false) IS FALSE)
      )
    GROUP BY pv.product_id
  ),
  variant_serialized AS (
    SELECT
      pv.product_id,
      BOOL_OR(
        public.get_effective_inventory_tracking_policy(
          r.inventory_tracking_policy,
          pv.inventory_tracking_policy
        ) = 'serialized_strict'
      ) AS any_strict,
      BOOL_OR(
        public.get_effective_inventory_tracking_policy(
          r.inventory_tracking_policy,
          pv.inventory_tracking_policy
        ) = 'serialized_then_unlimited'
      ) AS any_then_unlimited
    FROM public.product_variants AS pv
    JOIN requested AS r ON r.id = pv.product_id
    WHERE pv.merchant_id = p_merchant_id
      AND COALESCE(pv.is_inventory_anchor, false) IS FALSE
    GROUP BY pv.product_id
  )
  SELECT COALESCE(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'productId', r.id,
        'name', r.name,
        'slug', r.slug,
        'status', r.status,
        'price', r.price,
        'stock', r.stock,
        'stockQuantity', r.stock_quantity,
        'manageStock', r.manage_stock,
        'hasVariants', r.has_variants,
        'variantModel', r.variant_model,
        'inventoryTrackingPolicy', r.inventory_tracking_policy,
        'anchorVariantId', a.anchor_variant_id,
        'anchorPolicy', a.anchor_policy,
        'anchorUpdatedAt', a.anchor_updated_at,
        'updatedAt', r.updated_at,
        'trackingMode',
          CASE
            WHEN r.has_variants IS FALSE THEN
              private.resolve_merchant_agent_effective_tracking(
                r.inventory_tracking_policy,
                a.anchor_policy,
                r.manage_stock
              )
            WHEN COALESCE(vs.any_strict, false) THEN 'serialized_strict'
            WHEN COALESCE(vs.any_then_unlimited, false) THEN 'serialized_then_unlimited'
            WHEN r.manage_stock IS FALSE THEN 'unmanaged'
            ELSE 'count'
          END,
        'stockScope',
          CASE
            WHEN (
              CASE
                WHEN r.has_variants IS FALSE THEN
                  private.resolve_merchant_agent_effective_tracking(
                    r.inventory_tracking_policy,
                    a.anchor_policy,
                    r.manage_stock
                  )
                WHEN COALESCE(vs.any_strict, false) THEN 'serialized_strict'
                WHEN COALESCE(vs.any_then_unlimited, false) THEN 'serialized_then_unlimited'
                ELSE 'count'
              END
            ) IN ('serialized_strict', 'serialized_then_unlimited')
              AND p_branch_id IS NOT NULL
            THEN 'branch'
            ELSE 'merchant_wide'
          END,
        'availableStock',
          CASE
            WHEN (
              CASE
                WHEN r.has_variants IS FALSE THEN
                  private.resolve_merchant_agent_effective_tracking(
                    r.inventory_tracking_policy,
                    a.anchor_policy,
                    r.manage_stock
                  )
                WHEN COALESCE(vs.any_strict, false) THEN 'serialized_strict'
                WHEN COALESCE(vs.any_then_unlimited, false) THEN 'serialized_then_unlimited'
                WHEN r.manage_stock IS FALSE THEN 'unmanaged'
                ELSE 'count'
              END
            ) IN ('serialized_strict', 'serialized_then_unlimited')
            THEN COALESCE(uc.scoped_units, 0)
            WHEN r.manage_stock IS FALSE THEN NULL
            ELSE COALESCE(r.stock_quantity, r.stock, 0)
          END,
        'totalMerchantUnits',
          CASE
            WHEN (
              CASE
                WHEN r.has_variants IS FALSE THEN
                  private.resolve_merchant_agent_effective_tracking(
                    r.inventory_tracking_policy,
                    a.anchor_policy,
                    r.manage_stock
                  )
                WHEN COALESCE(vs.any_strict, false) THEN 'serialized_strict'
                WHEN COALESCE(vs.any_then_unlimited, false) THEN 'serialized_then_unlimited'
                ELSE 'count'
              END
            ) IN ('serialized_strict', 'serialized_then_unlimited')
            THEN COALESCE(uc.total_units, 0)
            ELSE NULL
          END
      )
      ORDER BY r.id
    ),
    '[]'::jsonb
  )
  INTO v_result
  FROM requested AS r
  LEFT JOIN anchors AS a ON a.product_id = r.id
  LEFT JOIN unit_counts AS uc ON uc.product_id = r.id
  LEFT JOIN variant_serialized AS vs ON vs.product_id = r.id;

  RETURN v_result;
END;
$$;
ALTER FUNCTION public.get_merchant_agent_product_inventory(uuid, uuid[], uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_merchant_agent_product_inventory(uuid, uuid[], uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_merchant_agent_product_inventory(uuid, uuid[], uuid)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.get_merchant_agent_failed_checkout_summary(
  p_merchant_id uuid,
  p_branch_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_count bigint := 0;
  v_total_at_risk numeric := 0;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;

  IF p_merchant_id IS NULL THEN
    RAISE EXCEPTION 'merchant_id_required' USING ERRCODE = '22023';
  END IF;

  IF NOT private.is_merchant_agent_pilot_enabled(p_merchant_id) THEN
    RAISE EXCEPTION 'merchant_agent_pilot_disabled' USING ERRCODE = '42501';
  END IF;

  IF NOT public.check_staff_permission(v_actor, p_merchant_id, 'orders', 'view') THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;

  IF p_branch_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.branches AS b
    WHERE b.id = p_branch_id
      AND b.merchant_id = p_merchant_id
  ) THEN
    RAISE EXCEPTION 'branch_not_owned' USING ERRCODE = '42501';
  END IF;

  SELECT
    COUNT(*)::bigint,
    COALESCE(
      SUM(GREATEST(0::numeric, COALESCE(o.total, 0) - COALESCE(o.amount_paid, 0))),
      0::numeric
    )
  INTO v_count, v_total_at_risk
  FROM public.orders AS o
  WHERE o.merchant_id = p_merchant_id
    AND o.payment_status IN ('unpaid', 'failed', 'pending')
    AND o.cancelled_at IS NULL
    AND COALESCE(o.shipping_status, '') NOT IN ('cancelled', 'canceled', 'returned')
    AND (p_branch_id IS NULL OR o.branch_id = p_branch_id);

  RETURN pg_catalog.jsonb_build_object(
    'count', v_count,
    'total_at_risk', v_total_at_risk
  );
END;
$$;
ALTER FUNCTION public.get_merchant_agent_failed_checkout_summary(uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_merchant_agent_failed_checkout_summary(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_merchant_agent_failed_checkout_summary(uuid, uuid)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.search_merchant_agent_low_stock_products(
  p_merchant_id uuid,
  p_branch_id uuid DEFAULT NULL,
  p_query text DEFAULT NULL,
  p_limit integer DEFAULT 12
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 12), 1), 25);
  v_query text := NULLIF(pg_catalog.btrim(p_query), '');
  v_pattern text;
  v_result jsonb;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;

  IF p_merchant_id IS NULL THEN
    RAISE EXCEPTION 'merchant_id_required' USING ERRCODE = '22023';
  END IF;

  IF NOT private.is_merchant_agent_pilot_enabled(p_merchant_id) THEN
    RAISE EXCEPTION 'merchant_agent_pilot_disabled' USING ERRCODE = '42501';
  END IF;

  IF NOT public.check_staff_permission(v_actor, p_merchant_id, 'products', 'view') THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;

  IF p_branch_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.branches AS b
    WHERE b.id = p_branch_id
      AND b.merchant_id = p_merchant_id
  ) THEN
    RAISE EXCEPTION 'branch_not_owned' USING ERRCODE = '42501';
  END IF;

  IF v_query IS NOT NULL THEN
    v_pattern := '%' || pg_catalog.replace(
      pg_catalog.replace(
        pg_catalog.replace(v_query, '\', '\\'),
        '%', '\%'
      ),
      '_', '\_'
    ) || '%';
  END IF;

  WITH candidates AS (
    SELECT
      p.id,
      p.name,
      p.slug,
      p.sku,
      p.status,
      p.price,
      p.images,
      p.stock,
      p.stock_quantity,
      COALESCE(p.manage_stock, true) AS manage_stock,
      COALESCE(p.has_variants, false) AS has_variants,
      COALESCE(p.variant_model, 'legacy') AS variant_model,
      COALESCE(p.inventory_tracking_policy, 'off') AS inventory_tracking_policy,
      p.inventory_anchor_variant_id,
      COALESCE(p.low_stock_threshold, 5) AS low_stock_threshold,
      p.updated_at
    FROM public.products AS p
    WHERE p.merchant_id = p_merchant_id
      AND COALESCE(p.status, 'draft') <> 'archived'
      AND (
        v_pattern IS NULL
        OR p.name ILIKE v_pattern ESCAPE '\'
        OR COALESCE(p.sku, '') ILIKE v_pattern ESCAPE '\'
      )
  ),
  anchors AS (
    SELECT DISTINCT ON (pv.product_id)
      pv.product_id,
      pv.inventory_tracking_policy AS anchor_policy
    FROM public.product_variants AS pv
    JOIN candidates AS c ON c.id = pv.product_id
    WHERE pv.merchant_id = p_merchant_id
      AND (
        pv.id = c.inventory_anchor_variant_id
        OR COALESCE(pv.is_inventory_anchor, false) IS TRUE
      )
    ORDER BY pv.product_id, (pv.id = c.inventory_anchor_variant_id) DESC, pv.id ASC
  ),
  unit_counts AS (
    SELECT
      pv.product_id,
      COUNT(vi.id) FILTER (
        WHERE p_branch_id IS NULL OR vi.branch_id = p_branch_id
      )::integer AS scoped_units,
      COUNT(vi.id)::integer AS total_units
    FROM public.product_variants AS pv
    JOIN candidates AS c ON c.id = pv.product_id
    JOIN public.variant_inventory AS vi ON vi.variant_id = pv.id
    WHERE pv.merchant_id = p_merchant_id
      AND vi.merchant_id = p_merchant_id
      AND vi.status = 'available'
      AND vi.order_id IS NULL
      AND vi.order_item_id IS NULL
      AND vi.sold_at IS NULL
      AND (
        (c.has_variants IS FALSE AND (pv.id = c.inventory_anchor_variant_id OR COALESCE(pv.is_inventory_anchor, false) IS TRUE))
        OR (c.has_variants IS TRUE AND COALESCE(pv.is_inventory_anchor, false) IS FALSE)
      )
    GROUP BY pv.product_id
  ),
  variant_serialized AS (
    SELECT
      pv.product_id,
      BOOL_OR(
        public.get_effective_inventory_tracking_policy(
          c.inventory_tracking_policy,
          pv.inventory_tracking_policy
        ) = 'serialized_strict'
      ) AS any_strict,
      BOOL_OR(
        public.get_effective_inventory_tracking_policy(
          c.inventory_tracking_policy,
          pv.inventory_tracking_policy
        ) = 'serialized_then_unlimited'
      ) AS any_then_unlimited
    FROM public.product_variants AS pv
    JOIN candidates AS c ON c.id = pv.product_id
    WHERE pv.merchant_id = p_merchant_id
      AND COALESCE(pv.is_inventory_anchor, false) IS FALSE
    GROUP BY pv.product_id
  ),
  evaluated AS (
    SELECT
      c.id,
      c.name,
      c.slug,
      c.sku,
      c.status,
      c.price,
      c.images,
      c.has_variants,
      c.variant_model,
      c.manage_stock,
      c.low_stock_threshold,
      c.updated_at,
      CASE
        WHEN c.has_variants IS FALSE THEN
          private.resolve_merchant_agent_effective_tracking(
            c.inventory_tracking_policy,
            a.anchor_policy,
            c.manage_stock
          )
        WHEN COALESCE(vs.any_strict, false) THEN 'serialized_strict'
        WHEN COALESCE(vs.any_then_unlimited, false) THEN 'serialized_then_unlimited'
        WHEN c.manage_stock IS FALSE THEN 'unmanaged'
        ELSE 'count'
      END AS tracking_mode,
      COALESCE(uc.scoped_units, 0) AS scoped_units,
      COALESCE(uc.total_units, 0) AS total_units,
      COALESCE(c.stock_quantity, c.stock, 0) AS count_stock
    FROM candidates AS c
    LEFT JOIN anchors AS a ON a.product_id = c.id
    LEFT JOIN unit_counts AS uc ON uc.product_id = c.id
    LEFT JOIN variant_serialized AS vs ON vs.product_id = c.id
  ),
  filtered AS (
    SELECT
      e.*,
      CASE
        WHEN e.tracking_mode IN ('serialized_strict', 'serialized_then_unlimited')
        THEN e.scoped_units
        ELSE e.count_stock
      END AS available_stock,
      CASE
        WHEN e.tracking_mode IN ('serialized_strict', 'serialized_then_unlimited')
          AND p_branch_id IS NOT NULL
        THEN 'branch'
        ELSE 'merchant_wide'
      END AS stock_scope,
      CASE
        WHEN e.tracking_mode IN ('serialized_strict', 'serialized_then_unlimited')
        THEN e.total_units
        ELSE NULL
      END AS total_merchant_units
    FROM evaluated AS e
    WHERE e.tracking_mode <> 'unmanaged'
      AND (
        CASE
          WHEN e.tracking_mode IN ('serialized_strict', 'serialized_then_unlimited')
          THEN e.scoped_units
          ELSE e.count_stock
        END
      ) <= e.low_stock_threshold
    ORDER BY e.updated_at DESC
    LIMIT v_limit
  )
  SELECT COALESCE(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'productId', f.id,
        'name', f.name,
        'slug', f.slug,
        'sku', f.sku,
        'status', f.status,
        'price', f.price,
        'images', f.images,
        'hasVariants', f.has_variants,
        'variantModel', f.variant_model,
        'trackingMode', f.tracking_mode,
        'manageStock', f.manage_stock,
        'stockScope', f.stock_scope,
        'availableStock', f.available_stock,
        'totalMerchantUnits', f.total_merchant_units,
        'lowStockThreshold', f.low_stock_threshold
      )
      ORDER BY f.updated_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_result
  FROM filtered AS f;

  RETURN v_result;
END;
$$;
ALTER FUNCTION public.search_merchant_agent_low_stock_products(uuid, uuid, text, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.search_merchant_agent_low_stock_products(uuid, uuid, text, integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.search_merchant_agent_low_stock_products(uuid, uuid, text, integer)
  TO authenticated;

-- ============================================================================
-- 4. APPROVAL CREATION, EXECUTION (SINGLE-TX DB), AND REJECTION RPCS
-- ============================================================================

CREATE OR REPLACE FUNCTION public.create_merchant_agent_approval(
  p_merchant_id uuid,
  p_tool_name text,
  p_args_json jsonb,
  p_expected_state_json jsonb,
  p_displayed_diff_json jsonb,
  p_expires_at timestamptz,
  p_server_proof jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_args_hash text;
  v_payload_hash text;
  v_approval_id uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;

  IF p_merchant_id IS NULL OR p_tool_name IS NULL OR p_expires_at IS NULL THEN
    RAISE EXCEPTION 'invalid_approval_input' USING ERRCODE = '22023';
  END IF;

  IF NOT private.is_merchant_agent_pilot_enabled(p_merchant_id) THEN
    RAISE EXCEPTION 'merchant_agent_pilot_disabled' USING ERRCODE = '42501';
  END IF;

  IF NOT private.merchant_agent_tool_permitted(v_actor, p_merchant_id, p_tool_name, p_args_json) THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;

  IF p_expires_at <= pg_catalog.now() OR p_expires_at > pg_catalog.now() + interval '15 minutes' THEN
    RAISE EXCEPTION 'invalid_approval_expiry' USING ERRCODE = '22023';
  END IF;

  v_args_hash := private.merchant_agent_payload_hash(p_args_json);
  v_payload_hash := private.merchant_agent_payload_hash(
    pg_catalog.jsonb_build_object(
      'args_json', p_args_json,
      'displayed_diff_json', p_displayed_diff_json,
      'expected_state_json', p_expected_state_json,
      'expires_at', pg_catalog.to_char(p_expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'tool_name', p_tool_name
    )
  );

  IF NOT private.verify_merchant_agent_server_proof(
    p_server_proof,
    'create_approval',
    p_merchant_id,
    v_actor,
    v_payload_hash
  ) THEN
    RAISE EXCEPTION 'invalid_server_proof' USING ERRCODE = '42501';
  END IF;

  INSERT INTO private.merchant_agent_approvals (
    merchant_id,
    user_id,
    tool_name,
    args_json,
    args_hash,
    expected_state_json,
    displayed_diff_json,
    status,
    expires_at
  ) VALUES (
    p_merchant_id,
    v_actor,
    p_tool_name,
    p_args_json,
    v_args_hash,
    p_expected_state_json,
    p_displayed_diff_json,
    'pending',
    p_expires_at
  )
  RETURNING id INTO v_approval_id;

  RETURN pg_catalog.jsonb_build_object(
    'approval_id', v_approval_id,
    'expires_at', p_expires_at
  );
END;
$$;
ALTER FUNCTION public.create_merchant_agent_approval(uuid, text, jsonb, jsonb, jsonb, timestamptz, jsonb)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_merchant_agent_approval(uuid, text, jsonb, jsonb, jsonb, timestamptz, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_merchant_agent_approval(uuid, text, jsonb, jsonb, jsonb, timestamptz, jsonb)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.execute_merchant_agent_db_approval(
  p_approval_id uuid,
  p_merchant_id uuid,
  p_idempotency_key text,
  p_server_proof jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_proof_hash text;
  v_approval private.merchant_agent_approvals%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_product public.products%ROWTYPE;
  v_anchor record;
  v_order_id uuid;
  v_target_status text;
  v_reason text;
  v_cancelled boolean;
  v_self_fulfill_data jsonb;
  v_carrier_name text;
  v_tracking_number text;
  v_wallet_refunded numeric := 0;
  v_refund_tx_ids uuid[];
  v_product_id uuid;
  v_new_price numeric;
  v_new_stock integer;
  v_tracking_mode text;
  v_receipt jsonb;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;

  IF p_approval_id IS NULL OR p_merchant_id IS NULL OR NULLIF(pg_catalog.btrim(p_idempotency_key), '') IS NULL THEN
    RAISE EXCEPTION 'invalid_execute_input' USING ERRCODE = '22023';
  END IF;

  -- Step 1 emergency kill-switch: DB allowlist blocks immediately even with a still-valid proof.
  IF NOT private.is_merchant_agent_pilot_enabled(p_merchant_id) THEN
    RAISE EXCEPTION 'merchant_agent_pilot_disabled' USING ERRCODE = '42501';
  END IF;

  v_proof_hash := private.merchant_agent_payload_hash(
    pg_catalog.jsonb_build_object(
      'approval_id', p_approval_id::text,
      'idempotency_key', p_idempotency_key,
      'merchant_id', p_merchant_id::text
    )
  );

  IF NOT private.verify_merchant_agent_server_proof(
    p_server_proof,
    'execute_db_approval',
    p_merchant_id,
    v_actor,
    v_proof_hash
  ) THEN
    RAISE EXCEPTION 'invalid_server_proof' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_agent_approval:' || p_approval_id::text, 0)
  );

  SELECT * INTO v_approval
  FROM private.merchant_agent_approvals
  WHERE id = p_approval_id
    AND merchant_id = p_merchant_id
    AND user_id = v_actor
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'not_found');
  END IF;

  IF v_approval.tool_name = 'sendPaymentReminder' THEN
    IF NOT private.merchant_agent_tool_permitted(
      v_actor, p_merchant_id, v_approval.tool_name, v_approval.args_json
    ) THEN
      RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
    END IF;
    -- Return saved replay receipt directly without depending on live order child queries.
    IF v_approval.status = 'consumed' AND v_approval.idempotency_key = p_idempotency_key THEN
      RETURN pg_catalog.jsonb_build_object(
        'outcome', 'replayed',
        'receipt', v_approval.result_json
      );
    END IF;
    RETURN pg_catalog.jsonb_build_object(
      'outcome', 'requires_reminder_dispatch',
      'order_id', v_approval.args_json->>'orderId'
    );
  END IF;

  -- Enforce current permission BEFORE replay or reading stored result_json.
  IF NOT private.merchant_agent_tool_permitted(
    v_actor, p_merchant_id, v_approval.tool_name, v_approval.args_json
  ) THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;

  IF v_approval.status = 'consumed' AND v_approval.idempotency_key = p_idempotency_key THEN
    RETURN pg_catalog.jsonb_build_object(
      'outcome', 'replayed',
      'receipt', v_approval.result_json
    );
  END IF;

  IF v_approval.status <> 'pending' THEN
    RETURN pg_catalog.jsonb_build_object(
      'outcome', 'already_finalized',
      'status', v_approval.status,
      'error_code', v_approval.error_code
    );
  END IF;

  IF v_approval.expires_at <= pg_catalog.clock_timestamp() THEN
    UPDATE private.merchant_agent_approvals
    SET status = 'expired', updated_at = pg_catalog.now()
    WHERE id = v_approval.id;
    RETURN pg_catalog.jsonb_build_object('outcome', 'expired');
  END IF;

  -- --------------------------------------------------------------------------
  -- Tool 1: updateOrderStatus (processing | delivered | cancelled)
  -- Canonical lock order: baci_order_payment advisory lock BEFORE orders FOR UPDATE
  -- --------------------------------------------------------------------------
  IF v_approval.tool_name = 'updateOrderStatus' THEN
    v_order_id := (v_approval.args_json->>'orderId')::uuid;
    v_target_status := v_approval.args_json->>'targetStatus';
    v_reason := NULLIF(pg_catalog.btrim(v_approval.args_json->>'reason'), '');

    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('baci_order_payment:' || v_order_id::text, 0)
    );

    SELECT * INTO v_order
    FROM public.orders
    WHERE id = v_order_id
      AND merchant_id = p_merchant_id
    FOR UPDATE;

    -- Recheck pilot and expiry after waiting on order locks.
    IF NOT private.is_merchant_agent_pilot_enabled(p_merchant_id) THEN
      RAISE EXCEPTION 'merchant_agent_pilot_disabled' USING ERRCODE = '42501';
    END IF;
    IF v_approval.expires_at <= pg_catalog.clock_timestamp() THEN
      UPDATE private.merchant_agent_approvals
      SET status = 'expired', updated_at = pg_catalog.now()
      WHERE id = v_approval.id;
      RETURN pg_catalog.jsonb_build_object('outcome', 'expired');
    END IF;

    IF NOT FOUND THEN
      UPDATE private.merchant_agent_approvals
      SET status = 'failed', error_code = 'ORDER_NOT_FOUND', updated_at = pg_catalog.now()
      WHERE id = v_approval.id;
      RETURN pg_catalog.jsonb_build_object('outcome', 'invalid_transition', 'error_code', 'ORDER_NOT_FOUND');
    END IF;

    IF COALESCE(v_order.shipping_status, '') IS DISTINCT FROM COALESCE(v_approval.expected_state_json->>'shipping_status', '')
       OR COALESCE(v_order.payment_status, '') IS DISTINCT FROM COALESCE(v_approval.expected_state_json->>'payment_status', '')
       OR (v_order.cancelled_at IS NOT NULL) IS DISTINCT FROM COALESCE((v_approval.expected_state_json->>'is_cancelled')::boolean, false)
       OR v_order.updated_at IS DISTINCT FROM (v_approval.expected_state_json->>'updated_at')::timestamptz THEN
      UPDATE private.merchant_agent_approvals
      SET status = 'stale', error_code = 'STALE_STATE', updated_at = pg_catalog.now()
      WHERE id = v_approval.id;
      RETURN pg_catalog.jsonb_build_object(
        'outcome', 'stale',
        'current_state', pg_catalog.jsonb_build_object(
          'shipping_status', v_order.shipping_status,
          'payment_status', v_order.payment_status,
          'cancelled_at', v_order.cancelled_at,
          'updated_at', v_order.updated_at
        )
      );
    END IF;

    -- Terminal cancelled guard (even when snapshot matched!)
    IF COALESCE(v_order.shipping_status, '') IN ('cancelled', 'canceled')
       OR COALESCE(v_order.payment_status, '') IN ('cancelled', 'canceled')
       OR v_order.cancelled_at IS NOT NULL THEN
      UPDATE private.merchant_agent_approvals
      SET status = 'failed', error_code = 'ORDER_TERMINAL_CANCELLED', updated_at = pg_catalog.now()
      WHERE id = v_approval.id;
      RETURN pg_catalog.jsonb_build_object('outcome', 'invalid_transition', 'error_code', 'ORDER_TERMINAL_CANCELLED');
    END IF;

    IF COALESCE(v_order.shipping_status, '') = 'returned' THEN
      UPDATE private.merchant_agent_approvals
      SET status = 'failed', error_code = 'ORDER_TERMINAL_RETURNED', updated_at = pg_catalog.now()
      WHERE id = v_approval.id;
      RETURN pg_catalog.jsonb_build_object('outcome', 'invalid_transition', 'error_code', 'ORDER_TERMINAL_RETURNED');
    END IF;

    IF COALESCE(v_order.shipping_status, '') IN ('delivered', 'fulfilled') THEN
      UPDATE private.merchant_agent_approvals
      SET status = 'failed', error_code = 'ORDER_ALREADY_DELIVERED', updated_at = pg_catalog.now()
      WHERE id = v_approval.id;
      RETURN pg_catalog.jsonb_build_object('outcome', 'invalid_transition', 'error_code', 'ORDER_ALREADY_DELIVERED');
    END IF;

    IF v_target_status = 'processing' THEN
      IF COALESCE(v_order.shipping_status, '') <> 'pending' THEN
        UPDATE private.merchant_agent_approvals
        SET status = 'failed', error_code = 'INVALID_STATUS_TRANSITION', updated_at = pg_catalog.now()
        WHERE id = v_approval.id;
        RETURN pg_catalog.jsonb_build_object('outcome', 'invalid_transition', 'error_code', 'INVALID_STATUS_TRANSITION');
      END IF;
      IF COALESCE(v_order.payment_status, '') <> 'paid' AND COALESCE(v_order.is_credit_order, false) IS NOT TRUE THEN
        UPDATE private.merchant_agent_approvals
        SET status = 'failed', error_code = 'PAYMENT_REQUIRED', updated_at = pg_catalog.now()
        WHERE id = v_approval.id;
        RETURN pg_catalog.jsonb_build_object('outcome', 'invalid_transition', 'error_code', 'PAYMENT_REQUIRED');
      END IF;
      UPDATE public.orders
      SET shipping_status = 'processing', updated_at = pg_catalog.now()
      WHERE id = v_order_id AND merchant_id = p_merchant_id;

    ELSIF v_target_status = 'delivered' THEN
      IF COALESCE(v_order.shipping_status, '') <> 'shipped' THEN
        UPDATE private.merchant_agent_approvals
        SET status = 'failed', error_code = 'ORDER_NOT_SHIPPED', updated_at = pg_catalog.now()
        WHERE id = v_approval.id;
        RETURN pg_catalog.jsonb_build_object('outcome', 'invalid_transition', 'error_code', 'ORDER_NOT_SHIPPED');
      END IF;
      UPDATE public.orders
      SET shipping_status = 'delivered', updated_at = pg_catalog.now()
      WHERE id = v_order_id AND merchant_id = p_merchant_id;

    ELSIF v_target_status = 'cancelled' THEN
      v_cancelled := public.cancel_order_as_merchant(v_order_id, v_reason, 'automatic');
      IF v_cancelled IS NOT TRUE THEN
        UPDATE private.merchant_agent_approvals
        SET status = 'failed', error_code = 'ORDER_TERMINAL_CANCELLED', updated_at = pg_catalog.now()
        WHERE id = v_approval.id;
        RETURN pg_catalog.jsonb_build_object('outcome', 'invalid_transition', 'error_code', 'ORDER_TERMINAL_CANCELLED');
      END IF;
    ELSE
      RAISE EXCEPTION 'invalid_target_status' USING ERRCODE = '22023';
    END IF;

    v_receipt := pg_catalog.jsonb_build_object(
      'toolName', 'updateOrderStatus',
      'orderId', v_order.id,
      'orderNumber', v_order.order_number,
      'previousStatus', v_order.shipping_status,
      'newStatus', v_target_status
    );

    UPDATE private.merchant_agent_approvals
    SET status = 'consumed',
        idempotency_key = p_idempotency_key,
        result_json = v_receipt,
        consumed_at = pg_catalog.now(),
        updated_at = pg_catalog.now()
    WHERE id = v_approval.id;

    RETURN pg_catalog.jsonb_build_object('outcome', 'executed', 'receipt', v_receipt);
  END IF;

  -- --------------------------------------------------------------------------
  -- Tool 2: selfFulfillOrder (routes through self_fulfill_order_with_wallet_release)
  -- Canonical lock order: merchant-shipping-order advisory lock BEFORE orders FOR UPDATE
  -- --------------------------------------------------------------------------
  IF v_approval.tool_name = 'selfFulfillOrder' THEN
    v_order_id := (v_approval.args_json->>'orderId')::uuid;
    v_carrier_name := COALESCE(NULLIF(pg_catalog.btrim(v_approval.args_json->>'carrierName'), ''), 'Self-Delivery');
    v_tracking_number := NULLIF(pg_catalog.btrim(v_approval.args_json->>'trackingNumber'), '');

    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('merchant-shipping-order:' || v_order_id::text, 0)
    );

    SELECT * INTO v_order
    FROM public.orders
    WHERE id = v_order_id
      AND merchant_id = p_merchant_id
    FOR UPDATE;

    IF NOT private.is_merchant_agent_pilot_enabled(p_merchant_id) THEN
      RAISE EXCEPTION 'merchant_agent_pilot_disabled' USING ERRCODE = '42501';
    END IF;

    IF v_approval.expires_at <= pg_catalog.clock_timestamp() THEN
      UPDATE private.merchant_agent_approvals
      SET status = 'expired', updated_at = pg_catalog.now()
      WHERE id = v_approval.id;
      RETURN pg_catalog.jsonb_build_object('outcome', 'expired');
    END IF;

    IF NOT FOUND THEN
      UPDATE private.merchant_agent_approvals
      SET status = 'failed', error_code = 'ORDER_NOT_FOUND', updated_at = pg_catalog.now()
      WHERE id = v_approval.id;
      RETURN pg_catalog.jsonb_build_object('outcome', 'invalid_transition', 'error_code', 'ORDER_NOT_FOUND');
    END IF;

    IF COALESCE(v_order.shipping_status, '') IS DISTINCT FROM COALESCE(v_approval.expected_state_json->>'shipping_status', '')
       OR COALESCE(v_order.payment_status, '') IS DISTINCT FROM COALESCE(v_approval.expected_state_json->>'payment_status', '')
       OR (v_order.cancelled_at IS NOT NULL) IS DISTINCT FROM COALESCE((v_approval.expected_state_json->>'is_cancelled')::boolean, false)
       OR v_order.updated_at IS DISTINCT FROM (v_approval.expected_state_json->>'updated_at')::timestamptz THEN
      UPDATE private.merchant_agent_approvals
      SET status = 'stale', error_code = 'STALE_STATE', updated_at = pg_catalog.now()
      WHERE id = v_approval.id;
      RETURN pg_catalog.jsonb_build_object(
        'outcome', 'stale',
        'current_state', pg_catalog.jsonb_build_object(
          'shipping_status', v_order.shipping_status,
          'payment_status', v_order.payment_status,
          'cancelled_at', v_order.cancelled_at,
          'updated_at', v_order.updated_at
        )
      );
    END IF;

    IF COALESCE(v_order.shipping_status, '') IN ('cancelled', 'canceled', 'returned', 'shipped', 'delivered', 'fulfilled')
       OR COALESCE(v_order.payment_status, '') IN ('cancelled', 'canceled')
       OR v_order.cancelled_at IS NOT NULL THEN
      UPDATE private.merchant_agent_approvals
      SET status = 'failed', error_code = 'ORDER_TERMINAL_OR_SHIPPED', updated_at = pg_catalog.now()
      WHERE id = v_approval.id;
      RETURN pg_catalog.jsonb_build_object('outcome', 'invalid_transition', 'error_code', 'ORDER_TERMINAL_OR_SHIPPED');
    END IF;

    v_self_fulfill_data := pg_catalog.jsonb_build_object(
      'trackingNumber', v_tracking_number,
      'dispatchPhone', NULLIF(pg_catalog.btrim(v_approval.args_json->>'dispatchPhone'), ''),
      'carrierName', v_carrier_name,
      'dispatchNotes', NULLIF(pg_catalog.btrim(v_approval.args_json->>'dispatchNotes'), ''),
      'fulfilledAt', pg_catalog.to_char(pg_catalog.now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'fulfilledBy', v_actor::text
    );

    PERFORM public.self_fulfill_order_with_wallet_release(
      v_order_id,
      v_self_fulfill_data,
      v_carrier_name,
      v_tracking_number
    );

    SELECT
      COALESCE(SUM(CASE WHEN c.funding_source <> 'platform' THEN c.charged_amount ELSE 0 END), 0),
      COALESCE(ARRAY_AGG(c.refund_transaction_id) FILTER (WHERE c.refund_transaction_id IS NOT NULL), '{}')
    INTO v_wallet_refunded, v_refund_tx_ids
    FROM public.merchant_shipping_charges AS c
    WHERE c.order_id = v_order_id
      AND c.merchant_id = p_merchant_id
      AND c.status = 'refunded'
      AND c.failure_code = 'SELF_FULFILL_BEFORE_SUBMISSION';

    v_receipt := pg_catalog.jsonb_build_object(
      'toolName', 'selfFulfillOrder',
      'orderId', v_order.id,
      'orderNumber', v_order.order_number,
      'customerId', v_order.customer_id,
      'carrierName', v_carrier_name,
      'trackingNumber', v_tracking_number,
      'newStatus', 'shipped',
      'walletRefundedAmount', v_wallet_refunded,
      'walletRefundTransactionIds', v_refund_tx_ids
    );

    UPDATE private.merchant_agent_approvals
    SET status = 'consumed',
        idempotency_key = p_idempotency_key,
        result_json = v_receipt,
        consumed_at = pg_catalog.now(),
        updated_at = pg_catalog.now()
    WHERE id = v_approval.id;

    RETURN pg_catalog.jsonb_build_object('outcome', 'executed', 'receipt', v_receipt);
  END IF;

  -- --------------------------------------------------------------------------
  -- Tool 3: adjustProductStockOrPrice (SIMPLE PRODUCTS ONLY)
  -- Lock order: public.products FOR UPDATE first -> verify non-variant -> lock anchor
  -- Matches save_mobile_admin_product_with_variants & restock_variant_inventory_units.
  -- --------------------------------------------------------------------------
  IF v_approval.tool_name = 'adjustProductStockOrPrice' THEN
    v_product_id := (v_approval.args_json->>'productId')::uuid;
    v_new_price := CASE
      WHEN (v_approval.args_json ? 'newPrice') AND (v_approval.args_json->>'newPrice') IS NOT NULL
      THEN (v_approval.args_json->>'newPrice')::numeric
      ELSE NULL
    END;
    v_new_stock := CASE
      WHEN (v_approval.args_json ? 'newStock') AND (v_approval.args_json->>'newStock') IS NOT NULL
      THEN (v_approval.args_json->>'newStock')::integer
      ELSE NULL
    END;

    SELECT * INTO v_product
    FROM public.products
    WHERE id = v_product_id
      AND merchant_id = p_merchant_id
    FOR UPDATE;

    IF NOT private.is_merchant_agent_pilot_enabled(p_merchant_id) THEN
      RAISE EXCEPTION 'merchant_agent_pilot_disabled' USING ERRCODE = '42501';
    END IF;

    IF v_approval.expires_at <= pg_catalog.clock_timestamp() THEN
      UPDATE private.merchant_agent_approvals
      SET status = 'expired', updated_at = pg_catalog.now()
      WHERE id = v_approval.id;
      RETURN pg_catalog.jsonb_build_object('outcome', 'expired');
    END IF;

    IF NOT FOUND THEN
      UPDATE private.merchant_agent_approvals
      SET status = 'failed', error_code = 'PRODUCT_NOT_FOUND', updated_at = pg_catalog.now()
      WHERE id = v_approval.id;
      RETURN pg_catalog.jsonb_build_object('outcome', 'invalid_operation', 'error_code', 'PRODUCT_NOT_FOUND');
    END IF;

    -- Reject ALL multi-variant products BEFORE touching product_variants.
    IF COALESCE(v_product.has_variants, false) IS TRUE
       OR COALESCE(v_product.variant_model, 'legacy') = 'sku_matrix' THEN
      UPDATE private.merchant_agent_approvals
      SET status = 'failed', error_code = 'VARIANT_PRODUCT_REQUIRES_PRODUCT_EDITOR', updated_at = pg_catalog.now()
      WHERE id = v_approval.id;
      RETURN pg_catalog.jsonb_build_object(
        'outcome', 'invalid_operation',
        'error_code', 'VARIANT_PRODUCT_REQUIRES_PRODUCT_EDITOR'
      );
    END IF;

    IF v_product.price IS DISTINCT FROM (v_approval.expected_state_json->>'price')::numeric
       OR private.resolve_merchant_agent_effective_parent_stock(v_product.stock_quantity, v_product.stock) IS DISTINCT FROM COALESCE((v_approval.expected_state_json->>'stock_quantity')::integer, 0)
       OR COALESCE(v_product.manage_stock, true) IS DISTINCT FROM COALESCE((v_approval.expected_state_json->>'manage_stock')::boolean, true)
       OR COALESCE(v_product.inventory_tracking_policy, 'off') IS DISTINCT FROM COALESCE(v_approval.expected_state_json->>'inventory_tracking_policy', 'off')
       OR v_product.updated_at IS DISTINCT FROM (v_approval.expected_state_json->>'updated_at')::timestamptz THEN
      UPDATE private.merchant_agent_approvals
      SET status = 'stale', error_code = 'STALE_STATE', updated_at = pg_catalog.now()
      WHERE id = v_approval.id;
      RETURN pg_catalog.jsonb_build_object(
        'outcome', 'stale',
        'current_state', pg_catalog.jsonb_build_object(
          'price', v_product.price,
          'stock', v_product.stock,
          'stock_quantity', v_product.stock_quantity,
          'manage_stock', v_product.manage_stock,
          'inventory_tracking_policy', v_product.inventory_tracking_policy,
          'updated_at', v_product.updated_at
        )
      );
    END IF;

    -- Lock hidden inventory anchor (if any) SECOND and resolve authoritative tracking mode.
    SELECT pv.id, pv.inventory_tracking_policy, pv.updated_at
    INTO v_anchor
    FROM public.product_variants AS pv
    WHERE pv.product_id = v_product.id
      AND pv.merchant_id = p_merchant_id
      AND (
        pv.id = v_product.inventory_anchor_variant_id
        OR COALESCE(pv.is_inventory_anchor, false) IS TRUE
      )
    ORDER BY (pv.id = v_product.inventory_anchor_variant_id) DESC, pv.id ASC
    LIMIT 1
    FOR UPDATE;

    IF NOT private.is_merchant_agent_pilot_enabled(p_merchant_id) THEN
      RAISE EXCEPTION 'merchant_agent_pilot_disabled' USING ERRCODE = '42501';
    END IF;
    IF v_approval.expires_at <= pg_catalog.clock_timestamp() THEN
      UPDATE private.merchant_agent_approvals
      SET status = 'expired', updated_at = pg_catalog.now()
      WHERE id = v_approval.id;
      RETURN pg_catalog.jsonb_build_object('outcome', 'expired');
    END IF;

    IF COALESCE(v_anchor.id::text, '') IS DISTINCT FROM COALESCE(v_approval.expected_state_json->>'anchor_variant_id', '')
       OR COALESCE(v_anchor.inventory_tracking_policy, '') IS DISTINCT FROM COALESCE(v_approval.expected_state_json->>'anchor_policy', '')
       OR (v_anchor.updated_at IS DISTINCT FROM NULLIF(v_approval.expected_state_json->>'anchor_updated_at', '')::timestamptz) THEN
      UPDATE private.merchant_agent_approvals
      SET status = 'stale', error_code = 'STALE_STATE', updated_at = pg_catalog.now()
      WHERE id = v_approval.id;
      RETURN pg_catalog.jsonb_build_object(
        'outcome', 'stale',
        'current_state', pg_catalog.jsonb_build_object(
          'anchor_variant_id', v_anchor.id,
          'anchor_policy', v_anchor.inventory_tracking_policy,
          'anchor_updated_at', v_anchor.updated_at
        )
      );
    END IF;

    v_tracking_mode := private.resolve_merchant_agent_effective_tracking(
      v_product.inventory_tracking_policy,
      v_anchor.inventory_tracking_policy,
      v_product.manage_stock
    );

    IF v_new_stock IS NOT NULL THEN
      IF v_tracking_mode IN ('serialized_strict', 'serialized_then_unlimited') THEN
        UPDATE private.merchant_agent_approvals
        SET status = 'failed', error_code = 'SERIALIZED_INVENTORY_REQUIRES_UNIT_RESTOCK', updated_at = pg_catalog.now()
        WHERE id = v_approval.id;
        RETURN pg_catalog.jsonb_build_object(
          'outcome', 'invalid_operation',
          'error_code', 'SERIALIZED_INVENTORY_REQUIRES_UNIT_RESTOCK'
        );
      END IF;
      IF v_tracking_mode = 'unmanaged' THEN
        UPDATE private.merchant_agent_approvals
        SET status = 'failed', error_code = 'STOCK_TRACKING_DISABLED', updated_at = pg_catalog.now()
        WHERE id = v_approval.id;
        RETURN pg_catalog.jsonb_build_object(
          'outcome', 'invalid_operation',
          'error_code', 'STOCK_TRACKING_DISABLED'
        );
      END IF;
      IF v_new_stock < 0 THEN
        RAISE EXCEPTION 'invalid_stock_value' USING ERRCODE = '22023';
      END IF;
    END IF;

    IF v_new_price IS NOT NULL AND v_new_price < 0 THEN
      RAISE EXCEPTION 'invalid_price_value' USING ERRCODE = '22023';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.product_offers AS po
      WHERE po.product_id = v_product.id
        AND po.merchant_id = p_merchant_id
        AND po.status = 'active'
    ) THEN
      UPDATE private.merchant_agent_approvals
      SET status = 'failed', error_code = 'CONDITION_OFFER_REQUIRES_PRODUCT_EDITOR', updated_at = pg_catalog.now()
      WHERE id = v_approval.id;
      RETURN pg_catalog.jsonb_build_object(
        'outcome', 'invalid_operation',
        'error_code', 'CONDITION_OFFER_REQUIRES_PRODUCT_EDITOR'
      );
    END IF;

    UPDATE public.products
    SET price = COALESCE(v_new_price, price),
        stock = COALESCE(v_new_stock, stock),
        stock_quantity = COALESCE(v_new_stock, stock_quantity),
        updated_at = pg_catalog.now()
    WHERE id = v_product.id
      AND merchant_id = p_merchant_id;

    -- Enqueue durable storefront cache invalidation inside the same transaction.
    PERFORM public.enqueue_storefront_cache_targets(
      p_merchant_id,
      NULL,
      NULL,
      CASE WHEN v_product.slug IS NOT NULL THEN ARRAY[v_product.slug] ELSE '{}'::text[] END
    );

    v_receipt := pg_catalog.jsonb_build_object(
      'toolName', 'adjustProductStockOrPrice',
      'productId', v_product.id,
      'productName', v_product.name,
      'slug', v_product.slug,
      'trackingMode', v_tracking_mode,
      'previousPrice', v_product.price,
      'newPrice', COALESCE(v_new_price, v_product.price),
      'previousStock', private.resolve_merchant_agent_effective_parent_stock(v_product.stock_quantity, v_product.stock),
      'newStock', COALESCE(v_new_stock, private.resolve_merchant_agent_effective_parent_stock(v_product.stock_quantity, v_product.stock))
    );

    UPDATE private.merchant_agent_approvals
    SET status = 'consumed',
        idempotency_key = p_idempotency_key,
        result_json = v_receipt,
        consumed_at = pg_catalog.now(),
        updated_at = pg_catalog.now()
    WHERE id = v_approval.id;

    RETURN pg_catalog.jsonb_build_object('outcome', 'executed', 'receipt', v_receipt);
  END IF;

  RAISE EXCEPTION 'unsupported_tool' USING ERRCODE = '22023';
END;
$$;
ALTER FUNCTION public.execute_merchant_agent_db_approval(uuid, uuid, text, jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.execute_merchant_agent_db_approval(uuid, uuid, text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.execute_merchant_agent_db_approval(uuid, uuid, text, jsonb)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.reject_merchant_agent_approval(
  p_approval_id uuid,
  p_merchant_id uuid,
  p_server_proof jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_proof_hash text;
  v_approval private.merchant_agent_approvals%ROWTYPE;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;

  IF p_approval_id IS NULL OR p_merchant_id IS NULL THEN
    RAISE EXCEPTION 'invalid_reject_input' USING ERRCODE = '22023';
  END IF;

  IF NOT private.is_merchant_agent_pilot_enabled(p_merchant_id) THEN
    RAISE EXCEPTION 'merchant_agent_pilot_disabled' USING ERRCODE = '42501';
  END IF;

  v_proof_hash := private.merchant_agent_payload_hash(
    pg_catalog.jsonb_build_object(
      'approval_id', p_approval_id::text,
      'merchant_id', p_merchant_id::text
    )
  );

  IF NOT private.verify_merchant_agent_server_proof(
    p_server_proof,
    'reject_approval',
    p_merchant_id,
    v_actor,
    v_proof_hash
  ) THEN
    RAISE EXCEPTION 'invalid_server_proof' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_agent_approval:' || p_approval_id::text, 0)
  );

  SELECT * INTO v_approval
  FROM private.merchant_agent_approvals
  WHERE id = p_approval_id
    AND merchant_id = p_merchant_id
    AND user_id = v_actor
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'not_found');
  END IF;

  IF v_approval.status <> 'pending' THEN
    RETURN pg_catalog.jsonb_build_object(
      'outcome', 'already_finalized',
      'status', v_approval.status
    );
  END IF;

  UPDATE private.merchant_agent_approvals
  SET status = 'rejected', updated_at = pg_catalog.now()
  WHERE id = v_approval.id;

  RETURN pg_catalog.jsonb_build_object('outcome', 'rejected');
END;
$$;
ALTER FUNCTION public.reject_merchant_agent_approval(uuid, uuid, jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.reject_merchant_agent_approval(uuid, uuid, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reject_merchant_agent_approval(uuid, uuid, jsonb)
  TO authenticated;

-- ============================================================================
-- 5. DURABLE ZEPTOMAIL REMINDER DISPATCH STATE MACHINE (3 RPCS)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.begin_merchant_agent_reminder_dispatch(
  p_approval_id uuid,
  p_merchant_id uuid,
  p_idempotency_key text,
  p_payment_link text,
  p_dva_summary jsonb,
  p_server_proof jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_proof_hash text;
  v_approval private.merchant_agent_approvals%ROWTYPE;
  v_dispatch private.merchant_agent_reminder_dispatches%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_order_id uuid;
  v_attempt_id uuid := pg_catalog.gen_random_uuid();
  v_client_ref text;
  v_recipient_email text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;

  IF p_approval_id IS NULL OR p_merchant_id IS NULL
     OR NULLIF(pg_catalog.btrim(p_idempotency_key), '') IS NULL
     OR NULLIF(pg_catalog.btrim(p_payment_link), '') IS NULL THEN
    RAISE EXCEPTION 'invalid_reminder_begin_input' USING ERRCODE = '22023';
  END IF;

  IF NOT private.is_merchant_agent_pilot_enabled(p_merchant_id) THEN
    RAISE EXCEPTION 'merchant_agent_pilot_disabled' USING ERRCODE = '42501';
  END IF;

  -- Enforce current permission BEFORE replay or reading stored result_json.
  IF NOT public.check_staff_permission(v_actor, p_merchant_id, 'orders', 'edit') THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;

  v_proof_hash := private.merchant_agent_payload_hash(
    pg_catalog.jsonb_build_object(
      'approval_id', p_approval_id::text,
      'dva_summary', COALESCE(p_dva_summary, 'null'::jsonb),
      'idempotency_key', p_idempotency_key,
      'merchant_id', p_merchant_id::text,
      'payment_link', p_payment_link
    )
  );

  IF NOT private.verify_merchant_agent_server_proof(
    p_server_proof,
    'begin_reminder',
    p_merchant_id,
    v_actor,
    v_proof_hash
  ) THEN
    RAISE EXCEPTION 'invalid_server_proof' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_agent_approval:' || p_approval_id::text, 0)
  );

  SELECT * INTO v_approval
  FROM private.merchant_agent_approvals
  WHERE id = p_approval_id
    AND merchant_id = p_merchant_id
    AND user_id = v_actor
    AND tool_name = 'sendPaymentReminder'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'not_found');
  END IF;

  SELECT * INTO v_dispatch
  FROM private.merchant_agent_reminder_dispatches
  WHERE approval_id = v_approval.id
  FOR UPDATE;

  IF v_approval.status = 'consumed' AND v_approval.idempotency_key = p_idempotency_key THEN
    RETURN pg_catalog.jsonb_build_object(
      'outcome', 'replayed',
      'receipt', v_approval.result_json
    );
  END IF;

  IF FOUND AND v_dispatch.dispatch_state IN ('transport_dispatched', 'delivery_uncertain') THEN
    UPDATE private.merchant_agent_reminder_dispatches
    SET dispatch_state = 'delivery_uncertain', updated_at = pg_catalog.now()
    WHERE approval_id = v_approval.id;
    UPDATE private.merchant_agent_approvals
    SET status = 'delivery_uncertain', updated_at = pg_catalog.now()
    WHERE id = v_approval.id;

    RETURN pg_catalog.jsonb_build_object(
      'outcome', 'delivery_uncertain',
      'client_reference', v_dispatch.client_reference,
      'payment_link', v_dispatch.payment_link,
      'dva_summary', v_dispatch.dva_summary
    );
  END IF;

  IF FOUND AND v_dispatch.dispatch_state = 'claimed' THEN
    IF v_dispatch.claim_expires_at > pg_catalog.clock_timestamp() THEN
      RETURN pg_catalog.jsonb_build_object('outcome', 'in_progress');
    END IF;
    -- Bounded recovery only for same idempotency_key before approval expiry
    IF v_approval.idempotency_key IS DISTINCT FROM p_idempotency_key THEN
      RETURN pg_catalog.jsonb_build_object(
        'outcome', 'already_finalized',
        'status', v_approval.status
      );
    END IF;
  ELSIF FOUND AND v_dispatch.dispatch_state = 'failed_before_dispatch' THEN
    -- Bounded recovery for a confirmed pre-send failure on the same idempotency_key
    IF v_approval.idempotency_key IS DISTINCT FROM p_idempotency_key THEN
      RETURN pg_catalog.jsonb_build_object(
        'outcome', 'already_finalized',
        'status', v_approval.status
      );
    END IF;
  ELSIF v_approval.status <> 'pending' THEN
    RETURN pg_catalog.jsonb_build_object(
      'outcome', 'already_finalized',
      'status', v_approval.status,
      'error_code', v_approval.error_code
    );
  END IF;

  IF v_approval.expires_at <= pg_catalog.clock_timestamp() THEN
    UPDATE private.merchant_agent_approvals
    SET status = 'expired', updated_at = pg_catalog.now()
    WHERE id = v_approval.id;
    RETURN pg_catalog.jsonb_build_object('outcome', 'expired');
  END IF;

  v_order_id := (v_approval.args_json->>'orderId')::uuid;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_order_payment:' || v_order_id::text, 0)
  );

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = v_order_id
    AND merchant_id = p_merchant_id
  FOR UPDATE;

  IF NOT private.is_merchant_agent_pilot_enabled(p_merchant_id) THEN
    RAISE EXCEPTION 'merchant_agent_pilot_disabled' USING ERRCODE = '42501';
  END IF;

  IF v_approval.expires_at <= pg_catalog.clock_timestamp() THEN
    UPDATE private.merchant_agent_approvals
    SET status = 'expired', updated_at = pg_catalog.now()
    WHERE id = v_approval.id;
    RETURN pg_catalog.jsonb_build_object('outcome', 'expired');
  END IF;

  IF NOT FOUND THEN
    UPDATE private.merchant_agent_approvals
    SET status = 'failed', error_code = 'ORDER_NOT_FOUND', updated_at = pg_catalog.now()
    WHERE id = v_approval.id;
    RETURN pg_catalog.jsonb_build_object('outcome', 'already_finalized', 'status', 'failed', 'error_code', 'ORDER_NOT_FOUND');
  END IF;

  v_recipient_email := NULLIF(pg_catalog.btrim(v_order.customer_email), '');

  IF COALESCE(v_order.payment_status, '') IS DISTINCT FROM COALESCE(v_approval.expected_state_json->>'payment_status', '')
     OR COALESCE(v_order.shipping_status, '') IS DISTINCT FROM COALESCE(v_approval.expected_state_json->>'shipping_status', '')
     OR (v_order.cancelled_at IS NOT NULL) IS DISTINCT FROM COALESCE((v_approval.expected_state_json->>'is_cancelled')::boolean, false)
     OR COALESCE(v_recipient_email, '') IS DISTINCT FROM COALESCE(v_approval.expected_state_json->>'customer_email', '')
     OR v_order.updated_at IS DISTINCT FROM (v_approval.expected_state_json->>'updated_at')::timestamptz
     OR COALESCE(v_order.payment_status, '') IN ('paid', 'cancelled', 'canceled', 'refunded')
     OR COALESCE(v_order.shipping_status, '') IN ('cancelled', 'canceled')
     OR v_order.cancelled_at IS NOT NULL THEN
    UPDATE private.merchant_agent_approvals
    SET status = 'stale', error_code = 'STALE_STATE', updated_at = pg_catalog.now()
    WHERE id = v_approval.id;
    RETURN pg_catalog.jsonb_build_object(
      'outcome', 'stale',
      'current_state', pg_catalog.jsonb_build_object(
        'payment_status', v_order.payment_status,
        'shipping_status', v_order.shipping_status,
        'cancelled_at', v_order.cancelled_at,
        'customer_email', v_recipient_email,
        'updated_at', v_order.updated_at
      )
    );
  END IF;

  v_client_ref := 'agent-reminder:' || v_approval.id::text;

  INSERT INTO private.merchant_agent_reminder_dispatches (
    approval_id,
    attempt_id,
    merchant_id,
    order_id,
    recipient_email,
    client_reference,
    dispatch_state,
    claim_expires_at,
    payment_link,
    dva_summary
  ) VALUES (
    v_approval.id,
    v_attempt_id,
    p_merchant_id,
    v_order.id,
    v_recipient_email,
    v_client_ref,
    'claimed',
    pg_catalog.now() + interval '45 seconds',
    p_payment_link,
    p_dva_summary
  )
  ON CONFLICT (approval_id) DO UPDATE
  SET attempt_id = EXCLUDED.attempt_id,
      recipient_email = EXCLUDED.recipient_email,
      dispatch_state = 'claimed',
      claim_expires_at = EXCLUDED.claim_expires_at,
      payment_link = EXCLUDED.payment_link,
      dva_summary = EXCLUDED.dva_summary,
      updated_at = pg_catalog.now();

  UPDATE private.merchant_agent_approvals
  SET status = 'executing',
      idempotency_key = p_idempotency_key,
      updated_at = pg_catalog.now()
  WHERE id = v_approval.id;

  RETURN pg_catalog.jsonb_build_object(
    'outcome', 'claimed',
    'attempt_id', v_attempt_id,
    'client_reference', v_client_ref,
    'recipient_email', v_recipient_email,
    'order_snapshot', pg_catalog.jsonb_build_object(
      'id', v_order.id,
      'order_number', v_order.order_number,
      'customer_name', v_order.customer_name,
      'customer_email', v_recipient_email,
      'customer_phone', v_order.customer_phone,
      'total', v_order.total,
      'amount_paid', COALESCE(v_order.amount_paid, 0),
      'currency', COALESCE(v_order.currency, 'NGN')
    )
  );
END;
$$;
ALTER FUNCTION public.begin_merchant_agent_reminder_dispatch(uuid, uuid, text, text, jsonb, jsonb)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.begin_merchant_agent_reminder_dispatch(uuid, uuid, text, text, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.begin_merchant_agent_reminder_dispatch(uuid, uuid, text, text, jsonb, jsonb)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.mark_merchant_agent_reminder_dispatched(
  p_approval_id uuid,
  p_merchant_id uuid,
  p_attempt_id uuid,
  p_server_proof jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_proof_hash text;
  v_approval private.merchant_agent_approvals%ROWTYPE;
  v_dispatch private.merchant_agent_reminder_dispatches%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_live_email text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;

  IF p_approval_id IS NULL OR p_merchant_id IS NULL OR p_attempt_id IS NULL THEN
    RAISE EXCEPTION 'invalid_dispatch_mark_input' USING ERRCODE = '22023';
  END IF;

  IF NOT private.is_merchant_agent_pilot_enabled(p_merchant_id) THEN
    RAISE EXCEPTION 'merchant_agent_pilot_disabled' USING ERRCODE = '42501';
  END IF;

  IF NOT public.check_staff_permission(v_actor, p_merchant_id, 'orders', 'edit') THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;

  v_proof_hash := private.merchant_agent_payload_hash(
    pg_catalog.jsonb_build_object(
      'approval_id', p_approval_id::text,
      'attempt_id', p_attempt_id::text,
      'merchant_id', p_merchant_id::text
    )
  );

  IF NOT private.verify_merchant_agent_server_proof(
    p_server_proof,
    'mark_reminder_dispatched',
    p_merchant_id,
    v_actor,
    v_proof_hash
  ) THEN
    RAISE EXCEPTION 'invalid_server_proof' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_agent_approval:' || p_approval_id::text, 0)
  );

  SELECT * INTO v_approval
  FROM private.merchant_agent_approvals
  WHERE id = p_approval_id
    AND merchant_id = p_merchant_id
    AND user_id = v_actor
    AND tool_name = 'sendPaymentReminder'
  FOR UPDATE;

  IF NOT FOUND OR v_approval.status <> 'executing' OR v_approval.expires_at <= pg_catalog.clock_timestamp() THEN
    RETURN pg_catalog.jsonb_build_object('admitted', false, 'reason', 'claim_invalid_or_expired');
  END IF;

  SELECT * INTO v_dispatch
  FROM private.merchant_agent_reminder_dispatches
  WHERE approval_id = v_approval.id
    AND merchant_id = p_merchant_id
  FOR UPDATE;

  IF NOT FOUND
     OR v_dispatch.attempt_id IS DISTINCT FROM p_attempt_id
     OR v_dispatch.dispatch_state <> 'claimed'
     OR v_dispatch.claim_expires_at <= pg_catalog.clock_timestamp() THEN
    RETURN pg_catalog.jsonb_build_object('admitted', false, 'reason', 'claim_invalid_or_expired');
  END IF;

  -- Reacquire canonical order payment/cancellation advisory lock BEFORE orders FOR UPDATE
  -- and re-verify eligibility + recipient + deadlines right before ZeptoMail socket dispatch.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_order_payment:' || v_dispatch.order_id::text, 0)
  );

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = v_dispatch.order_id
    AND merchant_id = p_merchant_id
  FOR UPDATE;

  IF NOT private.is_merchant_agent_pilot_enabled(p_merchant_id) THEN
    RAISE EXCEPTION 'merchant_agent_pilot_disabled' USING ERRCODE = '42501';
  END IF;

  IF v_approval.expires_at <= pg_catalog.clock_timestamp()
     OR v_dispatch.claim_expires_at <= pg_catalog.clock_timestamp() THEN
    RETURN pg_catalog.jsonb_build_object('admitted', false, 'reason', 'claim_invalid_or_expired');
  END IF;

  v_live_email := CASE WHEN FOUND THEN NULLIF(pg_catalog.btrim(v_order.customer_email), '') ELSE NULL END;

  IF NOT FOUND
     OR COALESCE(v_order.payment_status, '') IS DISTINCT FROM COALESCE(v_approval.expected_state_json->>'payment_status', '')
     OR COALESCE(v_order.shipping_status, '') IS DISTINCT FROM COALESCE(v_approval.expected_state_json->>'shipping_status', '')
     OR (v_order.cancelled_at IS NOT NULL) IS DISTINCT FROM COALESCE((v_approval.expected_state_json->>'is_cancelled')::boolean, false)
     OR v_order.updated_at IS DISTINCT FROM (v_approval.expected_state_json->>'updated_at')::timestamptz
     OR COALESCE(v_live_email, '') IS DISTINCT FROM COALESCE(v_dispatch.recipient_email, '')
     OR COALESCE(v_order.payment_status, '') IN ('paid', 'cancelled', 'canceled', 'refunded')
     OR COALESCE(v_order.shipping_status, '') IN ('cancelled', 'canceled')
     OR v_order.cancelled_at IS NOT NULL THEN
    UPDATE private.merchant_agent_reminder_dispatches
    SET dispatch_state = 'failed_before_dispatch', updated_at = pg_catalog.now()
    WHERE approval_id = v_approval.id;

    UPDATE private.merchant_agent_approvals
    SET status = 'stale', error_code = 'STALE_STATE_BEFORE_DISPATCH', updated_at = pg_catalog.now()
    WHERE id = v_approval.id;

    RETURN pg_catalog.jsonb_build_object(
      'admitted', false,
      'reason', 'stale_state',
      'current_state', CASE WHEN FOUND THEN pg_catalog.jsonb_build_object(
        'payment_status', v_order.payment_status,
        'shipping_status', v_order.shipping_status,
        'cancelled_at', v_order.cancelled_at,
        'customer_email', v_live_email,
        'updated_at', v_order.updated_at
      ) ELSE NULL END
    );
  END IF;

  UPDATE private.merchant_agent_reminder_dispatches
  SET dispatch_state = 'transport_dispatched', updated_at = pg_catalog.now()
  WHERE approval_id = v_approval.id;

  RETURN pg_catalog.jsonb_build_object('admitted', true);
END;
$$;
ALTER FUNCTION public.mark_merchant_agent_reminder_dispatched(uuid, uuid, uuid, jsonb)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.mark_merchant_agent_reminder_dispatched(uuid, uuid, uuid, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.mark_merchant_agent_reminder_dispatched(uuid, uuid, uuid, jsonb)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.complete_merchant_agent_reminder_dispatch(
  p_approval_id uuid,
  p_merchant_id uuid,
  p_attempt_id uuid,
  p_outcome text,
  p_provider_message_id text,
  p_receipt_json jsonb,
  p_server_proof jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_proof_hash text;
  v_approval private.merchant_agent_approvals%ROWTYPE;
  v_dispatch private.merchant_agent_reminder_dispatches%ROWTYPE;
  v_reminder_id uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;

  IF p_approval_id IS NULL OR p_merchant_id IS NULL OR p_attempt_id IS NULL
     OR p_outcome NOT IN ('accepted', 'failed_before_dispatch', 'delivery_uncertain') THEN
    RAISE EXCEPTION 'invalid_reminder_complete_input' USING ERRCODE = '22023';
  END IF;

  IF NOT private.is_merchant_agent_pilot_enabled(p_merchant_id) THEN
    RAISE EXCEPTION 'merchant_agent_pilot_disabled' USING ERRCODE = '42501';
  END IF;

  IF NOT public.check_staff_permission(v_actor, p_merchant_id, 'orders', 'edit') THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;

  v_proof_hash := private.merchant_agent_payload_hash(
    pg_catalog.jsonb_build_object(
      'approval_id', p_approval_id::text,
      'attempt_id', p_attempt_id::text,
      'merchant_id', p_merchant_id::text,
      'outcome', p_outcome,
      'provider_message_id', COALESCE(p_provider_message_id, ''),
      'receipt_json', COALESCE(p_receipt_json, 'null'::jsonb)
    )
  );

  IF NOT private.verify_merchant_agent_server_proof(
    p_server_proof,
    'complete_reminder',
    p_merchant_id,
    v_actor,
    v_proof_hash
  ) THEN
    RAISE EXCEPTION 'invalid_server_proof' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_agent_approval:' || p_approval_id::text, 0)
  );

  SELECT * INTO v_approval
  FROM private.merchant_agent_approvals
  WHERE id = p_approval_id
    AND merchant_id = p_merchant_id
    AND user_id = v_actor
    AND tool_name = 'sendPaymentReminder'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'not_found');
  END IF;

  SELECT * INTO v_dispatch
  FROM private.merchant_agent_reminder_dispatches
  WHERE approval_id = v_approval.id
    AND merchant_id = p_merchant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'not_found');
  END IF;

  -- Replay-safe completion: never inserts a second order_reminders row.
  IF v_dispatch.dispatch_state = 'accepted'
     AND v_approval.status = 'consumed'
     AND v_dispatch.order_reminder_id IS NOT NULL THEN
    RETURN pg_catalog.jsonb_build_object(
      'outcome', 'already_completed',
      'receipt', v_approval.result_json
    );
  END IF;

  IF v_dispatch.attempt_id IS DISTINCT FROM p_attempt_id THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'stale_attempt');
  END IF;

  IF p_outcome = 'accepted' THEN
    -- Allow matching attempt_id to finalize even if a concurrent retry flipped the
    -- in-flight dispatch to 'delivery_uncertain' while the provider call was running.
    IF v_dispatch.dispatch_state NOT IN ('transport_dispatched', 'delivery_uncertain') THEN
      RETURN pg_catalog.jsonb_build_object('outcome', 'invalid_state', 'dispatch_state', v_dispatch.dispatch_state);
    END IF;

    INSERT INTO public.order_reminders (order_id, channel, payment_link)
    VALUES (
      v_dispatch.order_id,
      CASE WHEN v_dispatch.recipient_email IS NOT NULL THEN 'email' ELSE 'whatsapp' END,
      v_dispatch.payment_link
    )
    RETURNING id INTO v_reminder_id;

    UPDATE private.merchant_agent_reminder_dispatches
    SET dispatch_state = 'accepted',
        order_reminder_id = v_reminder_id,
        provider_message_id = NULLIF(pg_catalog.btrim(p_provider_message_id), ''),
        updated_at = pg_catalog.now()
    WHERE approval_id = v_approval.id;

    UPDATE private.merchant_agent_approvals
    SET status = 'consumed',
        result_json = p_receipt_json,
        consumed_at = pg_catalog.now(),
        updated_at = pg_catalog.now()
    WHERE id = v_approval.id;

    RETURN pg_catalog.jsonb_build_object(
      'outcome', 'executed',
      'order_reminder_id', v_reminder_id,
      'receipt', p_receipt_json
    );
  END IF;

  IF p_outcome = 'failed_before_dispatch' THEN
    -- Allow matching attempt_id to record a confirmed pre-send failure even if
    -- a concurrent retry flipped the in-flight dispatch to 'delivery_uncertain'.
    IF v_dispatch.dispatch_state NOT IN ('claimed', 'transport_dispatched', 'delivery_uncertain') THEN
      RETURN pg_catalog.jsonb_build_object('outcome', 'invalid_state', 'dispatch_state', v_dispatch.dispatch_state);
    END IF;

    UPDATE private.merchant_agent_reminder_dispatches
    SET dispatch_state = 'failed_before_dispatch', updated_at = pg_catalog.now()
    WHERE approval_id = v_approval.id;

    UPDATE private.merchant_agent_approvals
    SET status = 'failed', error_code = 'FAILED_BEFORE_DISPATCH', updated_at = pg_catalog.now()
    WHERE id = v_approval.id;

    RETURN pg_catalog.jsonb_build_object('outcome', 'failed_before_dispatch');
  END IF;

  -- p_outcome = 'delivery_uncertain'
  IF v_dispatch.dispatch_state <> 'transport_dispatched' THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'invalid_state', 'dispatch_state', v_dispatch.dispatch_state);
  END IF;

  UPDATE private.merchant_agent_reminder_dispatches
  SET dispatch_state = 'delivery_uncertain', updated_at = pg_catalog.now()
  WHERE approval_id = v_approval.id;

  UPDATE private.merchant_agent_approvals
  SET status = 'delivery_uncertain', error_code = 'DELIVERY_UNCERTAIN', updated_at = pg_catalog.now()
  WHERE id = v_approval.id;

  RETURN pg_catalog.jsonb_build_object(
    'outcome', 'delivery_uncertain',
    'client_reference', v_dispatch.client_reference,
    'payment_link', v_dispatch.payment_link,
    'dva_summary', v_dispatch.dva_summary
  );
END;
$$;
ALTER FUNCTION public.complete_merchant_agent_reminder_dispatch(uuid, uuid, uuid, text, text, jsonb, jsonb)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.complete_merchant_agent_reminder_dispatch(uuid, uuid, uuid, text, text, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.complete_merchant_agent_reminder_dispatch(uuid, uuid, uuid, text, text, jsonb, jsonb)
  TO authenticated;

-- ============================================================================
-- 6. ATOMIC, IDEMPOTENT DRAFT WRITE RPCS (SERVER-PROOF + SQL-DERIVED HASH)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.create_merchant_manual_order_idempotent(
  p_merchant_id uuid,
  p_idempotency_key text,
  p_order_payload jsonb,
  p_items jsonb,
  p_server_proof jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_request_hash text;
  v_existing private.merchant_agent_idempotency%ROWTYPE;
  v_branch_id uuid;
  v_customer_id uuid;
  v_item jsonb;
  v_product_id uuid;
  v_variant_id uuid;
  v_qty integer;
  v_unit_price numeric;
  v_subtotal numeric := 0;
  v_discount numeric;
  v_shipping_fee numeric;
  v_tax_amount numeric;
  v_total numeric;
  v_payment_status text;
  v_partial_amount numeric;
  v_amount_paid numeric;
  v_order_id uuid;
  v_order_number text;
  v_response jsonb;
  v_stock_item record;
  v_prod record;
  v_variant record;
  v_variant_stock_sum integer;
  v_post_tax_amount numeric;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;

  IF p_merchant_id IS NULL
     OR NULLIF(pg_catalog.btrim(p_idempotency_key), '') IS NULL
     OR p_order_payload IS NULL OR pg_catalog.jsonb_typeof(p_order_payload) <> 'object'
     OR p_items IS NULL OR pg_catalog.jsonb_typeof(p_items) <> 'array'
     OR pg_catalog.jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'invalid_manual_order_input' USING ERRCODE = '22023';
  END IF;

  IF NOT private.is_merchant_agent_pilot_enabled(p_merchant_id) THEN
    RAISE EXCEPTION 'merchant_agent_pilot_disabled' USING ERRCODE = '42501';
  END IF;

  -- Enforce permission BEFORE checking replay or writing.
  IF NOT public.check_staff_permission(v_actor, p_merchant_id, 'orders', 'create') THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;

  -- Derive canonical request hash IN SQL directly from exact submitted arguments.
  v_request_hash := private.merchant_agent_payload_hash(
    pg_catalog.jsonb_build_object(
      'items', p_items,
      'order', p_order_payload
    )
  );

  IF NOT private.verify_merchant_agent_server_proof(
    p_server_proof,
    'create_order',
    p_merchant_id,
    v_actor,
    v_request_hash
  ) THEN
    RAISE EXCEPTION 'invalid_server_proof' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_agent_order:' || p_merchant_id::text || ':' || p_idempotency_key, 0)
  );

  SELECT * INTO v_existing
  FROM private.merchant_agent_idempotency
  WHERE merchant_id = p_merchant_id
    AND user_id = v_actor
    AND action_type = 'create_order'
    AND idempotency_key = p_idempotency_key
  FOR UPDATE;

  IF FOUND THEN
    IF private.compare_merchant_agent_hex(v_existing.request_hash, v_request_hash) THEN
      RETURN pg_catalog.jsonb_build_object(
        'outcome', 'replay',
        'response', v_existing.response_json
      );
    END IF;
    RETURN pg_catalog.jsonb_build_object(
      'outcome', 'conflict',
      'error_code', 'IDEMPOTENCY_KEY_CONFLICT'
    );
  END IF;

  -- Validate tenant ownership of branch, customer, products, and variants.
  v_branch_id := NULLIF(p_order_payload->>'branch_id', '')::uuid;
  IF v_branch_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.branches AS b
    WHERE b.id = v_branch_id
      AND b.merchant_id = p_merchant_id
      AND COALESCE(b.active, true) IS TRUE
  ) THEN
    RAISE EXCEPTION 'branch_not_owned' USING ERRCODE = '42501';
  END IF;

  v_customer_id := NULLIF(p_order_payload->>'customer_id', '')::uuid;
  IF v_customer_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.customers AS c
    WHERE c.id = v_customer_id
      AND c.merchant_id = p_merchant_id
  ) THEN
    RAISE EXCEPTION 'customer_not_owned' USING ERRCODE = '42501';
  END IF;

  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_items) LOOP
    v_qty := (v_item->>'quantity')::integer;
    v_unit_price := (v_item->>'price')::numeric;
    IF v_qty IS NULL OR v_qty <= 0 OR v_unit_price IS NULL OR v_unit_price < 0 THEN
      RAISE EXCEPTION 'invalid_order_item' USING ERRCODE = '22023';
    END IF;

    v_product_id := NULLIF(v_item->>'product_id', '')::uuid;
    v_variant_id := NULLIF(v_item->>'variant_id', '')::uuid;

    IF v_product_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.products AS p
      WHERE p.id = v_product_id
        AND p.merchant_id = p_merchant_id
    ) THEN
      RAISE EXCEPTION 'product_not_owned' USING ERRCODE = '42501';
    END IF;

    IF v_variant_id IS NOT NULL THEN
      IF v_product_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.product_variants AS pv
        WHERE pv.id = v_variant_id
          AND pv.product_id = v_product_id
          AND pv.merchant_id = p_merchant_id
          AND COALESCE(pv.is_inventory_anchor, false) IS FALSE
      ) THEN
        RAISE EXCEPTION 'variant_not_owned' USING ERRCODE = '42501';
      END IF;
    END IF;

    v_subtotal := v_subtotal + pg_catalog.round(v_unit_price * v_qty, 2);
  END LOOP;

  -- Server-side total calculation
  v_discount := COALESCE((p_order_payload->>'discount_amount')::numeric, 0);
  v_shipping_fee := COALESCE((p_order_payload->>'shipping_fee')::numeric, 0);
  v_tax_amount := COALESCE((p_order_payload->>'tax_amount')::numeric, 0);

  IF v_discount < 0 OR v_discount > v_subtotal OR v_shipping_fee < 0 OR v_tax_amount < 0 THEN
    RAISE EXCEPTION 'invalid_order_totals' USING ERRCODE = '22023';
  END IF;

  v_total := GREATEST(0, pg_catalog.round(v_subtotal - v_discount + v_shipping_fee + v_tax_amount, 2));
  v_payment_status := COALESCE(NULLIF(p_order_payload->>'payment_status', ''), 'unpaid');
  IF v_payment_status NOT IN ('unpaid', 'partially_paid', 'paid') THEN
    RAISE EXCEPTION 'invalid_payment_status' USING ERRCODE = '22023';
  END IF;

  IF v_payment_status = 'paid' THEN
    v_amount_paid := v_total;
  ELSIF v_payment_status = 'partially_paid' THEN
    v_partial_amount := COALESCE((p_order_payload->>'partial_amount')::numeric, 0);
    IF v_partial_amount <= 0 OR v_partial_amount >= v_total THEN
      RAISE EXCEPTION 'invalid_partial_amount' USING ERRCODE = '22023';
    END IF;
    v_amount_paid := pg_catalog.round(v_partial_amount, 2);
  ELSE
    v_amount_paid := 0;
  END IF;

  v_order_number := COALESCE(
    NULLIF(pg_catalog.btrim(p_order_payload->>'order_number'), ''),
    'ORD-' || pg_catalog.to_char(pg_catalog.now() AT TIME ZONE 'UTC', 'YYYYMMDD')
      || '-' || pg_catalog.upper(pg_catalog.substr(pg_catalog.md5(pg_catalog.gen_random_uuid()::text), 1, 6))
  );

  INSERT INTO public.orders (
    merchant_id,
    branch_id,
    customer_id,
    customer_name,
    customer_email,
    customer_phone,
    order_number,
    subtotal,
    discount_amount,
    shipping_fee,
    tax_amount,
    total,
    amount_paid,
    currency,
    payment_status,
    payment_method,
    shipping_status,
    shipping_address,
    source,
    notes,
    recorded_by_user_id
  ) VALUES (
    p_merchant_id,
    v_branch_id,
    v_customer_id,
    COALESCE(NULLIF(pg_catalog.btrim(p_order_payload->>'customer_name'), ''), 'Walk-in Customer'),
    NULLIF(pg_catalog.btrim(p_order_payload->>'customer_email'), ''),
    NULLIF(pg_catalog.btrim(p_order_payload->>'customer_phone'), ''),
    v_order_number,
    v_subtotal,
    v_discount,
    v_shipping_fee,
    v_tax_amount,
    v_total,
    v_amount_paid,
    COALESCE(NULLIF(pg_catalog.btrim(p_order_payload->>'currency'), ''), 'NGN'),
    v_payment_status,
    CASE WHEN v_payment_status IN ('paid', 'partially_paid')
      THEN NULLIF(pg_catalog.btrim(p_order_payload->>'payment_method'), '')
      ELSE NULL
    END,
    'pending',
    COALESCE(p_order_payload->'shipping_address', '{}'::jsonb),
    COALESCE(NULLIF(pg_catalog.btrim(p_order_payload->>'source'), ''), 'physical'),
    NULLIF(pg_catalog.btrim(p_order_payload->>'notes'), ''),
    v_actor
  )
  RETURNING id INTO v_order_id;

  -- Atomically validate and deduct catalog stock for count-tracked linked items
  -- in deterministic (product_id, variant_id) order to prevent deadlocks.
  FOR v_stock_item IN
    SELECT
      NULLIF(elem->>'product_id', '')::uuid AS product_id,
      NULLIF(elem->>'variant_id', '')::uuid AS variant_id,
      SUM((elem->>'quantity')::integer)::integer AS total_qty
    FROM pg_catalog.jsonb_array_elements(p_items) AS elem
    WHERE NULLIF(elem->>'product_id', '') IS NOT NULL
    GROUP BY 1, 2
    ORDER BY 1 ASC, 2 ASC NULLS FIRST
  LOOP
    SELECT p.id, p.manage_stock, p.stock_quantity, p.stock, p.inventory_tracking_policy, p.has_variants
    INTO v_prod
    FROM public.products AS p
    WHERE p.id = v_stock_item.product_id
      AND p.merchant_id = p_merchant_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'product_not_owned' USING ERRCODE = '42501';
    END IF;

    -- Fail closed on products with active condition-specific offers until the
    -- assistant flow supports selecting condition offers and deducting their stock pool.
    IF EXISTS (
      SELECT 1
      FROM public.product_offers AS po
      WHERE po.product_id = v_prod.id
        AND po.merchant_id = p_merchant_id
        AND po.status = 'active'
    ) THEN
      RAISE EXCEPTION 'condition_offer_requires_manual_order_screen' USING ERRCODE = '22023';
    END IF;

    IF v_stock_item.variant_id IS NOT NULL THEN
      SELECT pv.id, pv.stock_quantity, pv.inventory_tracking_policy
      INTO v_variant
      FROM public.product_variants AS pv
      WHERE pv.id = v_stock_item.variant_id
        AND pv.product_id = v_stock_item.product_id
        AND pv.merchant_id = p_merchant_id
        AND COALESCE(pv.is_inventory_anchor, false) IS FALSE
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'variant_not_owned' USING ERRCODE = '42501';
      END IF;

      -- Fail closed on serialized effective tracking policy until IMEI unit selection
      -- is supported in the assistant flow; resolve 'inherit' against parent policy.
      IF private.resolve_merchant_agent_effective_tracking(
        v_prod.inventory_tracking_policy,
        v_variant.inventory_tracking_policy,
        v_prod.manage_stock
      ) IN ('serialized_strict', 'serialized_then_unlimited') THEN
        RAISE EXCEPTION 'serialized_item_requires_manual_order_screen' USING ERRCODE = '22023';
      END IF;

      IF COALESCE(v_prod.manage_stock, true) IS TRUE THEN
        IF COALESCE(v_variant.stock_quantity, 0) < v_stock_item.total_qty THEN
          RAISE EXCEPTION 'insufficient_stock' USING ERRCODE = '22023';
        END IF;

        UPDATE public.product_variants
        SET stock_quantity = COALESCE(stock_quantity, 0) - v_stock_item.total_qty,
            updated_at = pg_catalog.now()
        WHERE id = v_variant.id
          AND merchant_id = p_merchant_id;

        SELECT COALESCE(SUM(COALESCE(pv.stock_quantity, 0)), 0)::integer
        INTO v_variant_stock_sum
        FROM public.product_variants AS pv
        WHERE pv.product_id = v_prod.id
          AND pv.merchant_id = p_merchant_id
          AND COALESCE(pv.is_inventory_anchor, false) IS FALSE;

        UPDATE public.products
        SET stock_quantity = v_variant_stock_sum,
            stock = v_variant_stock_sum,
            updated_at = pg_catalog.now()
        WHERE id = v_prod.id
          AND merchant_id = p_merchant_id;
      END IF;
    ELSE
      IF COALESCE(v_prod.has_variants, false) IS TRUE
         OR EXISTS (
           SELECT 1
           FROM public.product_variants AS pv
           WHERE pv.product_id = v_prod.id
             AND pv.merchant_id = p_merchant_id
             AND COALESCE(pv.is_inventory_anchor, false) IS FALSE
         ) THEN
        RAISE EXCEPTION 'variant_required_for_product' USING ERRCODE = '22023';
      END IF;

      SELECT pv.id, pv.inventory_tracking_policy
      INTO v_variant
      FROM public.product_variants AS pv
      WHERE pv.product_id = v_prod.id
        AND pv.merchant_id = p_merchant_id
        AND COALESCE(pv.is_inventory_anchor, false) IS TRUE
      FOR UPDATE;

      IF private.resolve_merchant_agent_effective_tracking(
        v_prod.inventory_tracking_policy,
        CASE WHEN FOUND THEN v_variant.inventory_tracking_policy ELSE NULL END,
        v_prod.manage_stock
      ) IN ('serialized_strict', 'serialized_then_unlimited') THEN
        RAISE EXCEPTION 'serialized_item_requires_manual_order_screen' USING ERRCODE = '22023';
      END IF;

      IF COALESCE(v_prod.manage_stock, true) IS TRUE THEN
        IF private.resolve_merchant_agent_effective_parent_stock(
          v_prod.stock_quantity,
          v_prod.stock
        ) < v_stock_item.total_qty THEN
          RAISE EXCEPTION 'insufficient_stock' USING ERRCODE = '22023';
        END IF;

        UPDATE public.products
        SET stock_quantity = private.resolve_merchant_agent_effective_parent_stock(
              stock_quantity,
              stock
            ) - v_stock_item.total_qty,
            stock = private.resolve_merchant_agent_effective_parent_stock(
              stock_quantity,
              stock
            ) - v_stock_item.total_qty,
            updated_at = pg_catalog.now()
        WHERE id = v_prod.id
          AND merchant_id = p_merchant_id;
      END IF;
    END IF;
  END LOOP;

  INSERT INTO public.order_items (
    order_id,
    product_id,
    variant_id,
    variant_name,
    variant_attributes,
    name,
    quantity,
    price,
    condition,
    item_description,
    product_match_status
  )
  SELECT
    v_order_id,
    NULLIF(elem->>'product_id', '')::uuid,
    NULLIF(elem->>'variant_id', '')::uuid,
    NULLIF(pg_catalog.btrim(elem->>'variant_name'), ''),
    COALESCE(elem->'variant_attributes', '{}'::jsonb),
    COALESCE(NULLIF(pg_catalog.btrim(elem->>'name'), ''), 'Item'),
    (elem->>'quantity')::integer,
    (elem->>'price')::numeric,
    NULLIF(pg_catalog.btrim(elem->>'condition'), ''),
    NULLIF(pg_catalog.btrim(elem->>'item_description'), ''),
    CASE
      WHEN NULLIF(elem->>'product_id', '') IS NULL THEN 'custom'
      ELSE 'linked'
    END
  FROM pg_catalog.jsonb_array_elements(p_items) AS elem;

  -- Reconcile post-trigger tax_amount (updated by populate_order_item_tax /
  -- update_order_tax_totals) with final total, amount_paid, and replay receipt.
  SELECT COALESCE(o.tax_amount, 0)
  INTO v_post_tax_amount
  FROM public.orders AS o
  WHERE o.id = v_order_id
    AND o.merchant_id = p_merchant_id;

  IF v_post_tax_amount IS DISTINCT FROM v_tax_amount THEN
    v_tax_amount := v_post_tax_amount;
    v_total := GREATEST(0, pg_catalog.round(v_subtotal - v_discount + v_shipping_fee + v_tax_amount, 2));
    -- Preserve the merchant's confirmed payment amount; never silently inflate
    -- amount_paid for trigger-added VAT. Leave any unpaid delta outstanding.
    IF v_amount_paid > v_total THEN
      v_amount_paid := v_total;
    END IF;
    IF v_payment_status = 'paid' AND v_amount_paid < v_total THEN
      v_payment_status := CASE WHEN v_amount_paid > 0 THEN 'partially_paid' ELSE 'unpaid' END;
    ELSIF v_payment_status = 'partially_paid' AND v_amount_paid >= v_total AND v_total > 0 THEN
      v_payment_status := 'paid';
    END IF;

    UPDATE public.orders
    SET total = v_total,
        amount_paid = v_amount_paid,
        payment_status = v_payment_status,
        updated_at = pg_catalog.now()
    WHERE id = v_order_id
      AND merchant_id = p_merchant_id;
  END IF;

  v_response := pg_catalog.jsonb_build_object(
    'orderId', v_order_id,
    'orderNumber', v_order_number,
    'subtotal', v_subtotal,
    'discountAmount', v_discount,
    'shippingFee', v_shipping_fee,
    'taxAmount', v_tax_amount,
    'total', v_total,
    'amountPaid', v_amount_paid,
    'paymentStatus', v_payment_status,
    'shippingStatus', 'pending'
  );

  INSERT INTO private.merchant_agent_idempotency (
    merchant_id,
    user_id,
    action_type,
    idempotency_key,
    request_hash,
    resource_id,
    response_json
  ) VALUES (
    p_merchant_id,
    v_actor,
    'create_order',
    p_idempotency_key,
    v_request_hash,
    v_order_id,
    v_response
  );

  RETURN pg_catalog.jsonb_build_object(
    'outcome', 'created',
    'response', v_response
  );
END;
$$;
ALTER FUNCTION public.create_merchant_manual_order_idempotent(uuid, text, jsonb, jsonb, jsonb)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_merchant_manual_order_idempotent(uuid, text, jsonb, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_merchant_manual_order_idempotent(uuid, text, jsonb, jsonb, jsonb)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.create_merchant_product_idempotent(
  p_merchant_id uuid,
  p_idempotency_key text,
  p_product_payload jsonb,
  p_variants jsonb DEFAULT '[]'::jsonb,
  p_variant_model text DEFAULT NULL,
  p_server_proof jsonb DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_request_hash text;
  v_existing private.merchant_agent_idempotency%ROWTYPE;
  v_saved jsonb;
  v_product_id uuid;
  v_slug text;
  v_response jsonb;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;

  IF p_merchant_id IS NULL
     OR NULLIF(pg_catalog.btrim(p_idempotency_key), '') IS NULL
     OR p_product_payload IS NULL OR pg_catalog.jsonb_typeof(p_product_payload) <> 'object'
     OR p_variants IS NULL OR pg_catalog.jsonb_typeof(p_variants) <> 'array' THEN
    RAISE EXCEPTION 'invalid_product_input' USING ERRCODE = '22023';
  END IF;

  IF NOT private.is_merchant_agent_pilot_enabled(p_merchant_id) THEN
    RAISE EXCEPTION 'merchant_agent_pilot_disabled' USING ERRCODE = '42501';
  END IF;

  -- Enforce permission BEFORE checking replay or writing.
  IF NOT public.check_staff_permission(v_actor, p_merchant_id, 'products', 'create') THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;

  -- Derive canonical request hash IN SQL directly from exact submitted arguments.
  v_request_hash := private.merchant_agent_payload_hash(
    pg_catalog.jsonb_build_object(
      'product', p_product_payload,
      'variant_model', COALESCE(p_variant_model, ''),
      'variants', p_variants
    )
  );

  IF NOT private.verify_merchant_agent_server_proof(
    p_server_proof,
    'create_product',
    p_merchant_id,
    v_actor,
    v_request_hash
  ) THEN
    RAISE EXCEPTION 'invalid_server_proof' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('baci_agent_product:' || p_merchant_id::text || ':' || p_idempotency_key, 0)
  );

  SELECT * INTO v_existing
  FROM private.merchant_agent_idempotency
  WHERE merchant_id = p_merchant_id
    AND user_id = v_actor
    AND action_type = 'create_product'
    AND idempotency_key = p_idempotency_key
  FOR UPDATE;

  IF FOUND THEN
    IF private.compare_merchant_agent_hex(v_existing.request_hash, v_request_hash) THEN
      RETURN pg_catalog.jsonb_build_object(
        'outcome', 'replay',
        'response', v_existing.response_json
      );
    END IF;
    RETURN pg_catalog.jsonb_build_object(
      'outcome', 'conflict',
      'error_code', 'IDEMPOTENCY_KEY_CONFLICT'
    );
  END IF;

  v_saved := public.save_mobile_admin_product_with_variants(
    p_merchant_id,
    NULL,
    p_product_payload,
    p_variants,
    p_variant_model
  );

  v_product_id := (v_saved->>'id')::uuid;
  v_slug := NULLIF(pg_catalog.btrim(v_saved->>'slug'), '');

  -- Enqueue durable storefront cache invalidation inside the same transaction.
  PERFORM public.enqueue_storefront_cache_targets(
    p_merchant_id,
    NULL,
    NULL,
    CASE WHEN v_slug IS NOT NULL THEN ARRAY[v_slug] ELSE '{}'::text[] END
  );

  v_response := pg_catalog.jsonb_build_object(
    'productId', v_product_id,
    'name', v_saved->>'name',
    'slug', v_slug,
    'status', v_saved->>'status',
    'price', (v_saved->>'price')::numeric,
    'stock', COALESCE((v_saved->>'stock_quantity')::integer, (v_saved->>'stock')::integer, 0)
  );

  INSERT INTO private.merchant_agent_idempotency (
    merchant_id,
    user_id,
    action_type,
    idempotency_key,
    request_hash,
    resource_id,
    response_json
  ) VALUES (
    p_merchant_id,
    v_actor,
    'create_product',
    p_idempotency_key,
    v_request_hash,
    v_product_id,
    v_response
  );

  RETURN pg_catalog.jsonb_build_object(
    'outcome', 'created',
    'response', v_response
  );
END;
$$;
ALTER FUNCTION public.create_merchant_product_idempotent(uuid, text, jsonb, jsonb, text, jsonb)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_merchant_product_idempotent(uuid, text, jsonb, jsonb, text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_merchant_product_idempotent(uuid, text, jsonb, jsonb, text, jsonb)
  TO authenticated;

-- ============================================================================
-- 9. MERCHANT-SCOPED POST-TRANSITION NOTIFICATION RPCS (NO SERVICE ROLE)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.merchant_agent_fetch_order_customer_push_tokens(
  p_merchant_id uuid,
  p_order_id uuid
) RETURNS TABLE(token text, platform text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_customer_user_id uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    public.check_staff_permission(v_actor, p_merchant_id, 'orders', 'edit')
    OR public.check_staff_permission(v_actor, p_merchant_id, 'orders', 'fulfill')
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT c.user_id
  INTO v_customer_user_id
  FROM public.orders AS o
  JOIN public.customers AS c ON c.id = o.customer_id
  WHERE o.id = p_order_id
    AND o.merchant_id = p_merchant_id
  LIMIT 1;

  IF v_customer_user_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT pt.token, pt.platform
  FROM public.push_tokens AS pt
  WHERE pt.user_id = v_customer_user_id
    AND pt.app_type = 'storefront'
    AND pt.is_active IS TRUE
    AND (pt.merchant_id = p_merchant_id OR pt.merchant_id IS NULL);
END;
$$;
ALTER FUNCTION public.merchant_agent_fetch_order_customer_push_tokens(uuid, uuid)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.merchant_agent_fetch_order_customer_push_tokens(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.merchant_agent_fetch_order_customer_push_tokens(uuid, uuid)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.merchant_agent_deactivate_order_push_tokens(
  p_merchant_id uuid,
  p_order_id uuid,
  p_reason text,
  p_tokens text[]
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_customer_user_id uuid;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    public.check_staff_permission(v_actor, p_merchant_id, 'orders', 'edit')
    OR public.check_staff_permission(v_actor, p_merchant_id, 'orders', 'fulfill')
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  IF p_tokens IS NULL OR pg_catalog.array_length(p_tokens, 1) IS NULL THEN
    RETURN;
  END IF;

  SELECT c.user_id
  INTO v_customer_user_id
  FROM public.orders AS o
  JOIN public.customers AS c ON c.id = o.customer_id
  WHERE o.id = p_order_id
    AND o.merchant_id = p_merchant_id
  LIMIT 1;

  IF v_customer_user_id IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.push_tokens
  SET is_active = false,
      deactivation_reason = p_reason,
      deactivated_at = pg_catalog.now()
  WHERE token = ANY(p_tokens)
    AND user_id = v_customer_user_id
    AND app_type = 'storefront'
    AND (merchant_id = p_merchant_id OR merchant_id IS NULL);
END;
$$;
ALTER FUNCTION public.merchant_agent_deactivate_order_push_tokens(uuid, uuid, text, text[])
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.merchant_agent_deactivate_order_push_tokens(uuid, uuid, text, text[])
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.merchant_agent_deactivate_order_push_tokens(uuid, uuid, text, text[])
  TO authenticated;

CREATE OR REPLACE FUNCTION public.merchant_agent_claim_activation_reminder_policies(
  p_merchant_id uuid,
  p_order_id uuid
) RETURNS uuid[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_claimed uuid[];
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    public.check_staff_permission(v_actor, p_merchant_id, 'orders', 'edit')
    OR public.check_staff_permission(v_actor, p_merchant_id, 'orders', 'fulfill')
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.orders AS o
    WHERE o.id = p_order_id
      AND o.merchant_id = p_merchant_id
      AND o.shipping_status IN ('delivered', 'completed')
      AND o.customer_id IS NOT NULL
  ) THEN
    RETURN '{}'::uuid[];
  END IF;

  WITH claimed AS (
    UPDATE public.order_insurance_policies AS p
    SET activation_reminder_sent_at = pg_catalog.now()
    WHERE p.order_id = p_order_id
      AND p.inspection_status = 'pending'
      AND p.inspection_link IS NOT NULL
      AND p.activation_reminder_sent_at IS NULL
      AND p.status = 'active'
      AND pg_catalog.btrim(pg_catalog.lower(COALESCE(p.claim_status, ''))) NOT IN (
        'declined', 'disapproved', 'offer_rejected', 'paid', 'rejected'
      )
    RETURNING p.id
  )
  SELECT COALESCE(pg_catalog.array_agg(id), '{}'::uuid[])
  INTO v_claimed
  FROM claimed;

  RETURN v_claimed;
END;
$$;
ALTER FUNCTION public.merchant_agent_claim_activation_reminder_policies(uuid, uuid)
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.merchant_agent_claim_activation_reminder_policies(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.merchant_agent_claim_activation_reminder_policies(uuid, uuid)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.merchant_agent_release_activation_reminder_policies(
  p_merchant_id uuid,
  p_order_id uuid,
  p_policy_ids uuid[]
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := auth.uid();
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    public.check_staff_permission(v_actor, p_merchant_id, 'orders', 'edit')
    OR public.check_staff_permission(v_actor, p_merchant_id, 'orders', 'fulfill')
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  IF p_policy_ids IS NULL OR pg_catalog.array_length(p_policy_ids, 1) IS NULL THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.orders AS o
    WHERE o.id = p_order_id
      AND o.merchant_id = p_merchant_id
  ) THEN
    RETURN;
  END IF;

  UPDATE public.order_insurance_policies
  SET activation_reminder_sent_at = NULL
  WHERE id = ANY(p_policy_ids)
    AND order_id = p_order_id;
END;
$$;
ALTER FUNCTION public.merchant_agent_release_activation_reminder_policies(uuid, uuid, uuid[])
  OWNER TO postgres;
REVOKE ALL ON FUNCTION public.merchant_agent_release_activation_reminder_policies(uuid, uuid, uuid[])
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.merchant_agent_release_activation_reminder_policies(uuid, uuid, uuid[])
  TO authenticated;

NOTIFY pgrst, 'reload schema';
