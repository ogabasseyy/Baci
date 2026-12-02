-- Phase 1 Customizable Pay on Delivery: normalized settings, catalog rules,
-- tenant-safe lifecycle triggers, behavior-preserving seed, private evaluator,
-- public catalog-eligibility RPC, and optimistic-concurrency merchant RPCs.

CREATE TABLE IF NOT EXISTS public.pay_on_delivery_settings (
  merchant_id uuid PRIMARY KEY REFERENCES public.merchants(id) ON DELETE CASCADE,
  minimum_product_subtotal numeric(20, 2) NULL
    CHECK (minimum_product_subtotal IS NULL OR minimum_product_subtotal >= 0),
  maximum_product_subtotal numeric(20, 2) NULL
    CHECK (maximum_product_subtotal IS NULL OR maximum_product_subtotal >= 0),
  currency varchar(3) NOT NULL DEFAULT 'NGN'
    CHECK (currency ~ '^[A-Z]{3}$'),
  settings_version bigint NOT NULL DEFAULT 1
    CHECK (settings_version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT pay_on_delivery_settings_bounds_chk CHECK (
    minimum_product_subtotal IS NULL
    OR maximum_product_subtotal IS NULL
    OR minimum_product_subtotal <= maximum_product_subtotal
  )
);

CREATE INDEX IF NOT EXISTS idx_pod_settings_updated_by
  ON public.pay_on_delivery_settings (updated_by)
  WHERE updated_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.pay_on_delivery_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  target_type text NOT NULL
    CHECK (target_type IN ('all', 'product', 'brand', 'category')),
  product_id uuid NULL REFERENCES public.products(id) ON DELETE SET NULL,
  brand_id uuid NULL REFERENCES public.brands(id) ON DELETE SET NULL,
  category_id uuid NULL REFERENCES public.categories(id) ON DELETE SET NULL,
  canonical_target_id uuid GENERATED ALWAYS AS (
    CASE target_type
      WHEN 'all' THEN '00000000-0000-0000-0000-000000000000'::uuid
      WHEN 'product' THEN product_id
      WHEN 'brand' THEN brand_id
      WHEN 'category' THEN category_id
      ELSE NULL
    END
  ) STORED,
  target_label_snapshot text NULL,
  effect text NOT NULL CHECK (effect IN ('allow', 'deny')),
  minimum_product_subtotal numeric(20, 2) NULL
    CHECK (minimum_product_subtotal IS NULL OR minimum_product_subtotal >= 0),
  maximum_product_subtotal numeric(20, 2) NULL
    CHECK (maximum_product_subtotal IS NULL OR maximum_product_subtotal >= 0),
  active boolean NOT NULL DEFAULT true,
  row_version bigint NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT pay_on_delivery_rules_target_shape_chk CHECK (
    (target_type = 'all' AND product_id IS NULL AND brand_id IS NULL AND category_id IS NULL)
    OR (target_type = 'product' AND brand_id IS NULL AND category_id IS NULL AND (NOT active OR product_id IS NOT NULL))
    OR (target_type = 'brand' AND product_id IS NULL AND category_id IS NULL AND (NOT active OR brand_id IS NOT NULL))
    OR (target_type = 'category' AND product_id IS NULL AND brand_id IS NULL AND (NOT active OR category_id IS NOT NULL))
  ),
  CONSTRAINT pay_on_delivery_rules_deny_bounds_chk CHECK (
    effect = 'allow'
    OR (minimum_product_subtotal IS NULL AND maximum_product_subtotal IS NULL)
  ),
  CONSTRAINT pay_on_delivery_rules_bounds_chk CHECK (
    minimum_product_subtotal IS NULL
    OR maximum_product_subtotal IS NULL
    OR minimum_product_subtotal <= maximum_product_subtotal
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pod_rules_active_target
  ON public.pay_on_delivery_rules (merchant_id, target_type, canonical_target_id)
  WHERE active;

CREATE INDEX IF NOT EXISTS idx_pod_rules_merchant_active
  ON public.pay_on_delivery_rules (merchant_id, active);

CREATE INDEX IF NOT EXISTS idx_pod_rules_product_id
  ON public.pay_on_delivery_rules (product_id)
  WHERE product_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_pod_rules_brand_id
  ON public.pay_on_delivery_rules (brand_id)
  WHERE brand_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_pod_rules_category_id
  ON public.pay_on_delivery_rules (category_id)
  WHERE category_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_pod_rules_updated_by
  ON public.pay_on_delivery_rules (updated_by)
  WHERE updated_by IS NOT NULL;

-- Tenant ownership + label snapshot guard on rules
CREATE OR REPLACE FUNCTION private.guard_pay_on_delivery_rule_target()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_label text;
BEGIN
  IF NEW.target_type = 'all' THEN
    NEW.target_label_snapshot := 'All products';
    RETURN NEW;
  END IF;

  IF NEW.target_type = 'product' AND NEW.product_id IS NOT NULL THEN
    SELECT p.name INTO v_label
    FROM public.products AS p
    WHERE p.id = NEW.product_id AND p.merchant_id = NEW.merchant_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'pod_rule_target_invalid' USING ERRCODE = '23514';
    END IF;
    NEW.target_label_snapshot := COALESCE(v_label, NEW.target_label_snapshot);
  ELSIF NEW.target_type = 'brand' AND NEW.brand_id IS NOT NULL THEN
    SELECT b.name INTO v_label
    FROM public.brands AS b
    WHERE b.id = NEW.brand_id AND b.merchant_id = NEW.merchant_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'pod_rule_target_invalid' USING ERRCODE = '23514';
    END IF;
    NEW.target_label_snapshot := COALESCE(v_label, NEW.target_label_snapshot);
  ELSIF NEW.target_type = 'category' AND NEW.category_id IS NOT NULL THEN
    SELECT c.name INTO v_label
    FROM public.categories AS c
    WHERE c.id = NEW.category_id AND c.merchant_id = NEW.merchant_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'pod_rule_target_invalid' USING ERRCODE = '23514';
    END IF;
    NEW.target_label_snapshot := COALESCE(v_label, NEW.target_label_snapshot);
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.guard_pay_on_delivery_rule_target()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_pod_rules_guard_target ON public.pay_on_delivery_rules;
CREATE TRIGGER trg_pod_rules_guard_target
  BEFORE INSERT OR UPDATE ON public.pay_on_delivery_rules
  FOR EACH ROW EXECUTE FUNCTION private.guard_pay_on_delivery_rule_target();

-- Lifecycle triggers: deactivate rules if their target is archived, deactivated,
-- reparented, or hard-deleted (preserving label snapshot, advancing optimistic
-- concurrency versions, and never auto-reactivating).
CREATE OR REPLACE FUNCTION private.deactivate_pod_rules_on_product_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    WITH deactivated AS (
      UPDATE public.pay_on_delivery_rules
      SET active = false,
          row_version = row_version + 1,
          target_label_snapshot = COALESCE(target_label_snapshot, OLD.name),
          updated_at = now()
      WHERE product_id = OLD.id AND active IS TRUE
      RETURNING merchant_id
    )
    UPDATE public.pay_on_delivery_settings AS s
    SET settings_version = s.settings_version + 1,
        updated_at = now()
    WHERE s.merchant_id IN (SELECT DISTINCT merchant_id FROM deactivated);
    RETURN OLD;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status AND COALESCE(NEW.status, '') <> 'active' THEN
    WITH deactivated AS (
      UPDATE public.pay_on_delivery_rules
      SET active = false,
          row_version = row_version + 1,
          target_label_snapshot = COALESCE(NEW.name, target_label_snapshot),
          updated_at = now()
      WHERE product_id = NEW.id AND active IS TRUE
      RETURNING merchant_id
    )
    UPDATE public.pay_on_delivery_settings AS s
    SET settings_version = s.settings_version + 1,
        updated_at = now()
    WHERE s.merchant_id IN (SELECT DISTINCT merchant_id FROM deactivated);
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.deactivate_pod_rules_on_product_lifecycle()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_products_pod_rule_lifecycle ON public.products;
DROP TRIGGER IF EXISTS trg_products_pod_rule_lifecycle_delete ON public.products;
CREATE TRIGGER trg_products_pod_rule_lifecycle_delete
  BEFORE DELETE ON public.products
  FOR EACH ROW EXECUTE FUNCTION private.deactivate_pod_rules_on_product_lifecycle();
DROP TRIGGER IF EXISTS trg_products_pod_rule_lifecycle_update ON public.products;
CREATE TRIGGER trg_products_pod_rule_lifecycle_update
  AFTER UPDATE OF status ON public.products
  FOR EACH ROW EXECUTE FUNCTION private.deactivate_pod_rules_on_product_lifecycle();

CREATE OR REPLACE FUNCTION private.deactivate_pod_rules_on_brand_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    WITH deactivated AS (
      UPDATE public.pay_on_delivery_rules
      SET active = false,
          row_version = row_version + 1,
          target_label_snapshot = COALESCE(target_label_snapshot, OLD.name),
          updated_at = now()
      WHERE brand_id = OLD.id AND active IS TRUE
      RETURNING merchant_id
    )
    UPDATE public.pay_on_delivery_settings AS s
    SET settings_version = s.settings_version + 1,
        updated_at = now()
    WHERE s.merchant_id IN (SELECT DISTINCT merchant_id FROM deactivated);
    RETURN OLD;
  END IF;

  IF NEW.is_active IS NOT TRUE AND NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    WITH deactivated AS (
      UPDATE public.pay_on_delivery_rules
      SET active = false,
          row_version = row_version + 1,
          target_label_snapshot = COALESCE(NEW.name, target_label_snapshot),
          updated_at = now()
      WHERE brand_id = NEW.id AND active IS TRUE
      RETURNING merchant_id
    )
    UPDATE public.pay_on_delivery_settings AS s
    SET settings_version = s.settings_version + 1,
        updated_at = now()
    WHERE s.merchant_id IN (SELECT DISTINCT merchant_id FROM deactivated);
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.deactivate_pod_rules_on_brand_lifecycle()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_brands_pod_rule_lifecycle ON public.brands;
DROP TRIGGER IF EXISTS trg_brands_pod_rule_lifecycle_delete ON public.brands;
CREATE TRIGGER trg_brands_pod_rule_lifecycle_delete
  BEFORE DELETE ON public.brands
  FOR EACH ROW EXECUTE FUNCTION private.deactivate_pod_rules_on_brand_lifecycle();
DROP TRIGGER IF EXISTS trg_brands_pod_rule_lifecycle_update ON public.brands;
CREATE TRIGGER trg_brands_pod_rule_lifecycle_update
  AFTER UPDATE OF is_active ON public.brands
  FOR EACH ROW EXECUTE FUNCTION private.deactivate_pod_rules_on_brand_lifecycle();

CREATE OR REPLACE FUNCTION private.deactivate_pod_rules_on_category_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    WITH deactivated AS (
      UPDATE public.pay_on_delivery_rules
      SET active = false,
          row_version = row_version + 1,
          target_label_snapshot = COALESCE(target_label_snapshot, OLD.name),
          updated_at = now()
      WHERE category_id = OLD.id AND active IS TRUE
      RETURNING merchant_id
    )
    UPDATE public.pay_on_delivery_settings AS s
    SET settings_version = s.settings_version + 1,
        updated_at = now()
    WHERE s.merchant_id IN (SELECT DISTINCT merchant_id FROM deactivated);
    RETURN OLD;
  END IF;

  IF (NEW.is_active IS NOT TRUE AND NEW.is_active IS DISTINCT FROM OLD.is_active)
     OR NEW.parent_id IS DISTINCT FROM OLD.parent_id THEN
    WITH deactivated AS (
      UPDATE public.pay_on_delivery_rules
      SET active = false,
          row_version = row_version + 1,
          target_label_snapshot = COALESCE(NEW.name, target_label_snapshot),
          updated_at = now()
      WHERE category_id = NEW.id AND active IS TRUE
      RETURNING merchant_id
    )
    UPDATE public.pay_on_delivery_settings AS s
    SET settings_version = s.settings_version + 1,
        updated_at = now()
    WHERE s.merchant_id IN (SELECT DISTINCT merchant_id FROM deactivated);
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.deactivate_pod_rules_on_category_lifecycle()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_categories_pod_rule_lifecycle ON public.categories;
DROP TRIGGER IF EXISTS trg_categories_pod_rule_lifecycle_delete ON public.categories;
CREATE TRIGGER trg_categories_pod_rule_lifecycle_delete
  BEFORE DELETE ON public.categories
  FOR EACH ROW EXECUTE FUNCTION private.deactivate_pod_rules_on_category_lifecycle();
DROP TRIGGER IF EXISTS trg_categories_pod_rule_lifecycle_update ON public.categories;
CREATE TRIGGER trg_categories_pod_rule_lifecycle_update
  AFTER UPDATE OF is_active, parent_id ON public.categories
  FOR EACH ROW EXECUTE FUNCTION private.deactivate_pod_rules_on_category_lifecycle();

-- Ensure every future merchant receives a default settings row (selective by default)
CREATE OR REPLACE FUNCTION private.seed_pay_on_delivery_settings_for_merchant()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.pay_on_delivery_settings (merchant_id, currency)
  VALUES (
    NEW.id,
    CASE
      WHEN NEW.payout_currency IS NOT NULL
        AND pg_catalog.upper(pg_catalog.btrim(NEW.payout_currency)) ~ '^[A-Z]{3}$'
      THEN pg_catalog.upper(pg_catalog.btrim(NEW.payout_currency))
      ELSE 'NGN'
    END
  )
  ON CONFLICT (merchant_id) DO NOTHING;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.seed_pay_on_delivery_settings_for_merchant()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_merchants_seed_pod_settings ON public.merchants;
CREATE TRIGGER trg_merchants_seed_pod_settings
  AFTER INSERT ON public.merchants
  FOR EACH ROW EXECUTE FUNCTION private.seed_pay_on_delivery_settings_for_merchant();

-- Keep POD currency reconciled when a merchant changes payout_currency (e.g.
-- via Store Settings): transition settings currency, reset old-denomination
-- monetary bounds across settings & rules so stale NGN/USD bounds never apply
-- under the new currency, and advance versions for optimistic concurrency.
CREATE OR REPLACE FUNCTION private.sync_pay_on_delivery_currency_on_merchant_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_old_currency text;
  v_new_currency text;
BEGIN
  v_old_currency := CASE
    WHEN OLD.payout_currency IS NOT NULL
      AND pg_catalog.upper(pg_catalog.btrim(OLD.payout_currency)) ~ '^[A-Z]{3}$'
    THEN pg_catalog.upper(pg_catalog.btrim(OLD.payout_currency))
    ELSE 'NGN'
  END;
  v_new_currency := CASE
    WHEN NEW.payout_currency IS NOT NULL
      AND pg_catalog.upper(pg_catalog.btrim(NEW.payout_currency)) ~ '^[A-Z]{3}$'
    THEN pg_catalog.upper(pg_catalog.btrim(NEW.payout_currency))
    ELSE 'NGN'
  END;

  IF v_new_currency IS NOT DISTINCT FROM v_old_currency THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.pay_on_delivery_settings (merchant_id, currency)
  VALUES (NEW.id, v_new_currency)
  ON CONFLICT (merchant_id) DO UPDATE
  SET currency = v_new_currency,
      minimum_product_subtotal = NULL,
      maximum_product_subtotal = NULL,
      settings_version = public.pay_on_delivery_settings.settings_version + 1,
      updated_at = now()
  WHERE public.pay_on_delivery_settings.currency IS DISTINCT FROM v_new_currency;

  UPDATE public.pay_on_delivery_rules
  SET minimum_product_subtotal = NULL,
      maximum_product_subtotal = NULL,
      row_version = row_version + 1,
      updated_at = now()
  WHERE merchant_id = NEW.id
    AND (minimum_product_subtotal IS NOT NULL OR maximum_product_subtotal IS NOT NULL);

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.sync_pay_on_delivery_currency_on_merchant_update()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_merchants_sync_pod_currency ON public.merchants;
CREATE TRIGGER trg_merchants_sync_pod_currency
  AFTER UPDATE OF payout_currency ON public.merchants
  FOR EACH ROW EXECUTE FUNCTION private.sync_pay_on_delivery_currency_on_merchant_update();

-- Behavior-preserving seed for existing merchants:
-- 1) Every existing merchant gets a settings row.
-- 2) Merchants with pay_on_delivery_enabled = true get an All-Products Allow rule.
INSERT INTO public.pay_on_delivery_settings (merchant_id, currency)
SELECT
  m.id,
  CASE
    WHEN m.payout_currency IS NOT NULL
      AND pg_catalog.upper(pg_catalog.btrim(m.payout_currency)) ~ '^[A-Z]{3}$'
    THEN pg_catalog.upper(pg_catalog.btrim(m.payout_currency))
    ELSE 'NGN'
  END
FROM public.merchants AS m
ON CONFLICT (merchant_id) DO NOTHING;

INSERT INTO public.pay_on_delivery_rules (
  merchant_id,
  target_type,
  effect,
  active,
  target_label_snapshot
)
SELECT
  mfs.merchant_id,
  'all',
  'allow',
  true,
  'All products'
FROM public.merchant_feature_settings AS mfs
INNER JOIN public.merchants AS m ON m.id = mfs.merchant_id
WHERE mfs.pay_on_delivery_enabled IS TRUE
ON CONFLICT (merchant_id, target_type, canonical_target_id) WHERE active DO NOTHING;

-- RLS and grants: merchant owners/staff with settings:view can read; writes go via guarded RPCs.
ALTER TABLE public.pay_on_delivery_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pay_on_delivery_rules ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.pay_on_delivery_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.pay_on_delivery_rules FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.pay_on_delivery_settings TO authenticated;
GRANT SELECT ON TABLE public.pay_on_delivery_rules TO authenticated;

DROP POLICY IF EXISTS pod_settings_merchant_select ON public.pay_on_delivery_settings;
CREATE POLICY pod_settings_merchant_select
  ON public.pay_on_delivery_settings
  FOR SELECT
  TO authenticated
  USING (public.check_staff_permission((SELECT auth.uid()), merchant_id, 'settings', 'view'));

DROP POLICY IF EXISTS pod_rules_merchant_select ON public.pay_on_delivery_rules;
CREATE POLICY pod_rules_merchant_select
  ON public.pay_on_delivery_rules
  FOR SELECT
  TO authenticated
  USING (public.check_staff_permission((SELECT auth.uid()), merchant_id, 'settings', 'view'));

-- Canonical payment-method detector (shared with order enforcement trigger)
CREATE OR REPLACE FUNCTION private.is_pay_on_delivery_method(p_method text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT pg_catalog.lower(pg_catalog.btrim(
    COALESCE(p_method, ''),
    U&' \0009\000A\000B\000C\000D\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'
  )) IN ('pod', 'pay_on_delivery');
$$;

REVOKE ALL ON FUNCTION private.is_pay_on_delivery_method(text)
  FROM PUBLIC, anon, authenticated, service_role;

-- Core private set-based catalog & subtotal evaluator:
-- Precedence per product: product > brand > deepest matching category
-- (descendants shadow ancestors; ranked by category tree depth; deny wins ties) > all > deny
CREATE OR REPLACE FUNCTION private.evaluate_pay_on_delivery_catalog_v1(
  p_merchant_id uuid,
  p_product_ids uuid[],
  p_merchandise_subtotal numeric,
  p_currency text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_master_enabled boolean;
  v_settings public.pay_on_delivery_settings%ROWTYPE;
  v_distinct_ids uuid[];
  v_order_currency text;
  v_item_eligibility jsonb := '{}'::jsonb;
  v_ineligible_ids jsonb := '[]'::jsonb;
  v_has_ineligible boolean := false;
  v_below_min boolean := false;
  v_above_max boolean := false;
  v_effective_min numeric(20, 2);
  v_effective_max numeric(20, 2);
BEGIN
  IF p_merchant_id IS NULL THEN
    RETURN jsonb_build_object(
      'eligible', false,
      'reasonCode', 'POD_CONFIGURATION_UNAVAILABLE',
      'ineligibleProductIds', '[]'::jsonb,
      'itemEligibility', '{}'::jsonb,
      'effectiveMinimum', null,
      'effectiveMaximum', null,
      'currency', 'NGN'
    );
  END IF;

  SELECT mfs.pay_on_delivery_enabled INTO v_master_enabled
  FROM public.merchant_feature_settings AS mfs
  WHERE mfs.merchant_id = p_merchant_id;

  IF v_master_enabled IS DISTINCT FROM true THEN
    RETURN jsonb_build_object(
      'eligible', false,
      'reasonCode', 'POD_DISABLED',
      'ineligibleProductIds', '[]'::jsonb,
      'itemEligibility', '{}'::jsonb,
      'effectiveMinimum', null,
      'effectiveMaximum', null,
      'currency', COALESCE(NULLIF(pg_catalog.upper(pg_catalog.btrim(p_currency)), ''), 'NGN')
    );
  END IF;

  SELECT * INTO v_settings
  FROM public.pay_on_delivery_settings AS s
  WHERE s.merchant_id = p_merchant_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'eligible', false,
      'reasonCode', 'POD_CONFIGURATION_UNAVAILABLE',
      'ineligibleProductIds', '[]'::jsonb,
      'itemEligibility', '{}'::jsonb,
      'effectiveMinimum', null,
      'effectiveMaximum', null,
      'currency', 'NGN'
    );
  END IF;

  v_order_currency := COALESCE(
    NULLIF(pg_catalog.upper(pg_catalog.btrim(p_currency)), ''),
    v_settings.currency
  );

  SELECT ARRAY(
    SELECT DISTINCT pid
    FROM pg_catalog.unnest(COALESCE(p_product_ids, ARRAY[]::uuid[])) AS u(pid)
    WHERE pid IS NOT NULL
  ) INTO v_distinct_ids;

  IF COALESCE(pg_catalog.array_length(v_distinct_ids, 1), 0) = 0
     OR pg_catalog.array_length(v_distinct_ids, 1) > 50 THEN
    RETURN jsonb_build_object(
      'eligible', false,
      'reasonCode', 'POD_CART_ITEM_INELIGIBLE',
      'ineligibleProductIds', '[]'::jsonb,
      'itemEligibility', '{}'::jsonb,
      'effectiveMinimum', v_settings.minimum_product_subtotal,
      'effectiveMaximum', v_settings.maximum_product_subtotal,
      'currency', v_settings.currency
    );
  END IF;

  WITH RECURSIVE
  input_products AS (
    SELECT pid AS product_id
    FROM pg_catalog.unnest(v_distinct_ids) AS u(pid)
  ),
  live_products AS (
    SELECT
      ip.product_id,
      p.id AS found_id,
      p.status,
      p.brand_id,
      p.category_id
    FROM input_products AS ip
    LEFT JOIN public.products AS p
      ON p.id = ip.product_id
     AND p.merchant_id = p_merchant_id
  ),
  direct_categories AS (
    SELECT lp.product_id, lp.category_id AS cat_id
    FROM live_products AS lp
    WHERE lp.found_id IS NOT NULL AND lp.category_id IS NOT NULL
    UNION
    SELECT lp.product_id, pc.category_id AS cat_id
    FROM live_products AS lp
    INNER JOIN public.product_categories AS pc
      ON pc.product_id = lp.product_id
    WHERE lp.found_id IS NOT NULL
  ),
  category_ancestors AS (
    SELECT
      dc.product_id,
      c.id AS category_id,
      c.parent_id,
      0 AS hops_up,
      ARRAY[c.id] AS visited
    FROM direct_categories AS dc
    INNER JOIN public.categories AS c
      ON c.id = dc.cat_id
     AND c.merchant_id = p_merchant_id
     AND c.is_active IS TRUE
    UNION ALL
    SELECT
      ca.product_id,
      parent_c.id AS category_id,
      parent_c.parent_id,
      ca.hops_up + 1 AS hops_up,
      ca.visited || parent_c.id
    FROM category_ancestors AS ca
    INNER JOIN public.categories AS parent_c
      ON parent_c.id = ca.parent_id
     AND parent_c.merchant_id = p_merchant_id
     AND parent_c.is_active IS TRUE
    WHERE ca.hops_up < 10
      AND NOT (parent_c.id = ANY(ca.visited))
  ),
  active_rules AS (
    SELECT
      r.id,
      r.target_type,
      r.product_id,
      r.brand_id,
      r.category_id,
      r.effect,
      r.minimum_product_subtotal,
      r.maximum_product_subtotal
    FROM public.pay_on_delivery_rules AS r
    WHERE r.merchant_id = p_merchant_id
      AND r.active IS TRUE
  ),
  matched_category_lineage AS (
    SELECT DISTINCT
      ca.product_id,
      ca.category_id,
      ar.id AS rule_id,
      ar.effect,
      ar.minimum_product_subtotal,
      ar.maximum_product_subtotal
    FROM category_ancestors AS ca
    INNER JOIN live_products AS lp
      ON lp.product_id = ca.product_id
     AND lp.found_id IS NOT NULL
     AND COALESCE(lp.status, '') = 'active'
    INNER JOIN active_rules AS ar
      ON ar.target_type = 'category' AND ar.category_id = ca.category_id
  ),
  matched_category_ancestors AS (
    SELECT
      mcl.category_id AS origin_category_id,
      parent_c.id AS ancestor_id,
      parent_c.parent_id AS next_parent_id,
      1 AS steps_up,
      ARRAY[mcl.category_id, parent_c.id] AS visited
    FROM (SELECT DISTINCT category_id FROM matched_category_lineage) AS mcl
    INNER JOIN public.categories AS c
      ON c.id = mcl.category_id
     AND c.merchant_id = p_merchant_id
    INNER JOIN public.categories AS parent_c
      ON parent_c.id = c.parent_id
     AND parent_c.merchant_id = p_merchant_id
    WHERE parent_c.id <> mcl.category_id
    UNION ALL
    SELECT
      mca.origin_category_id,
      next_c.id AS ancestor_id,
      next_c.parent_id AS next_parent_id,
      mca.steps_up + 1 AS steps_up,
      mca.visited || next_c.id
    FROM matched_category_ancestors AS mca
    INNER JOIN public.categories AS next_c
      ON next_c.id = mca.next_parent_id
     AND next_c.merchant_id = p_merchant_id
    WHERE mca.steps_up < 20
      AND NOT (next_c.id = ANY(mca.visited))
  ),
  matched_category_depths AS (
    SELECT
      mca.origin_category_id AS category_id,
      MAX(mca.steps_up) AS tree_depth
    FROM matched_category_ancestors AS mca
    GROUP BY mca.origin_category_id
  ),
  candidate_matches AS (
    -- 1. Product rule
    SELECT
      lp.product_id,
      1 AS priority,
      0 AS tree_depth,
      ar.effect,
      ar.minimum_product_subtotal,
      ar.maximum_product_subtotal
    FROM live_products AS lp
    INNER JOIN active_rules AS ar
      ON ar.target_type = 'product' AND ar.product_id = lp.product_id
    WHERE lp.found_id IS NOT NULL AND COALESCE(lp.status, '') = 'active'

    UNION ALL

    -- 2. Brand rule
    SELECT
      lp.product_id,
      2 AS priority,
      0 AS tree_depth,
      ar.effect,
      ar.minimum_product_subtotal,
      ar.maximum_product_subtotal
    FROM live_products AS lp
    INNER JOIN public.brands AS b
      ON b.id = lp.brand_id
     AND b.merchant_id = p_merchant_id
     AND b.is_active IS TRUE
    INNER JOIN active_rules AS ar
      ON ar.target_type = 'brand' AND ar.brand_id = lp.brand_id
    WHERE lp.found_id IS NOT NULL AND COALESCE(lp.status, '') = 'active'

    UNION ALL

    -- 3. Category rule (direct or ancestor; descendants shadow their ancestors
    --    and cross-branch matches rank by actual category tree depth)
    SELECT
      mcl.product_id,
      3 AS priority,
      COALESCE(mcd.tree_depth, 0) AS tree_depth,
      mcl.effect,
      mcl.minimum_product_subtotal,
      mcl.maximum_product_subtotal
    FROM matched_category_lineage AS mcl
    LEFT JOIN matched_category_depths AS mcd
      ON mcd.category_id = mcl.category_id
    WHERE NOT EXISTS (
      SELECT 1
      FROM matched_category_lineage AS descendant_match
      INNER JOIN matched_category_ancestors AS mca
        ON mca.origin_category_id = descendant_match.category_id
       AND mca.ancestor_id = mcl.category_id
      WHERE descendant_match.product_id = mcl.product_id
    )

    UNION ALL

    -- 4. All-products rule
    SELECT
      lp.product_id,
      4 AS priority,
      0 AS tree_depth,
      ar.effect,
      ar.minimum_product_subtotal,
      ar.maximum_product_subtotal
    FROM live_products AS lp
    INNER JOIN active_rules AS ar
      ON ar.target_type = 'all'
    WHERE lp.found_id IS NOT NULL AND COALESCE(lp.status, '') = 'active'
  ),
  ranked_matches AS (
    SELECT
      cm.*,
      DENSE_RANK() OVER (
        PARTITION BY cm.product_id
        ORDER BY cm.priority ASC, cm.tree_depth DESC
      ) AS specificity_rank
    FROM candidate_matches AS cm
  ),
  top_matches AS (
    SELECT *
    FROM ranked_matches
    WHERE specificity_rank = 1
  ),
  per_product AS (
    SELECT
      lp.product_id,
      (
        lp.found_id IS NOT NULL
        AND COALESCE(lp.status, '') = 'active'
        AND EXISTS (SELECT 1 FROM top_matches AS tm WHERE tm.product_id = lp.product_id)
        AND NOT EXISTS (
          SELECT 1 FROM top_matches AS tm
          WHERE tm.product_id = lp.product_id AND tm.effect = 'deny'
        )
      ) AS allowed,
      (
        SELECT MAX(tm.minimum_product_subtotal)
        FROM top_matches AS tm
        WHERE tm.product_id = lp.product_id AND tm.effect = 'allow'
      ) AS rule_min,
      (
        SELECT MIN(tm.maximum_product_subtotal)
        FROM top_matches AS tm
        WHERE tm.product_id = lp.product_id AND tm.effect = 'allow'
      ) AS rule_max
    FROM live_products AS lp
  )
  SELECT
    COALESCE(pg_catalog.jsonb_object_agg(pp.product_id::text, pp.allowed), '{}'::jsonb),
    COALESCE(
      pg_catalog.jsonb_agg(pp.product_id ORDER BY pp.product_id) FILTER (WHERE NOT pp.allowed),
      '[]'::jsonb
    ),
    COALESCE(bool_or(NOT pp.allowed), false),
    GREATEST(v_settings.minimum_product_subtotal, MAX(pp.rule_min)),
    LEAST(v_settings.maximum_product_subtotal, MIN(pp.rule_max))
  INTO
    v_item_eligibility,
    v_ineligible_ids,
    v_has_ineligible,
    v_effective_min,
    v_effective_max
  FROM per_product AS pp;

  IF v_order_currency IS DISTINCT FROM v_settings.currency THEN
    RETURN jsonb_build_object(
      'eligible', false,
      'reasonCode', 'POD_CURRENCY_UNSUPPORTED',
      'ineligibleProductIds', v_ineligible_ids,
      'itemEligibility', v_item_eligibility,
      'effectiveMinimum', v_effective_min,
      'effectiveMaximum', v_effective_max,
      'currency', v_settings.currency
    );
  END IF;

  IF v_has_ineligible THEN
    RETURN jsonb_build_object(
      'eligible', false,
      'reasonCode', 'POD_CART_ITEM_INELIGIBLE',
      'ineligibleProductIds', v_ineligible_ids,
      'itemEligibility', v_item_eligibility,
      'effectiveMinimum', v_effective_min,
      'effectiveMaximum', v_effective_max,
      'currency', v_settings.currency
    );
  END IF;

  v_below_min := v_effective_min IS NOT NULL AND COALESCE(p_merchandise_subtotal, 0) < v_effective_min;
  v_above_max := v_effective_max IS NOT NULL AND COALESCE(p_merchandise_subtotal, 0) > v_effective_max;

  IF v_below_min THEN
    RETURN jsonb_build_object(
      'eligible', false,
      'reasonCode', 'POD_PRODUCT_SUBTOTAL_BELOW_MINIMUM',
      'ineligibleProductIds', '[]'::jsonb,
      'itemEligibility', v_item_eligibility,
      'effectiveMinimum', v_effective_min,
      'effectiveMaximum', v_effective_max,
      'currency', v_settings.currency
    );
  END IF;

  IF v_above_max THEN
    RETURN jsonb_build_object(
      'eligible', false,
      'reasonCode', 'POD_PRODUCT_SUBTOTAL_ABOVE_MAXIMUM',
      'ineligibleProductIds', '[]'::jsonb,
      'itemEligibility', v_item_eligibility,
      'effectiveMinimum', v_effective_min,
      'effectiveMaximum', v_effective_max,
      'currency', v_settings.currency
    );
  END IF;

  RETURN jsonb_build_object(
    'eligible', true,
    'reasonCode', null,
    'ineligibleProductIds', '[]'::jsonb,
    'itemEligibility', v_item_eligibility,
    'effectiveMinimum', v_effective_min,
    'effectiveMaximum', v_effective_max,
    'currency', v_settings.currency
  );
END;
$$;

REVOKE ALL ON FUNCTION private.evaluate_pay_on_delivery_catalog_v1(uuid, uuid[], numeric, text)
  FROM PUBLIC, anon, authenticated, service_role;

-- Public storefront catalog-eligibility RPC (returns whole-cart eligibility,
-- per-product itemEligibility map for multi-cart grouping, and podGroupSummary).
CREATE OR REPLACE FUNCTION public.check_pay_on_delivery_catalog_eligibility_v1(
  p_merchant_id uuid,
  p_items jsonb,
  p_currency text DEFAULT NULL,
  p_discount_amount numeric DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_all_product_ids uuid[];
  v_total_subtotal numeric(20, 2) := 0;
  v_full_eval jsonb;
  v_item_map jsonb;
  v_pod_product_ids uuid[];
  v_pod_subtotal numeric(20, 2) := 0;
  v_pod_eval jsonb;
  v_pod_summary jsonb := null;
  v_currency text;
BEGIN
  IF p_merchant_id IS NULL
     OR p_items IS NULL
     OR pg_catalog.jsonb_typeof(p_items) <> 'array'
     OR pg_catalog.jsonb_array_length(p_items) = 0
     OR pg_catalog.jsonb_array_length(p_items) > 50 THEN
    RETURN jsonb_build_object(
      'eligible', false,
      'reasonCode', 'POD_CART_ITEM_INELIGIBLE',
      'ineligibleProductIds', '[]'::jsonb,
      'itemEligibility', '{}'::jsonb,
      'podGroupSummary', null
    );
  END IF;

  WITH parsed AS (
    SELECT
      (elem ->> 'productId')::uuid AS product_id,
      CASE
        WHEN (elem ->> 'variantId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        THEN (elem ->> 'variantId')::uuid
        ELSE NULL
      END AS variant_id,
      CASE
        WHEN (elem ->> 'offerId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        THEN (elem ->> 'offerId')::uuid
        ELSE NULL
      END AS offer_id,
      NULLIF(pg_catalog.btrim(elem ->> 'condition'), '') AS condition,
      GREATEST(1, COALESCE((elem ->> 'quantity')::integer, 1)) AS quantity,
      CASE
        WHEN NULLIF(elem ->> 'negotiatedPrice', '') IS NOT NULL
         AND (elem ->> 'negotiatedPrice')::numeric >= 0
        THEN (elem ->> 'negotiatedPrice')::numeric
        ELSE NULL
      END AS negotiated_price
    FROM pg_catalog.jsonb_array_elements(p_items) AS e(elem)
    WHERE (elem ->> 'productId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  ),
  priced AS (
    SELECT
      pr.product_id,
      pr.quantity,
      CASE
        WHEN pr.negotiated_price IS NOT NULL
         AND pr.negotiated_price <= COALESCE(v.price_override, offer.price, p.price, 0)
        THEN pr.negotiated_price
        ELSE COALESCE(v.price_override, offer.price, p.price, 0)
      END AS unit_price
    FROM parsed AS pr
    LEFT JOIN public.products AS p
      ON p.id = pr.product_id AND p.merchant_id = p_merchant_id
    LEFT JOIN public.product_variants AS v
      ON v.id = pr.variant_id
     AND v.product_id = pr.product_id
     AND v.merchant_id = p_merchant_id
    LEFT JOIN LATERAL (
      SELECT po.price
      FROM public.product_offers AS po
      WHERE pr.variant_id IS NULL
        AND po.product_id = p.id
        AND po.merchant_id = p_merchant_id
        AND po.status = 'active'
        AND (
          (pr.offer_id IS NOT NULL AND po.id = pr.offer_id)
          OR (pr.offer_id IS NULL AND pr.condition IS NOT NULL AND po.condition = pr.condition)
        )
      LIMIT 1
    ) AS offer ON true
  )
  SELECT
    ARRAY_AGG(DISTINCT priced.product_id),
    GREATEST(
      0,
      ROUND(COALESCE(SUM(priced.unit_price * priced.quantity), 0) - GREATEST(0, COALESCE(p_discount_amount, 0)), 2)
    )
  INTO v_all_product_ids, v_total_subtotal
  FROM priced;

  v_full_eval := private.evaluate_pay_on_delivery_catalog_v1(
    p_merchant_id,
    v_all_product_ids,
    v_total_subtotal,
    p_currency
  );

  v_item_map := COALESCE(v_full_eval -> 'itemEligibility', '{}'::jsonb);
  v_currency := COALESCE(v_full_eval ->> 'currency', 'NGN');

  SELECT ARRAY_AGG(DISTINCT key::uuid)
  INTO v_pod_product_ids
  FROM pg_catalog.jsonb_each_text(v_item_map) AS kv(key, val)
  WHERE kv.val = 'true';

  IF COALESCE(pg_catalog.array_length(v_pod_product_ids, 1), 0) > 0 THEN
    WITH parsed_pod AS (
      SELECT
        (elem ->> 'productId')::uuid AS product_id,
        CASE
          WHEN (elem ->> 'variantId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
          THEN (elem ->> 'variantId')::uuid
          ELSE NULL
        END AS variant_id,
        CASE
          WHEN (elem ->> 'offerId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
          THEN (elem ->> 'offerId')::uuid
          ELSE NULL
        END AS offer_id,
        NULLIF(pg_catalog.btrim(elem ->> 'condition'), '') AS condition,
        GREATEST(1, COALESCE((elem ->> 'quantity')::integer, 1)) AS quantity,
        CASE
          WHEN NULLIF(elem ->> 'negotiatedPrice', '') IS NOT NULL
           AND (elem ->> 'negotiatedPrice')::numeric >= 0
          THEN (elem ->> 'negotiatedPrice')::numeric
          ELSE NULL
        END AS negotiated_price
      FROM pg_catalog.jsonb_array_elements(p_items) AS e(elem)
      WHERE (elem ->> 'productId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        AND (elem ->> 'productId')::uuid = ANY(v_pod_product_ids)
    )
    SELECT GREATEST(
      0,
      ROUND(
        COALESCE(SUM(
          CASE
            WHEN pr.negotiated_price IS NOT NULL
             AND pr.negotiated_price <= COALESCE(v.price_override, offer.price, p.price, 0)
            THEN pr.negotiated_price
            ELSE COALESCE(v.price_override, offer.price, p.price, 0)
          END * pr.quantity
        ), 0) - GREATEST(0, COALESCE(p_discount_amount, 0)),
        2
      )
    )
    INTO v_pod_subtotal
    FROM parsed_pod AS pr
    LEFT JOIN public.products AS p
      ON p.id = pr.product_id AND p.merchant_id = p_merchant_id
    LEFT JOIN public.product_variants AS v
      ON v.id = pr.variant_id
     AND v.product_id = pr.product_id
     AND v.merchant_id = p_merchant_id
    LEFT JOIN LATERAL (
      SELECT po.price
      FROM public.product_offers AS po
      WHERE pr.variant_id IS NULL
        AND po.product_id = p.id
        AND po.merchant_id = p_merchant_id
        AND po.status = 'active'
        AND (
          (pr.offer_id IS NOT NULL AND po.id = pr.offer_id)
          OR (pr.offer_id IS NULL AND pr.condition IS NOT NULL AND po.condition = pr.condition)
        )
      LIMIT 1
    ) AS offer ON true;

    v_pod_eval := private.evaluate_pay_on_delivery_catalog_v1(
      p_merchant_id,
      v_pod_product_ids,
      v_pod_subtotal,
      p_currency
    );

    v_pod_summary := jsonb_build_object(
      'eligible', COALESCE((v_pod_eval ->> 'eligible')::boolean, false),
      'reasonCode', v_pod_eval -> 'reasonCode',
      'subtotal', to_char(v_pod_subtotal, 'FM99999999999990.00'),
      'minimumProductSubtotal', CASE
        WHEN v_pod_eval ->> 'effectiveMinimum' IS NOT NULL
        THEN to_char((v_pod_eval ->> 'effectiveMinimum')::numeric, 'FM99999999999990.00')
        ELSE NULL
      END,
      'maximumProductSubtotal', CASE
        WHEN v_pod_eval ->> 'effectiveMaximum' IS NOT NULL
        THEN to_char((v_pod_eval ->> 'effectiveMaximum')::numeric, 'FM99999999999990.00')
        ELSE NULL
      END,
      'currency', v_currency
    );
  END IF;

  RETURN jsonb_build_object(
    'eligible', COALESCE((v_full_eval ->> 'eligible')::boolean, false),
    'reasonCode', v_full_eval -> 'reasonCode',
    'ineligibleProductIds', COALESCE(v_full_eval -> 'ineligibleProductIds', '[]'::jsonb),
    'itemEligibility', v_item_map,
    'podGroupSummary', v_pod_summary
  );
END;
$$;

REVOKE ALL ON FUNCTION public.check_pay_on_delivery_catalog_eligibility_v1(uuid, jsonb, text, numeric)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.check_pay_on_delivery_catalog_eligibility_v1(uuid, jsonb, text, numeric)
  TO anon, authenticated;

-- Authenticated merchant mutation RPCs with optimistic concurrency
CREATE OR REPLACE FUNCTION public.update_pay_on_delivery_settings_v1(
  p_merchant_id uuid,
  p_expected_settings_version bigint,
  p_enabled boolean,
  p_minimum_product_subtotal numeric,
  p_maximum_product_subtotal numeric,
  p_currency text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_settings public.pay_on_delivery_settings%ROWTYPE;
  v_currency text;
  v_allow_count integer;
BEGIN
  IF v_actor IS NULL
     OR NOT public.check_staff_permission(v_actor, p_merchant_id, 'settings', 'edit') THEN
    RAISE EXCEPTION 'pod_forbidden' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.pay_on_delivery_settings (merchant_id)
  VALUES (p_merchant_id)
  ON CONFLICT (merchant_id) DO NOTHING;

  SELECT * INTO v_settings
  FROM public.pay_on_delivery_settings
  WHERE merchant_id = p_merchant_id
  FOR UPDATE;

  IF v_settings.settings_version IS DISTINCT FROM p_expected_settings_version THEN
    RAISE EXCEPTION 'pod_settings_version_conflict' USING ERRCODE = '40001';
  END IF;

  v_currency := COALESCE(
    NULLIF(pg_catalog.upper(pg_catalog.btrim(p_currency)), ''),
    v_settings.currency
  );

  IF v_currency IS DISTINCT FROM v_settings.currency THEN
    UPDATE public.pay_on_delivery_rules
    SET minimum_product_subtotal = NULL,
        maximum_product_subtotal = NULL,
        row_version = row_version + 1,
        updated_at = now()
    WHERE merchant_id = p_merchant_id
      AND (minimum_product_subtotal IS NOT NULL OR maximum_product_subtotal IS NOT NULL);
  END IF;

  UPDATE public.pay_on_delivery_settings
  SET minimum_product_subtotal = p_minimum_product_subtotal,
      maximum_product_subtotal = p_maximum_product_subtotal,
      currency = v_currency,
      settings_version = settings_version + 1,
      updated_at = now(),
      updated_by = v_actor
  WHERE merchant_id = p_merchant_id
  RETURNING * INTO v_settings;

  BEGIN
    PERFORM pg_catalog.set_config('baci.pod_settings_rpc_active', 'on', true);
    INSERT INTO public.merchant_feature_settings (merchant_id, pay_on_delivery_enabled)
    VALUES (p_merchant_id, p_enabled)
    ON CONFLICT (merchant_id) DO UPDATE
    SET pay_on_delivery_enabled = EXCLUDED.pay_on_delivery_enabled,
        updated_at = now();
    PERFORM pg_catalog.set_config('baci.pod_settings_rpc_active', 'off', true);
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_catalog.set_config('baci.pod_settings_rpc_active', 'off', true);
    RAISE;
  END;

  SELECT COUNT(*)::integer INTO v_allow_count
  FROM public.pay_on_delivery_rules
  WHERE merchant_id = p_merchant_id AND active IS TRUE AND effect = 'allow';

  RETURN jsonb_build_object(
    'masterEnabled', p_enabled,
    'minimumProductSubtotal', CASE
      WHEN v_settings.minimum_product_subtotal IS NOT NULL
      THEN to_char(v_settings.minimum_product_subtotal, 'FM99999999999990.00')
      ELSE NULL
    END,
    'maximumProductSubtotal', CASE
      WHEN v_settings.maximum_product_subtotal IS NOT NULL
      THEN to_char(v_settings.maximum_product_subtotal, 'FM99999999999990.00')
      ELSE NULL
    END,
    'currency', v_settings.currency,
    'settingsVersion', v_settings.settings_version,
    'activeAllowRuleCount', v_allow_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_pay_on_delivery_settings_v1(uuid, bigint, boolean, numeric, numeric, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_pay_on_delivery_settings_v1(uuid, bigint, boolean, numeric, numeric, text)
  TO authenticated;

-- Advance pay_on_delivery_settings.settings_version whenever the legacy
-- merchant_feature_settings.pay_on_delivery_enabled master switch is toggled
-- outside update_pay_on_delivery_settings_v1 (e.g. /api/merchant/features),
-- so open rules-editor sessions fail optimistic concurrency instead of
-- overwriting a newer master-switch value with stale state.
CREATE OR REPLACE FUNCTION private.bump_pod_settings_version_on_master_switch()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF pg_catalog.current_setting('baci.pod_settings_rpc_active', true) = 'on' THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'INSERT' AND NEW.pay_on_delivery_enabled IS NOT TRUE THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.pay_on_delivery_enabled IS NOT DISTINCT FROM OLD.pay_on_delivery_enabled THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.pay_on_delivery_settings (merchant_id, settings_version, updated_at)
  VALUES (NEW.merchant_id, 2, now())
  ON CONFLICT (merchant_id) DO UPDATE
  SET settings_version = public.pay_on_delivery_settings.settings_version + 1,
      updated_at = now();

  RETURN NULL;
END;
$$;

ALTER FUNCTION private.bump_pod_settings_version_on_master_switch() OWNER TO postgres;
REVOKE ALL ON FUNCTION private.bump_pod_settings_version_on_master_switch()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_merchant_feature_settings_pod_version ON public.merchant_feature_settings;
CREATE TRIGGER trg_merchant_feature_settings_pod_version
  AFTER INSERT OR UPDATE OF pay_on_delivery_enabled ON public.merchant_feature_settings
  FOR EACH ROW EXECUTE FUNCTION private.bump_pod_settings_version_on_master_switch();

CREATE OR REPLACE FUNCTION public.upsert_pay_on_delivery_rule_v1(
  p_merchant_id uuid,
  p_expected_settings_version bigint,
  p_rule_id uuid,
  p_expected_row_version bigint,
  p_target_type text,
  p_target_id uuid,
  p_effect text,
  p_minimum_product_subtotal numeric,
  p_maximum_product_subtotal numeric,
  p_active boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_settings public.pay_on_delivery_settings%ROWTYPE;
  v_rule public.pay_on_delivery_rules%ROWTYPE;
  v_product_id uuid := CASE WHEN p_target_type = 'product' THEN p_target_id ELSE NULL END;
  v_brand_id uuid := CASE WHEN p_target_type = 'brand' THEN p_target_id ELSE NULL END;
  v_category_id uuid := CASE WHEN p_target_type = 'category' THEN p_target_id ELSE NULL END;
BEGIN
  IF v_actor IS NULL
     OR NOT public.check_staff_permission(v_actor, p_merchant_id, 'settings', 'edit') THEN
    RAISE EXCEPTION 'pod_forbidden' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.pay_on_delivery_settings (merchant_id)
  VALUES (p_merchant_id)
  ON CONFLICT (merchant_id) DO NOTHING;

  SELECT * INTO v_settings
  FROM public.pay_on_delivery_settings
  WHERE merchant_id = p_merchant_id
  FOR UPDATE;

  IF v_settings.settings_version IS DISTINCT FROM p_expected_settings_version THEN
    RAISE EXCEPTION 'pod_settings_version_conflict' USING ERRCODE = '40001';
  END IF;

  IF p_rule_id IS NULL THEN
    INSERT INTO public.pay_on_delivery_rules (
      merchant_id,
      target_type,
      product_id,
      brand_id,
      category_id,
      effect,
      minimum_product_subtotal,
      maximum_product_subtotal,
      active,
      updated_by
    )
    VALUES (
      p_merchant_id,
      p_target_type,
      v_product_id,
      v_brand_id,
      v_category_id,
      p_effect,
      CASE WHEN p_effect = 'allow' THEN p_minimum_product_subtotal ELSE NULL END,
      CASE WHEN p_effect = 'allow' THEN p_maximum_product_subtotal ELSE NULL END,
      p_active,
      v_actor
    )
    RETURNING * INTO v_rule;
  ELSE
    SELECT * INTO v_rule
    FROM public.pay_on_delivery_rules
    WHERE id = p_rule_id AND merchant_id = p_merchant_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'pod_rule_not_found' USING ERRCODE = 'P0002';
    END IF;

    IF v_rule.row_version IS DISTINCT FROM p_expected_row_version THEN
      RAISE EXCEPTION 'pod_rule_version_conflict' USING ERRCODE = '40001';
    END IF;

    UPDATE public.pay_on_delivery_rules
    SET target_type = p_target_type,
        product_id = v_product_id,
        brand_id = v_brand_id,
        category_id = v_category_id,
        effect = p_effect,
        minimum_product_subtotal = CASE WHEN p_effect = 'allow' THEN p_minimum_product_subtotal ELSE NULL END,
        maximum_product_subtotal = CASE WHEN p_effect = 'allow' THEN p_maximum_product_subtotal ELSE NULL END,
        active = p_active,
        row_version = row_version + 1,
        updated_at = now(),
        updated_by = v_actor
    WHERE id = p_rule_id AND merchant_id = p_merchant_id
    RETURNING * INTO v_rule;
  END IF;

  UPDATE public.pay_on_delivery_settings
  SET settings_version = settings_version + 1,
      updated_at = now(),
      updated_by = v_actor
  WHERE merchant_id = p_merchant_id
  RETURNING * INTO v_settings;

  RETURN jsonb_build_object(
    'settingsVersion', v_settings.settings_version,
    'ruleId', v_rule.id,
    'rowVersion', v_rule.row_version
  );
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_pay_on_delivery_rule_v1(uuid, bigint, uuid, bigint, text, uuid, text, numeric, numeric, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.upsert_pay_on_delivery_rule_v1(uuid, bigint, uuid, bigint, text, uuid, text, numeric, numeric, boolean)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_pay_on_delivery_rule_v1(
  p_merchant_id uuid,
  p_rule_id uuid,
  p_expected_settings_version bigint,
  p_expected_row_version bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_settings public.pay_on_delivery_settings%ROWTYPE;
  v_rule public.pay_on_delivery_rules%ROWTYPE;
BEGIN
  IF v_actor IS NULL
     OR NOT public.check_staff_permission(v_actor, p_merchant_id, 'settings', 'edit') THEN
    RAISE EXCEPTION 'pod_forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_settings
  FROM public.pay_on_delivery_settings
  WHERE merchant_id = p_merchant_id
  FOR UPDATE;

  IF NOT FOUND OR v_settings.settings_version IS DISTINCT FROM p_expected_settings_version THEN
    RAISE EXCEPTION 'pod_settings_version_conflict' USING ERRCODE = '40001';
  END IF;

  SELECT * INTO v_rule
  FROM public.pay_on_delivery_rules
  WHERE id = p_rule_id AND merchant_id = p_merchant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'pod_rule_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_rule.row_version IS DISTINCT FROM p_expected_row_version THEN
    RAISE EXCEPTION 'pod_rule_version_conflict' USING ERRCODE = '40001';
  END IF;

  DELETE FROM public.pay_on_delivery_rules
  WHERE id = p_rule_id AND merchant_id = p_merchant_id;

  UPDATE public.pay_on_delivery_settings
  SET settings_version = settings_version + 1,
      updated_at = now(),
      updated_by = v_actor
  WHERE merchant_id = p_merchant_id
  RETURNING * INTO v_settings;

  RETURN jsonb_build_object(
    'deleted', true,
    'settingsVersion', v_settings.settings_version
  );
END;
$$;

REVOKE ALL ON FUNCTION public.delete_pay_on_delivery_rule_v1(uuid, uuid, bigint, bigint)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.delete_pay_on_delivery_rule_v1(uuid, uuid, bigint, bigint)
  TO authenticated;
