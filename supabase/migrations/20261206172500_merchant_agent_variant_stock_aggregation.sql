-- ============================================================================
-- Merchant Agent Phase 1: Variant Stock Aggregation & Per-Product Low-Stock
-- Summary RPC
--
-- Fixes:
-- 1. Aggregate count-tracked stock from non-anchor `product_variants` rows when
--    `products.has_variants = true` (canonical product save stores parent
--    `stock`/`stock_quantity` as 0 for multi-variant products).
-- 2. Add `get_merchant_agent_low_stock_summary` so the daily briefing uses
--    effective inventory + each product's `COALESCE(low_stock_threshold, 5)`
--    consistently with `search_merchant_agent_low_stock_products`.
-- ============================================================================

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
      p.condition,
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
        OR (
          r.has_variants IS TRUE
          AND COALESCE(pv.is_inventory_anchor, false) IS FALSE
          AND COALESCE(pv.is_active, true) IS TRUE
          AND COALESCE(pv.status, 'active') = 'active'
          AND pv.deleted_at IS NULL
          AND pv.archived_at IS NULL
          AND public.get_effective_inventory_tracking_policy(
            r.inventory_tracking_policy,
            pv.inventory_tracking_policy
          ) IN ('serialized_strict', 'serialized_then_unlimited')
        )
      )
    GROUP BY pv.product_id
  ),
  variant_stats AS (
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
      ) AS any_then_unlimited,
      COALESCE(
        SUM(
          CASE
            WHEN r.manage_stock IS TRUE
              AND public.get_effective_inventory_tracking_policy(
                r.inventory_tracking_policy,
                pv.inventory_tracking_policy
              ) NOT IN ('serialized_strict', 'serialized_then_unlimited')
            THEN GREATEST(COALESCE(pv.stock_quantity, 0), 0)
            ELSE 0
          END
        ),
        0
      )::integer AS variant_count_stock
    FROM public.product_variants AS pv
    JOIN requested AS r ON r.id = pv.product_id
    WHERE pv.merchant_id = p_merchant_id
      AND COALESCE(pv.is_inventory_anchor, false) IS FALSE
      AND COALESCE(pv.is_active, true) IS TRUE
      AND COALESCE(pv.status, 'active') = 'active'
      AND pv.deleted_at IS NULL
      AND pv.archived_at IS NULL
    GROUP BY pv.product_id
  ),
  offer_stats AS (
    SELECT
      po.product_id,
      COALESCE(
        BOOL_OR(
          LOWER(COALESCE(NULLIF(pg_catalog.btrim(po.condition), ''), '')) =
          LOWER(COALESCE(NULLIF(pg_catalog.btrim(r.condition), ''), 'new'))
        ),
        false
      ) AS covers_base_condition,
      COALESCE(SUM(GREATEST(COALESCE(po.stock_quantity, 0), 0)), 0)::integer AS offer_stock
    FROM public.product_offers AS po
    JOIN requested AS r ON r.id = po.product_id
    WHERE po.merchant_id = p_merchant_id
      AND po.status = 'active'
    GROUP BY po.product_id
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
            WHEN r.has_variants IS TRUE THEN
              CASE
                WHEN COALESCE(vs.any_strict, false)
                  OR COALESCE(vs.any_then_unlimited, false)
                THEN COALESCE(uc.scoped_units, 0) + COALESCE(vs.variant_count_stock, 0)
                WHEN r.manage_stock IS FALSE THEN NULL
                ELSE COALESCE(vs.variant_count_stock, 0)
              END
            WHEN private.resolve_merchant_agent_effective_tracking(
              r.inventory_tracking_policy,
              a.anchor_policy,
              r.manage_stock
            ) IN ('serialized_strict', 'serialized_then_unlimited')
            THEN COALESCE(uc.scoped_units, 0)
            WHEN r.manage_stock IS FALSE THEN NULL
            ELSE COALESCE(os.offer_stock, 0) + CASE
              WHEN COALESCE(os.covers_base_condition, false) THEN 0
              ELSE private.resolve_merchant_agent_effective_parent_stock(
                r.stock_quantity,
                r.stock
              )
            END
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
  LEFT JOIN variant_stats AS vs ON vs.product_id = r.id
  LEFT JOIN offer_stats AS os ON os.product_id = r.id;

  RETURN v_result;
END;
$$;
ALTER FUNCTION public.get_merchant_agent_product_inventory(uuid, uuid[], uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_merchant_agent_product_inventory(uuid, uuid[], uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_merchant_agent_product_inventory(uuid, uuid[], uuid)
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
      p.condition,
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
        OR (
          c.has_variants IS TRUE
          AND COALESCE(pv.is_inventory_anchor, false) IS FALSE
          AND COALESCE(pv.is_active, true) IS TRUE
          AND COALESCE(pv.status, 'active') = 'active'
          AND pv.deleted_at IS NULL
          AND pv.archived_at IS NULL
          AND public.get_effective_inventory_tracking_policy(
            c.inventory_tracking_policy,
            pv.inventory_tracking_policy
          ) IN ('serialized_strict', 'serialized_then_unlimited')
        )
      )
    GROUP BY pv.product_id
  ),
  variant_stats AS (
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
      ) AS any_then_unlimited,
      COALESCE(
        SUM(
          CASE
            WHEN c.manage_stock IS TRUE
              AND public.get_effective_inventory_tracking_policy(
                c.inventory_tracking_policy,
                pv.inventory_tracking_policy
              ) NOT IN ('serialized_strict', 'serialized_then_unlimited')
            THEN GREATEST(COALESCE(pv.stock_quantity, 0), 0)
            ELSE 0
          END
        ),
        0
      )::integer AS variant_count_stock
    FROM public.product_variants AS pv
    JOIN candidates AS c ON c.id = pv.product_id
    WHERE pv.merchant_id = p_merchant_id
      AND COALESCE(pv.is_inventory_anchor, false) IS FALSE
      AND COALESCE(pv.is_active, true) IS TRUE
      AND COALESCE(pv.status, 'active') = 'active'
      AND pv.deleted_at IS NULL
      AND pv.archived_at IS NULL
    GROUP BY pv.product_id
  ),
  offer_stats AS (
    SELECT
      po.product_id,
      COALESCE(
        BOOL_OR(
          LOWER(COALESCE(NULLIF(pg_catalog.btrim(po.condition), ''), '')) =
          LOWER(COALESCE(NULLIF(pg_catalog.btrim(c.condition), ''), 'new'))
        ),
        false
      ) AS covers_base_condition,
      COALESCE(SUM(GREATEST(COALESCE(po.stock_quantity, 0), 0)), 0)::integer AS offer_stock
    FROM public.product_offers AS po
    JOIN candidates AS c ON c.id = po.product_id
    WHERE po.merchant_id = p_merchant_id
      AND po.status = 'active'
    GROUP BY po.product_id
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
      CASE
        WHEN c.has_variants IS TRUE THEN COALESCE(vs.variant_count_stock, 0)
        ELSE COALESCE(os.offer_stock, 0) + CASE
          WHEN COALESCE(os.covers_base_condition, false) THEN 0
          ELSE private.resolve_merchant_agent_effective_parent_stock(
            c.stock_quantity,
            c.stock
          )
        END
      END AS count_stock
    FROM candidates AS c
    LEFT JOIN anchors AS a ON a.product_id = c.id
    LEFT JOIN unit_counts AS uc ON uc.product_id = c.id
    LEFT JOIN variant_stats AS vs ON vs.product_id = c.id
    LEFT JOIN offer_stats AS os ON os.product_id = c.id
  ),
  filtered AS (
    SELECT
      e.*,
      CASE
        WHEN e.has_variants IS TRUE THEN
          CASE
            WHEN e.tracking_mode IN ('serialized_strict', 'serialized_then_unlimited')
            THEN e.scoped_units + e.count_stock
            ELSE e.count_stock
          END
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
          WHEN e.has_variants IS TRUE THEN
            CASE
              WHEN e.tracking_mode IN ('serialized_strict', 'serialized_then_unlimited')
              THEN e.scoped_units + e.count_stock
              ELSE e.count_stock
            END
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

CREATE OR REPLACE FUNCTION public.get_merchant_agent_low_stock_summary(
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
  v_samples jsonb := '[]'::jsonb;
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

  WITH candidates AS (
    SELECT
      p.id,
      p.name,
      p.stock,
      p.stock_quantity,
      p.condition,
      COALESCE(p.manage_stock, true) AS manage_stock,
      COALESCE(p.has_variants, false) AS has_variants,
      COALESCE(p.inventory_tracking_policy, 'off') AS inventory_tracking_policy,
      p.inventory_anchor_variant_id,
      COALESCE(p.low_stock_threshold, 5) AS low_stock_threshold,
      p.updated_at
    FROM public.products AS p
    WHERE p.merchant_id = p_merchant_id
      AND COALESCE(p.status, 'draft') <> 'archived'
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
      )::integer AS scoped_units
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
        OR (
          c.has_variants IS TRUE
          AND COALESCE(pv.is_inventory_anchor, false) IS FALSE
          AND COALESCE(pv.is_active, true) IS TRUE
          AND COALESCE(pv.status, 'active') = 'active'
          AND pv.deleted_at IS NULL
          AND pv.archived_at IS NULL
          AND public.get_effective_inventory_tracking_policy(
            c.inventory_tracking_policy,
            pv.inventory_tracking_policy
          ) IN ('serialized_strict', 'serialized_then_unlimited')
        )
      )
    GROUP BY pv.product_id
  ),
  variant_stats AS (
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
      ) AS any_then_unlimited,
      COALESCE(
        SUM(
          CASE
            WHEN c.manage_stock IS TRUE
              AND public.get_effective_inventory_tracking_policy(
                c.inventory_tracking_policy,
                pv.inventory_tracking_policy
              ) NOT IN ('serialized_strict', 'serialized_then_unlimited')
            THEN GREATEST(COALESCE(pv.stock_quantity, 0), 0)
            ELSE 0
          END
        ),
        0
      )::integer AS variant_count_stock
    FROM public.product_variants AS pv
    JOIN candidates AS c ON c.id = pv.product_id
    WHERE pv.merchant_id = p_merchant_id
      AND COALESCE(pv.is_inventory_anchor, false) IS FALSE
      AND COALESCE(pv.is_active, true) IS TRUE
      AND COALESCE(pv.status, 'active') = 'active'
      AND pv.deleted_at IS NULL
      AND pv.archived_at IS NULL
    GROUP BY pv.product_id
  ),
  offer_stats AS (
    SELECT
      po.product_id,
      COALESCE(
        BOOL_OR(
          LOWER(COALESCE(NULLIF(pg_catalog.btrim(po.condition), ''), '')) =
          LOWER(COALESCE(NULLIF(pg_catalog.btrim(c.condition), ''), 'new'))
        ),
        false
      ) AS covers_base_condition,
      COALESCE(SUM(GREATEST(COALESCE(po.stock_quantity, 0), 0)), 0)::integer AS offer_stock
    FROM public.product_offers AS po
    JOIN candidates AS c ON c.id = po.product_id
    WHERE po.merchant_id = p_merchant_id
      AND po.status = 'active'
    GROUP BY po.product_id
  ),
  low_rows AS (
    SELECT
      c.name,
      c.updated_at,
      CASE
        WHEN c.has_variants IS TRUE THEN
          CASE
            WHEN tm.tracking_mode IN ('serialized_strict', 'serialized_then_unlimited')
            THEN COALESCE(uc.scoped_units, 0) + COALESCE(vs.variant_count_stock, 0)
            ELSE COALESCE(vs.variant_count_stock, 0)
          END
        WHEN tm.tracking_mode IN ('serialized_strict', 'serialized_then_unlimited')
        THEN COALESCE(uc.scoped_units, 0)
        ELSE COALESCE(os.offer_stock, 0) + CASE
          WHEN COALESCE(os.covers_base_condition, false) THEN 0
          ELSE private.resolve_merchant_agent_effective_parent_stock(
            c.stock_quantity,
            c.stock
          )
        END
      END AS available_stock
    FROM candidates AS c
    LEFT JOIN anchors AS a ON a.product_id = c.id
    LEFT JOIN unit_counts AS uc ON uc.product_id = c.id
    LEFT JOIN variant_stats AS vs ON vs.product_id = c.id
    LEFT JOIN offer_stats AS os ON os.product_id = c.id
    CROSS JOIN LATERAL (
      SELECT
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
        END AS tracking_mode
    ) AS tm
    WHERE tm.tracking_mode <> 'unmanaged'
      AND (
        CASE
          WHEN c.has_variants IS TRUE THEN
            CASE
              WHEN tm.tracking_mode IN ('serialized_strict', 'serialized_then_unlimited')
              THEN COALESCE(uc.scoped_units, 0) + COALESCE(vs.variant_count_stock, 0)
              ELSE COALESCE(vs.variant_count_stock, 0)
            END
          WHEN tm.tracking_mode IN ('serialized_strict', 'serialized_then_unlimited')
          THEN COALESCE(uc.scoped_units, 0)
          ELSE COALESCE(os.offer_stock, 0) + CASE
            WHEN COALESCE(os.covers_base_condition, false) THEN 0
            ELSE private.resolve_merchant_agent_effective_parent_stock(
              c.stock_quantity,
              c.stock
            )
          END
        END
      ) <= c.low_stock_threshold
  ),
  top_samples AS (
    SELECT lr.name
    FROM low_rows AS lr
    ORDER BY lr.available_stock ASC, lr.updated_at DESC
    LIMIT 5
  )
  SELECT
    (SELECT COUNT(*)::bigint FROM low_rows),
    COALESCE((SELECT pg_catalog.jsonb_agg(ts.name) FROM top_samples AS ts), '[]'::jsonb)
  INTO v_count, v_samples;

  RETURN pg_catalog.jsonb_build_object(
    'count', v_count,
    'sampleNames', v_samples
  );
END;
$$;
ALTER FUNCTION public.get_merchant_agent_low_stock_summary(uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_merchant_agent_low_stock_summary(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_merchant_agent_low_stock_summary(uuid, uuid)
  TO authenticated;
