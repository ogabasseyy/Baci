-- Phase 1 Customizable Pay on Delivery enforcement (superseding PR #3957's
-- global-only trigger) + optional partial-line checkout for Shared Server Carts
-- so multi-cart grouped checkout keeps remaining items active in the cart.

-- 1. Immediate BEFORE trigger on orders: fail fast when POD is globally disabled
--    on new POD inserts or non-POD -> POD conversions (matches PR #3957).
CREATE OR REPLACE FUNCTION private.enforce_order_pay_on_delivery_policy()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_enabled boolean;
BEGIN
  IF NOT private.is_pay_on_delivery_method(NEW.payment_method) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.merchant_id IS NOT DISTINCT FROM OLD.merchant_id
     AND private.is_pay_on_delivery_method(OLD.payment_method) THEN
    RETURN NEW;
  END IF;

  SELECT settings.pay_on_delivery_enabled INTO v_enabled
  FROM public.merchant_feature_settings AS settings
  WHERE settings.merchant_id = NEW.merchant_id
  FOR SHARE;

  IF v_enabled IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'pay_on_delivery_disabled' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION private.enforce_order_pay_on_delivery_policy() OWNER TO postgres;
REVOKE ALL ON FUNCTION private.enforce_order_pay_on_delivery_policy()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS orders_enforce_pay_on_delivery_policy ON public.orders;
CREATE TRIGGER orders_enforce_pay_on_delivery_policy
  BEFORE INSERT OR UPDATE OF merchant_id, payment_method ON public.orders
  FOR EACH ROW EXECUTE FUNCTION private.enforce_order_pay_on_delivery_policy();

-- 2. Shared catalog/subtotal validator + deferred CONSTRAINT TRIGGERS on both
--    orders and order_items so newly created/converted POD orders AND any later
--    order_items mutations on an existing POD order enforce the merchant's rules.
CREATE OR REPLACE FUNCTION private.validate_order_pay_on_delivery_catalog(
  p_order_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_product_ids uuid[];
  v_vat_relief numeric(20, 2) := 0;
  v_merchandise_discount numeric(20, 2) := 0;
  v_merchandise_subtotal numeric(20, 2);
  v_eval jsonb;
  v_reason text;
BEGIN
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id;

  IF NOT FOUND OR NOT private.is_pay_on_delivery_method(v_order.payment_method) THEN
    RETURN;
  END IF;

  -- Exclude server-authenticated VAT relief embedded in orders.discount_amount
  -- (verified by sanitize_storefront_transaction_discount_metadata BEFORE trigger)
  -- so negotiated VAT-registered orders compare merchandise subtotal against
  -- merchandise-only POD bounds consistently with eligibility checks.
  IF pg_catalog.jsonb_typeof(v_order.ad_tracking) = 'object'
     AND pg_catalog.jsonb_typeof(v_order.ad_tracking -> 'baci_transaction_discount') = 'object'
     AND pg_catalog.jsonb_typeof(v_order.ad_tracking -> 'baci_transaction_discount' -> 'lineDiscounts') = 'array' THEN
    SELECT COALESCE(
      SUM(
        CASE
          WHEN pg_catalog.jsonb_typeof(elem) = 'object'
               AND pg_catalog.jsonb_typeof(elem -> 'vatRelief') = 'number'
               AND (elem ->> 'vatRelief')::numeric > 0
            THEN (elem ->> 'vatRelief')::numeric
          ELSE 0
        END
      ),
      0
    )
    INTO v_vat_relief
    FROM pg_catalog.jsonb_array_elements(
      v_order.ad_tracking -> 'baci_transaction_discount' -> 'lineDiscounts'
    ) AS elem;
  END IF;

  v_merchandise_discount := GREATEST(
    0,
    GREATEST(0, COALESCE(v_order.discount_amount, 0)) - LEAST(GREATEST(0, COALESCE(v_order.discount_amount, 0)), v_vat_relief)
  );

  SELECT
    ARRAY_AGG(DISTINCT oi.product_id) FILTER (WHERE oi.product_id IS NOT NULL),
    GREATEST(
      0,
      ROUND(
        COALESCE(SUM(oi.price * oi.quantity), 0) - v_merchandise_discount,
        2
      )
    )
  INTO v_product_ids, v_merchandise_subtotal
  FROM public.order_items AS oi
  WHERE oi.order_id = v_order.id;

  IF COALESCE(pg_catalog.array_length(v_product_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'pod_cart_item_ineligible' USING ERRCODE = 'P0001';
  END IF;

  v_eval := private.evaluate_pay_on_delivery_catalog_v1(
    v_order.merchant_id,
    v_product_ids,
    v_merchandise_subtotal,
    v_order.currency
  );

  IF COALESCE((v_eval ->> 'eligible')::boolean, false) IS NOT TRUE THEN
    v_reason := COALESCE(v_eval ->> 'reasonCode', 'POD_CART_ITEM_INELIGIBLE');
    CASE v_reason
      WHEN 'POD_DISABLED' THEN
        RAISE EXCEPTION 'pay_on_delivery_disabled' USING ERRCODE = 'P0001';
      WHEN 'POD_PRODUCT_SUBTOTAL_BELOW_MINIMUM' THEN
        RAISE EXCEPTION 'pod_subtotal_below_minimum' USING ERRCODE = 'P0001';
      WHEN 'POD_PRODUCT_SUBTOTAL_ABOVE_MAXIMUM' THEN
        RAISE EXCEPTION 'pod_subtotal_above_maximum' USING ERRCODE = 'P0001';
      WHEN 'POD_CURRENCY_UNSUPPORTED' THEN
        RAISE EXCEPTION 'pod_currency_unsupported' USING ERRCODE = 'P0001';
      ELSE
        RAISE EXCEPTION 'pod_cart_item_ineligible' USING ERRCODE = 'P0001';
    END CASE;
  END IF;
END;
$$;

ALTER FUNCTION private.validate_order_pay_on_delivery_catalog(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.validate_order_pay_on_delivery_catalog(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- Ephemeral per-transaction validation queue so deferred constraint triggers
-- run on this private table rather than on public.orders or public.order_items.
-- That keeps public.orders and public.order_items free of pending deferred
-- trigger events (preventing SQLSTATE 55006 when transactions run ALTER TABLE
-- on orders/order_items) and deduplicates validation to once per POD order per
-- transaction.
CREATE TABLE IF NOT EXISTS private.pay_on_delivery_order_validation_queue (
  txid bigint NOT NULL,
  order_id uuid NOT NULL,
  PRIMARY KEY (txid, order_id)
);

ALTER TABLE private.pay_on_delivery_order_validation_queue OWNER TO postgres;
ALTER TABLE private.pay_on_delivery_order_validation_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.pay_on_delivery_order_validation_queue
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.run_queued_pay_on_delivery_order_validation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM private.pay_on_delivery_order_validation_queue
  WHERE txid = NEW.txid
    AND order_id = NEW.order_id;

  PERFORM private.validate_order_pay_on_delivery_catalog(NEW.order_id);
  RETURN NULL;
END;
$$;

ALTER FUNCTION private.run_queued_pay_on_delivery_order_validation() OWNER TO postgres;
REVOKE ALL ON FUNCTION private.run_queued_pay_on_delivery_order_validation()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS pay_on_delivery_order_validation_queue_enforce
  ON private.pay_on_delivery_order_validation_queue;
CREATE CONSTRAINT TRIGGER pay_on_delivery_order_validation_queue_enforce
  AFTER INSERT ON private.pay_on_delivery_order_validation_queue
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION private.run_queued_pay_on_delivery_order_validation();

CREATE OR REPLACE FUNCTION private.enqueue_pay_on_delivery_order_validation(
  p_order_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_order_id IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO private.pay_on_delivery_order_validation_queue (txid, order_id)
  VALUES (pg_catalog.txid_current(), p_order_id)
  ON CONFLICT (txid, order_id) DO NOTHING;
END;
$$;

ALTER FUNCTION private.enqueue_pay_on_delivery_order_validation(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.enqueue_pay_on_delivery_order_validation(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.enforce_order_pay_on_delivery_catalog_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT private.is_pay_on_delivery_method(NEW.payment_method) THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE'
     AND OLD.merchant_id IS NOT DISTINCT FROM NEW.merchant_id
     AND private.is_pay_on_delivery_method(OLD.payment_method)
     AND OLD.discount_amount IS NOT DISTINCT FROM NEW.discount_amount
     AND OLD.currency IS NOT DISTINCT FROM NEW.currency
     AND OLD.ad_tracking IS NOT DISTINCT FROM NEW.ad_tracking THEN
    RETURN NULL;
  END IF;

  PERFORM private.enqueue_pay_on_delivery_order_validation(NEW.id);
  RETURN NULL;
END;
$$;

ALTER FUNCTION private.enforce_order_pay_on_delivery_catalog_rules() OWNER TO postgres;
REVOKE ALL ON FUNCTION private.enforce_order_pay_on_delivery_catalog_rules()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS orders_enforce_pay_on_delivery_catalog_rules ON public.orders;
CREATE TRIGGER orders_enforce_pay_on_delivery_catalog_rules
  AFTER INSERT OR UPDATE OF merchant_id, payment_method, discount_amount, currency, ad_tracking ON public.orders
  FOR EACH ROW EXECUTE FUNCTION private.enforce_order_pay_on_delivery_catalog_rules();

CREATE OR REPLACE FUNCTION private.enforce_order_items_pay_on_delivery_catalog_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.order_id ELSE NEW.order_id END;
BEGIN
  -- Exempt foreign-key ON DELETE SET NULL unlinking of historical order_items
  -- when a catalog product is deleted: only product_id transitions from
  -- non-NULL to NULL and the referenced product no longer exists.
  IF TG_OP = 'UPDATE'
     AND OLD.product_id IS NOT NULL
     AND NEW.product_id IS NULL
     AND OLD.order_id IS NOT DISTINCT FROM NEW.order_id
     AND OLD.quantity IS NOT DISTINCT FROM NEW.quantity
     AND OLD.price IS NOT DISTINCT FROM NEW.price
     AND NOT EXISTS (
       SELECT 1 FROM public.products AS p WHERE p.id = OLD.product_id
     ) THEN
    RETURN NULL;
  END IF;

  IF v_order_id IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.orders AS o
       WHERE o.id = v_order_id
         AND private.is_pay_on_delivery_method(o.payment_method)
     ) THEN
    PERFORM private.enqueue_pay_on_delivery_order_validation(v_order_id);
  END IF;
  IF TG_OP = 'UPDATE'
     AND OLD.order_id IS DISTINCT FROM NEW.order_id
     AND OLD.order_id IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM public.orders AS o
       WHERE o.id = OLD.order_id
         AND private.is_pay_on_delivery_method(o.payment_method)
     ) THEN
    PERFORM private.enqueue_pay_on_delivery_order_validation(OLD.order_id);
  END IF;
  RETURN NULL;
END;
$$;

ALTER FUNCTION private.enforce_order_items_pay_on_delivery_catalog_rules() OWNER TO postgres;
REVOKE ALL ON FUNCTION private.enforce_order_items_pay_on_delivery_catalog_rules()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS order_items_enforce_pay_on_delivery_catalog_rules ON public.order_items;
CREATE TRIGGER order_items_enforce_pay_on_delivery_catalog_rules
  AFTER INSERT OR UPDATE OF order_id, product_id, quantity, price OR DELETE ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION private.enforce_order_items_pay_on_delivery_catalog_rules();

-- 3. Scoped replay probe (matching PR #3957): allows /api/orders to recognize
--    exact idempotency replays of already-accepted POD orders even after a rule
--    change or master-switch toggle.
CREATE OR REPLACE FUNCTION public.is_storefront_pod_order_idempotency_hash(
  p_merchant_id uuid,
  p_checkout_idempotency_key text,
  p_checkout_request_hash text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.orders AS o
    WHERE p_merchant_id IS NOT NULL
      AND COALESCE(auth.jwt() ->> 'storefront_order_context', '') = 'route'
      AND COALESCE(auth.jwt() ->> 'storefront_order_merchant_id', '') = p_merchant_id::text
      AND pg_catalog.octet_length(pg_catalog.btrim(p_checkout_idempotency_key)) BETWEEN 16 AND 128
      AND pg_catalog.octet_length(pg_catalog.btrim(p_checkout_request_hash)) = 64
      AND o.merchant_id = p_merchant_id
      AND o.checkout_idempotency_key = pg_catalog.btrim(p_checkout_idempotency_key)
      AND o.checkout_request_hash = pg_catalog.btrim(p_checkout_request_hash)
      AND private.is_pay_on_delivery_method(o.payment_method)
  );
$$;

REVOKE ALL ON FUNCTION public.is_storefront_pod_order_idempotency_hash(uuid, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_storefront_pod_order_idempotency_hash(uuid, text, text)
  TO authenticated;

-- 4. Optional partial-line checkout for Shared Server Carts (commerce_carts):
--    NULL selected_line_ids preserves 100% existing whole-cart behavior;
--    non-NULL selected_line_ids scopes checkout preparation, binding validation,
--    and post-order cleanup to ONLY those lines while keeping remaining lines active.
ALTER TABLE public.commerce_cart_checkout_sessions
  ADD COLUMN IF NOT EXISTS selected_line_ids uuid[] NULL;

CREATE OR REPLACE FUNCTION public.commerce_cart_filter_checkout_snapshot(
  p_snapshot jsonb,
  p_selected_line_ids uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_requested uuid[];
  v_lines jsonb;
  v_subtotal bigint;
  v_unavailable integer;
BEGIN
  IF p_snapshot IS NULL THEN
    RETURN NULL;
  END IF;
  IF p_selected_line_ids IS NULL THEN
    RETURN p_snapshot;
  END IF;

  SELECT ARRAY(
    SELECT DISTINCT lid
    FROM pg_catalog.unnest(p_selected_line_ids) AS u(lid)
    WHERE lid IS NOT NULL
  ) INTO v_requested;

  IF COALESCE(pg_catalog.array_length(v_requested, 1), 0) = 0 THEN
    RETURN NULL;
  END IF;

  WITH filtered AS (
    SELECT line, ord
    FROM pg_catalog.jsonb_array_elements(COALESCE(p_snapshot -> 'lines', '[]'::jsonb))
      WITH ORDINALITY AS elem(line, ord)
    WHERE (line ->> 'id') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      AND (line ->> 'id')::uuid = ANY(v_requested)
  )
  SELECT
    COALESCE(pg_catalog.jsonb_agg(line ORDER BY ord), '[]'::jsonb),
    COALESCE(SUM((line ->> 'effectiveUnitPriceMinor')::bigint * (line ->> 'quantity')::bigint), 0),
    COALESCE(SUM(CASE WHEN COALESCE((line ->> 'available')::boolean, false) THEN 0 ELSE 1 END), 0)::integer
  INTO v_lines, v_subtotal, v_unavailable
  FROM filtered;

  -- Every requested line must exist in the cart snapshot; fail closed if stale.
  IF pg_catalog.jsonb_array_length(v_lines) <> pg_catalog.array_length(v_requested, 1) THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'lines', v_lines,
    'estimates', COALESCE(p_snapshot -> 'estimates', '{}'::jsonb) || jsonb_build_object(
      'subtotalMinor', v_subtotal,
      'lineCount', pg_catalog.jsonb_array_length(v_lines),
      'unavailableCount', v_unavailable
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.commerce_cart_filter_checkout_snapshot(jsonb, uuid[])
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.commerce_cart_prepare_checkout_subset(
  p_cart_id uuid,
  p_expected_version integer,
  p_operation_id text,
  p_selected_line_ids uuid[] DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_claims jsonb := auth.jwt();
  v_merchant uuid;
  v_principal text;
  v_grant uuid;
  v_selected uuid[];
  v_digest text;
  v_existing public.commerce_cart_operations%ROWTYPE;
  v_cart public.commerce_carts%ROWTYPE;
  v_grant_live boolean;
  v_grant_known boolean;
  v_session public.commerce_cart_checkout_sessions%ROWTYPE;
  v_gen integer;
  v_reused boolean := false;
  v_raw_snapshot jsonb;
  v_snapshot jsonb;
  v_result jsonb;
  v_new_version integer;
  v_grant_expires_at timestamptz;
  v_absolute_deadline timestamptz;
BEGIN
  IF p_selected_line_ids IS NULL THEN
    RETURN public.commerce_cart_prepare_checkout(
      p_cart_id,
      p_expected_version,
      p_operation_id
    );
  END IF;

  IF nullif(v_claims ->> 'cart_merchant_id', '') IS NULL
    OR (v_claims ->> 'cart_merchant_id') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    OR nullif(v_claims ->> 'cart_principal_id', '') IS NULL
    OR (v_claims ->> 'cart_scope') <> 'session'
    OR nullif(v_claims ->> 'cart_id', '') IS NULL
    OR (v_claims ->> 'cart_id') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    OR (v_claims ->> 'cart_id')::uuid <> p_cart_id
    OR nullif(v_claims ->> 'cart_grant_id', '') IS NULL
    OR (v_claims ->> 'cart_grant_id') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'unauthorized', 'replayed', false, 'snapshot', null, 'currentVersion', null);
  END IF;

  v_merchant := (v_claims ->> 'cart_merchant_id')::uuid;
  v_principal := v_claims ->> 'cart_principal_id';
  v_grant := (v_claims ->> 'cart_grant_id')::uuid;

  IF NOT EXISTS (
    SELECT 1 FROM public.merchants AS m
    WHERE m.id = v_merchant
      AND (
        m.premium_features @> '["shared_cart"]'::jsonb
        OR m.premium_features @> '["edge_anonymous_cart"]'::jsonb
      )
  ) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'merchant_unavailable', 'replayed', false, 'snapshot', null, 'currentVersion', null);
  END IF;

  IF p_operation_id IS NULL OR length(trim(p_operation_id)) = 0 OR length(p_operation_id) > 128 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_item', 'replayed', false, 'snapshot', null, 'currentVersion', null);
  END IF;
  IF p_expected_version IS NULL OR p_expected_version < 1 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_item', 'replayed', false, 'snapshot', null, 'currentVersion', null);
  END IF;

  SELECT ARRAY(
    SELECT DISTINCT lid
    FROM pg_catalog.unnest(p_selected_line_ids) AS u(lid)
    WHERE lid IS NOT NULL
    ORDER BY lid
  ) INTO v_selected;

  IF COALESCE(pg_catalog.array_length(v_selected, 1), 0) = 0
     OR pg_catalog.array_length(v_selected, 1) > 50 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_item', 'replayed', false, 'snapshot', null, 'currentVersion', null);
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('cc-prep-op|' || v_merchant::text || '|' || p_cart_id::text || '|' || v_principal || '|' || p_operation_id, 0)
  );

  SELECT EXISTS (
    SELECT 1 FROM public.commerce_cart_grants AS g
    WHERE g.id = v_grant AND g.merchant_id = v_merchant AND g.cart_id = p_cart_id
      AND g.principal_id = v_principal AND g.expires_at > now() AND g.revoked_at IS NULL
  ) INTO v_grant_live;
  IF NOT COALESCE(v_grant_live, false) THEN
    SELECT EXISTS (SELECT 1 FROM public.commerce_cart_grants AS g WHERE g.id = v_grant) INTO v_grant_known;
    IF COALESCE(v_grant_known, false) THEN
      RETURN jsonb_build_object('ok', false, 'code', 'expired', 'replayed', false, 'snapshot', null, 'currentVersion', null);
    END IF;
    RETURN jsonb_build_object('ok', false, 'code', 'unauthorized', 'replayed', false, 'snapshot', null, 'currentVersion', null);
  END IF;

  v_digest := pg_catalog.md5(
    'prepare-subset|' || p_cart_id::text || '|' || p_expected_version::text || '|' || pg_catalog.array_to_string(v_selected, ',')
  );

  SELECT * INTO v_existing
  FROM public.commerce_cart_operations
  WHERE merchant_id = v_merchant AND cart_id = p_cart_id
    AND principal_id = v_principal AND operation_id = p_operation_id;
  IF FOUND THEN
    SELECT version INTO v_new_version FROM public.commerce_carts WHERE id = p_cart_id;
    IF v_existing.request_digest <> v_digest OR v_existing.result IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'code', 'idempotency_conflict', 'replayed', false,
        'snapshot', null, 'currentVersion', v_new_version);
    END IF;
    SELECT * INTO v_session FROM public.commerce_cart_checkout_sessions
    WHERE id = (v_existing.result -> 'snapshot' ->> 'checkoutSessionId')::uuid;
    IF NOT FOUND OR v_session.status <> 'active' OR v_session.expires_at <= now() THEN
      RETURN jsonb_build_object('ok', false, 'code', 'expired', 'replayed', false,
        'snapshot', null, 'currentVersion', v_new_version);
    END IF;
    SELECT expires_at INTO v_grant_expires_at FROM public.commerce_cart_grants WHERE id = v_grant;
    SELECT created_at + interval '7 days' INTO v_absolute_deadline FROM public.commerce_carts WHERE id = p_cart_id;
    RETURN pg_catalog.jsonb_set(
      pg_catalog.jsonb_set(
        pg_catalog.jsonb_set(
          pg_catalog.jsonb_set(v_existing.result, '{replayed}', 'true', true),
          '{grantExpiresAt}', pg_catalog.to_jsonb(v_grant_expires_at), true
        ),
        '{sessionExpiresAt}', pg_catalog.to_jsonb(least(v_session.expires_at, v_session.created_at + interval '7 days', v_absolute_deadline)), true
      ),
      '{databaseNow}', pg_catalog.to_jsonb(now()), true
    );
  END IF;

  SELECT * INTO v_cart
  FROM public.commerce_carts
  WHERE id = p_cart_id AND merchant_id = v_merchant
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'not_found', 'replayed', false, 'snapshot', null, 'currentVersion', null);
  END IF;
  IF v_cart.expires_at <= now() THEN
    RETURN jsonb_build_object('ok', false, 'code', 'expired', 'replayed', false,
      'snapshot', null, 'currentVersion', v_cart.version);
  END IF;
  IF v_cart.state <> 'active' OR v_cart.version <> p_expected_version THEN
    RETURN jsonb_build_object('ok', false, 'code', 'refresh_required', 'replayed', false,
      'snapshot', null, 'currentVersion', v_cart.version);
  END IF;

  v_raw_snapshot := public.commerce_cart_build_checkout_snapshot(v_merchant, p_cart_id);
  v_snapshot := public.commerce_cart_filter_checkout_snapshot(v_raw_snapshot, v_selected);
  IF v_snapshot IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'refresh_required', 'replayed', false,
      'snapshot', null, 'currentVersion', v_cart.version);
  END IF;

  v_absolute_deadline := v_cart.created_at + interval '7 days';

  SELECT * INTO v_session
  FROM public.commerce_cart_checkout_sessions
  WHERE merchant_id = v_merchant AND cart_id = p_cart_id
    AND principal_id = v_principal
    AND status = 'active' AND expires_at > now()
    AND cart_version_reviewed = v_cart.version
    AND selected_line_ids = v_selected
  ORDER BY checkout_generation DESC, created_at DESC
  LIMIT 1;
  IF FOUND THEN
    v_reused := true;
  ELSE
    SELECT COALESCE(max(checkout_generation), 0) + 1 INTO v_gen
    FROM public.commerce_cart_checkout_sessions
    WHERE merchant_id = v_merchant AND cart_id = p_cart_id;
    INSERT INTO public.commerce_cart_checkout_sessions (
      merchant_id, cart_id, checkout_generation, cart_version_reviewed,
      principal_id, status, expires_at, selected_line_ids
    ) VALUES (
      v_merchant, p_cart_id, v_gen, v_cart.version,
      v_principal, 'active', least(now() + interval '30 minutes', v_absolute_deadline), v_selected
    ) RETURNING * INTO v_session;
  END IF;

  UPDATE public.commerce_carts
  SET checkout_session_id = v_session.id,
      updated_at = now(),
      expires_at = least(greatest(expires_at, v_session.expires_at), v_absolute_deadline)
  WHERE id = p_cart_id;

  UPDATE public.commerce_cart_grants
  SET expires_at = least(greatest(expires_at, v_session.expires_at), v_absolute_deadline)
  WHERE id = v_grant AND expires_at > now() AND revoked_at IS NULL;

  SELECT expires_at INTO v_grant_expires_at FROM public.commerce_cart_grants WHERE id = v_grant;

  UPDATE public.commerce_cart_checkout_sessions
  SET preparing_grant_id = v_grant,
      reviewed_snapshot = v_snapshot,
      selected_line_ids = v_selected
  WHERE id = v_session.id;

  v_result := jsonb_build_object(
    'ok', true,
    'code', null,
    'replayed', false,
    'sessionReused', v_reused,
    'sessionExpiresAt', v_session.expires_at,
    'grantExpiresAt', v_grant_expires_at,
    'snapshot', v_snapshot || jsonb_build_object(
      'checkoutSessionId', v_session.id,
      'generation', v_session.checkout_generation,
      'cartVersion', v_session.cart_version_reviewed,
      'cartId', p_cart_id,
      'merchantId', v_merchant,
      'selectedLineIds', pg_catalog.to_jsonb(v_selected)
    )
  );

  INSERT INTO public.commerce_cart_operations
    (merchant_id, cart_id, principal_id, operation_id, request_digest, result, expires_at)
  VALUES
    (v_merchant, p_cart_id, v_principal, p_operation_id, v_digest, v_result, now() + interval '7 days');

  RETURN pg_catalog.jsonb_set(v_result, '{databaseNow}', pg_catalog.to_jsonb(now()), true);
END;
$$;

REVOKE ALL ON FUNCTION public.commerce_cart_prepare_checkout_subset(uuid, integer, text, uuid[])
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.commerce_cart_prepare_checkout_subset(uuid, integer, text, uuid[])
  TO commerce_cart_shopper, service_role;

-- 5. Surgically patch create_storefront_order_with_cart_binding in place so
--    every prior Oct-Nov patch (RedVault, loyalty, voucher, validated price,
--    reviewed assurance) stays intact while supporting optional selected_line_ids.
DO $patch_cart_binding$
DECLARE
  v_sig constant text := 'public.create_storefront_order_with_cart_binding(text,uuid,integer,jsonb)';
  v_def text := pg_catalog.pg_get_functiondef(v_sig::pg_catalog.regprocedure);
  v_marker constant text := '-- Subset checkout support (POD multi-cart).';
  v_snap_old constant text := 'v_snapshot := public.commerce_cart_build_checkout_snapshot(v_merchant, v_cart.id);';
  v_snap_new constant text := E'-- Subset checkout support (POD multi-cart).\n  v_snapshot := public.commerce_cart_filter_checkout_snapshot(\n    public.commerce_cart_build_checkout_snapshot(v_merchant, v_cart.id),\n    v_session.selected_line_ids\n  );\n  IF v_snapshot IS NULL THEN\n    RAISE EXCEPTION ''cart_checkout_stale'' USING ERRCODE = ''P0001'';\n  END IF;';
  v_count_old constant text := E'      SELECT count(*) FROM public.commerce_cart_lines\n      WHERE cart_id = v_cart.id AND merchant_id = v_merchant';
  v_count_new constant text := E'      SELECT count(*) FROM public.commerce_cart_lines\n      WHERE cart_id = v_cart.id AND merchant_id = v_merchant\n        AND (v_session.selected_line_ids IS NULL OR id = ANY(v_session.selected_line_ids))';
  v_lines_old constant text := E'      SELECT 1 FROM public.commerce_cart_lines l\n      WHERE l.cart_id = v_cart.id AND l.merchant_id = v_merchant';
  v_lines_new constant text := E'      SELECT 1 FROM public.commerce_cart_lines l\n      WHERE l.cart_id = v_cart.id AND l.merchant_id = v_merchant\n        AND (v_session.selected_line_ids IS NULL OR l.id = ANY(v_session.selected_line_ids))';
  v_complete_old constant text := E'  UPDATE public.commerce_carts\n  SET state = ''completed'', version=version+1, updated_at = now()\n  WHERE id = v_cart.id;';
  v_complete_new constant text := E'  IF v_session.selected_line_ids IS NOT NULL THEN\n    DELETE FROM public.commerce_cart_lines\n    WHERE cart_id = v_cart.id\n      AND merchant_id = v_merchant\n      AND id = ANY(v_session.selected_line_ids);\n    UPDATE public.commerce_carts\n    SET state = CASE\n          WHEN EXISTS (SELECT 1 FROM public.commerce_cart_lines WHERE cart_id = v_cart.id)\n          THEN ''active''\n          ELSE ''completed''\n        END,\n        checkout_session_id = CASE\n          WHEN EXISTS (SELECT 1 FROM public.commerce_cart_lines WHERE cart_id = v_cart.id)\n          THEN NULL\n          ELSE checkout_session_id\n        END,\n        version = version + 1,\n        updated_at = now()\n    WHERE id = v_cart.id;\n  ELSE\n    UPDATE public.commerce_carts\n    SET state = ''completed'', version=version+1, updated_at = now()\n    WHERE id = v_cart.id;\n  END IF;';
BEGIN
  IF pg_catalog.strpos(v_def, v_marker) > 0 THEN
    RETURN;
  END IF;

  IF (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_snap_old, ''))) / pg_catalog.length(v_snap_old) <> 1
     OR (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_count_old, ''))) / pg_catalog.length(v_count_old) <> 1
     OR (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_lines_old, ''))) / pg_catalog.length(v_lines_old) <> 1
     OR (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_complete_old, ''))) / pg_catalog.length(v_complete_old) <> 1 THEN
    RAISE EXCEPTION 'create_storefront_order_with_cart_binding subset patch anchor mismatch';
  END IF;

  v_def := pg_catalog.replace(v_def, v_snap_old, v_snap_new);
  v_def := pg_catalog.replace(v_def, v_count_old, v_count_new);
  v_def := pg_catalog.replace(v_def, v_lines_old, v_lines_new);
  v_def := pg_catalog.replace(v_def, v_complete_old, v_complete_new);
  EXECUTE v_def;
END;
$patch_cart_binding$;

-- 6. Patch whole-cart commerce_cart_prepare_checkout so its active-session reuse
--    query excludes subset sessions (selected_line_ids IS NULL). Otherwise a
--    shopper who switches from a grouped checkout to "Prepay for All" reuses
--    the subset session with a full reviewed_snapshot and trips cart_checkout_stale.
DO $patch_prepare_checkout$
DECLARE
  v_sig constant text := 'public.commerce_cart_prepare_checkout(uuid,integer,text)';
  v_def text := pg_catalog.pg_get_functiondef(v_sig::pg_catalog.regprocedure);
  v_marker constant text := 'Exclude subset sessions from whole-cart reuse.';
  v_reuse_old constant text := '    AND cart_version_reviewed = v_cart.version';
  v_reuse_new constant text := E'    AND cart_version_reviewed = v_cart.version\n    AND selected_line_ids IS NULL -- Exclude subset sessions from whole-cart reuse.';
BEGIN
  IF pg_catalog.strpos(v_def, v_marker) > 0 THEN
    RETURN;
  END IF;

  IF (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_reuse_old, ''))) / pg_catalog.length(v_reuse_old) <> 1 THEN
    RAISE EXCEPTION 'commerce_cart_prepare_checkout subset exclusion patch anchor mismatch';
  END IF;

  v_def := pg_catalog.replace(v_def, v_reuse_old, v_reuse_new);
  EXECUTE v_def;
END;
$patch_prepare_checkout$;

-- 7. Allow bank-transfer checkout recovery for submitted subset sessions whose
--    parent cart remains 'active' because unpurchased lines stayed in the cart,
--    while keeping whole-cart recovery strictly requiring cart.state = 'completed'
--    and preserving every order, key-hash, and shopper-authority check.
CREATE OR REPLACE FUNCTION cart_checkout_recovery_private.reconcile_checkout(p_method text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  claims jsonb := auth.jwt();
  checkout public.commerce_cart_checkout_sessions%ROWTYPE;
  authority public.commerce_cart_grants%ROWTYPE;
  cart public.commerce_carts%ROWTYPE;
  application private.uba_redvault_applications%ROWTYPE;
  order_row public.orders%ROWTYPE;
  customer_user_id uuid;
  unavailable jsonb := pg_catalog.jsonb_build_object('kind', 'unavailable');
  result jsonb;
BEGIN
  IF claims->>'role' IS DISTINCT FROM 'commerce_cart_shopper'
    OR claims->>'cart_scope' IS DISTINCT FROM 'checkout_recovery'
    OR coalesce(claims->>'exp', '') !~ '^[0-9]{1,12}$'
    OR (claims->>'exp')::numeric <= extract(epoch FROM pg_catalog.clock_timestamp())
    OR coalesce(claims->>'cart_recovery_key_hash', '') !~ '^[a-f0-9]{64}$'
    OR coalesce(claims->>'cart_recovery_generation', '') !~ '^[1-9][0-9]{0,8}$'
    OR coalesce(claims->>'cart_recovery_version', '') !~ '^[1-9][0-9]{0,8}$'
    OR nullif(claims->>'cart_recovery_email', '') IS NULL
    OR nullif(claims->>'cart_recovery_user_id', '') IS NULL
    OR nullif(claims->>'cart_principal_id', '') IS NULL THEN
    RETURN unavailable;
  END IF;

  SELECT * INTO checkout FROM public.commerce_cart_checkout_sessions
  WHERE id = (claims->>'cart_recovery_session_id')::uuid FOR UPDATE;
  IF NOT FOUND
    OR checkout.merchant_id IS DISTINCT FROM (claims->>'cart_merchant_id')::uuid
    OR checkout.cart_id IS DISTINCT FROM (claims->>'cart_id')::uuid
    OR checkout.preparing_grant_id IS DISTINCT FROM (claims->>'cart_grant_id')::uuid
    OR checkout.principal_id IS DISTINCT FROM claims->>'cart_principal_id'
    OR checkout.checkout_generation IS DISTINCT FROM (claims->>'cart_recovery_generation')::integer
    OR checkout.cart_version_reviewed IS DISTINCT FROM (claims->>'cart_recovery_version')::integer THEN
    RETURN unavailable;
  END IF;

  SELECT * INTO authority FROM public.commerce_cart_grants
  WHERE id = checkout.preparing_grant_id;
  IF NOT FOUND THEN RETURN unavailable; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'cc-device-revoke|' || checkout.merchant_id::text || '|' ||
      coalesce(authority.device_principal_id, authority.principal_id), 0));
  SELECT * INTO cart FROM public.commerce_carts
  WHERE id = checkout.cart_id AND merchant_id = checkout.merchant_id FOR UPDATE;
  IF NOT FOUND THEN RETURN unavailable; END IF;
  PERFORM 1 FROM public.commerce_cart_grants g
  WHERE g.id = checkout.preparing_grant_id AND g.cart_id = checkout.cart_id
    AND g.merchant_id = checkout.merchant_id AND g.principal_id = checkout.principal_id
    AND g.revoked_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.commerce_cart_device_retirements retired
      WHERE retired.merchant_id = g.merchant_id
        AND retired.device_principal_id = coalesce(g.device_principal_id, g.principal_id))
  FOR UPDATE;
  IF NOT FOUND THEN RETURN unavailable; END IF;

  IF p_method = 'bank_transfer' THEN
    -- A still-active session is an unknown outcome. A late order write
    -- may still commit, so this branch never authorizes a second order.
    -- Subset sessions may leave the cart 'active' while unpurchased lines remain.
    IF checkout.status <> 'submitted'
      OR (
        cart.state IS DISTINCT FROM 'completed'
        AND NOT (
          checkout.selected_line_ids IS NOT NULL
          AND cart.state = 'active'
        )
      )
      OR checkout.result->'binding'->>'variant' IS DISTINCT FROM 'base' THEN
      RETURN unavailable;
    END IF;
    SELECT * INTO order_row FROM public.orders o
    WHERE o.id = checkout.order_id AND o.merchant_id = checkout.merchant_id
      AND o.payment_method = 'bank_transfer'
      AND o.payment_status IN ('unpaid', 'pending')
      AND lower(o.shipping_status) NOT IN ('cancelled', 'canceled')
      AND o.currency = 'NGN'
      AND o.total > 0 AND coalesce(o.amount_paid, 0) = 0
      AND coalesce(o.wallet_amount_used, 0) = 0
      AND nullif(o.tracking_token, '') IS NOT NULL
      AND lower(btrim(o.customer_email)) = claims->>'cart_recovery_email'
      AND pg_catalog.encode(extensions.digest(o.checkout_idempotency_key, 'sha256'), 'hex')
        = claims->>'cart_recovery_key_hash';
    IF NOT FOUND THEN RETURN unavailable; END IF;

    SELECT c.user_id INTO customer_user_id FROM public.customers c
    WHERE c.id = order_row.customer_id AND c.merchant_id = checkout.merchant_id;
    IF NOT FOUND OR coalesce(customer_user_id::text, 'guest')
      IS DISTINCT FROM claims->>'cart_recovery_user_id' THEN
      RETURN unavailable;
    END IF;
    RETURN pg_catalog.jsonb_build_object(
      'kind', 'submitted',
      'order', pg_catalog.jsonb_build_object(
        'id', order_row.id, 'order_number', order_row.order_number,
        'tracking_token', order_row.tracking_token, 'currency', order_row.currency
      ),
      'amountDueToGateway', order_row.total
    );
  END IF;

  IF p_method IS DISTINCT FROM 'uba_redvault' THEN RETURN unavailable; END IF;
  IF checkout.status = 'submitted' THEN
    IF checkout.result->'binding'->>'variant' IS DISTINCT FROM 'redvault' THEN
      RETURN unavailable;
    END IF;
    SELECT * INTO application FROM private.uba_redvault_applications
    WHERE order_id = checkout.order_id AND merchant_id = checkout.merchant_id;
    IF NOT FOUND OR application.status IS DISTINCT FROM 'pending'
      OR application.customer_email IS DISTINCT FROM claims->>'cart_recovery_email'
      OR coalesce(application.user_id::text, 'guest') IS DISTINCT FROM claims->>'cart_recovery_user_id'
      OR pg_catalog.encode(extensions.digest(application.checkout_key, 'sha256'), 'hex')
        IS DISTINCT FROM claims->>'cart_recovery_key_hash'
      OR NOT EXISTS (SELECT 1 FROM public.orders o WHERE o.id = checkout.order_id
        AND o.merchant_id = checkout.merchant_id AND o.payment_method = 'uba_redvault'
        AND o.payment_status = 'unpaid') THEN
      RETURN unavailable;
    END IF;
    RETURN pg_catalog.jsonb_build_object('kind', 'submitted', 'orderId', checkout.order_id);
  END IF;

  IF checkout.status NOT IN ('active', 'retired') OR cart.state IS DISTINCT FROM 'active' THEN
    RETURN unavailable;
  END IF;
  IF checkout.status = 'active' THEN
    UPDATE public.commerce_cart_checkout_sessions SET status = 'retired'
    WHERE id = checkout.id;
  END IF;
  result := pg_catalog.jsonb_build_object(
    'kind', 'retired', 'cartId', checkout.cart_id,
    'checkoutSessionId', checkout.id, 'checkoutGeneration', checkout.checkout_generation
  );
  RETURN result;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN
  RETURN unavailable;
END;
$$;

ALTER FUNCTION cart_checkout_recovery_private.reconcile_checkout(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION cart_checkout_recovery_private.reconcile_checkout(text)
  FROM PUBLIC, anon, authenticated, service_role;
