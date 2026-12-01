-- PR 3 (3/5): Lightweight SECURITY INVOKER edge storefront per-variant
-- availability overlay RPC under anon RLS (skips catalog metadata hydration).

CREATE OR REPLACE FUNCTION public.get_edge_storefront_availability(
  p_merchant_id uuid,
  p_product_ids uuid[]
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_struct_gen bigint := 0;
  v_avail_gen bigint := 0;
  v_items jsonb := '[]'::jsonb;
BEGIN
  IF COALESCE(pg_catalog.cardinality(p_product_ids), 0) > 100 THEN
    RAISE EXCEPTION 'get_edge_storefront_availability supports at most 100 product IDs'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.merchants m WHERE m.id = p_merchant_id AND m.is_published IS TRUE) THEN
    RETURN jsonb_build_object(
      'merchantId', COALESCE(p_merchant_id::text, ''),
      'generation', 0,
      'availabilityGeneration', 0,
      'products', '[]'::jsonb
    );
  END IF;

  SELECT COALESCE(g.catalog_structure_generation, g.generation, 1),
         COALESCE(g.availability_generation, g.generation, 1)
  INTO v_struct_gen, v_avail_gen
  FROM public.experience_catalog_generations g
  WHERE g.merchant_id = p_merchant_id;

  IF COALESCE(pg_catalog.cardinality(p_product_ids), 0) > 0 THEN
    WITH target_products AS (
      SELECT p.id, p.manage_stock, p.has_variants, p.stock, p.stock_quantity, p.inventory_tracking_policy
      FROM public.products p
      WHERE p.merchant_id = p_merchant_id
        AND p.id = ANY(p_product_ids)
        AND p.status = 'active'
        AND (p.is_parent IS TRUE OR p.parent_product_id IS NULL)
    ),
    variant_rows AS (
      SELECT v.id, v.product_id, v.created_at, v.effective_policy, v.available_units, v.stock_quantity
      FROM public.get_storefront_product_variants(ARRAY(SELECT tp.id FROM target_products tp)) v
    ),
    serialized_ids AS MATERIALIZED (
      SELECT ids
      FROM (
        SELECT ARRAY(
          SELECT tp.id FROM target_products tp
          WHERE COALESCE(tp.has_variants, false) IS FALSE
            AND tp.inventory_tracking_policy IN ('serialized_strict', 'serialized_then_unlimited')
        ) AS ids
      ) raw_ids
      WHERE COALESCE(pg_catalog.cardinality(raw_ids.ids), 0) > 0
    ),
    serialized_base AS (
      SELECT s.product_id, s.public_available_units
      FROM serialized_ids si
      CROSS JOIN LATERAL public.get_public_serialized_variant_availability_counts(p_merchant_id, si.ids, NULL) s
      WHERE s.variant_id IS NULL
    )
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', tp.id::text,
          'inStock', avail.in_stock,
          'available', avail.in_stock,
          'has_variants', COALESCE(tp.has_variants, false) OR jsonb_array_length(vproj.variants_json) > 0,
          'requiresVariant', COALESCE(tp.has_variants, false) OR jsonb_array_length(vproj.variants_json) > 0,
          'variants', vproj.variants_json
        )
        ORDER BY tp.id ASC
      ),
      '[]'::jsonb
    )
    INTO v_items
    FROM target_products tp
    LEFT JOIN LATERAL (
      SELECT
        COALESCE(
          jsonb_agg(
            jsonb_build_object(
              'id', vr.id::text,
              'inStock', vf.flag,
              'available', vf.flag
            )
            ORDER BY vr.created_at ASC, vr.id ASC
          ),
          '[]'::jsonb
        ) AS variants_json,
        COALESCE(pg_catalog.bool_or(vf.flag), false) AS any_variant_in_stock,
        pg_catalog.count(vr.id) AS variant_count
      FROM variant_rows vr
      CROSS JOIN LATERAL (
        SELECT CASE
          WHEN vr.effective_policy = 'serialized_strict' THEN COALESCE(vr.available_units, 0) > 0
          WHEN vr.effective_policy = 'serialized_then_unlimited' THEN true
          WHEN tp.manage_stock IS FALSE THEN true
          ELSE COALESCE(vr.stock_quantity, 0) > 0
        END AS flag
      ) vf
      WHERE vr.product_id = tp.id
    ) vproj ON true
    LEFT JOIN serialized_base sb ON sb.product_id = tp.id
    CROSS JOIN LATERAL (
      SELECT CASE
        WHEN COALESCE(vproj.variant_count, 0) > 0 THEN vproj.any_variant_in_stock
        WHEN COALESCE(tp.has_variants, false) IS TRUE THEN false
        WHEN tp.inventory_tracking_policy = 'serialized_strict' THEN COALESCE(sb.public_available_units, 0) > 0
        WHEN tp.inventory_tracking_policy = 'serialized_then_unlimited' THEN true
        WHEN tp.manage_stock IS FALSE THEN true
        ELSE GREATEST(COALESCE(tp.stock_quantity, 0), COALESCE(tp.stock, 0)) > 0
      END AS in_stock
    ) avail;
  END IF;

  RETURN jsonb_build_object(
    'merchantId', p_merchant_id::text,
    'generation', COALESCE(v_struct_gen, 1),
    'availabilityGeneration', COALESCE(v_avail_gen, 1),
    'products', v_items
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_edge_storefront_availability(uuid, uuid[])
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_edge_storefront_availability(uuid, uuid[])
  TO anon, authenticated;
