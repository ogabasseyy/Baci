-- disable-transaction
-- Append-only: brand-keyed partial index on public.products plus bounded
-- single-round-trip SECURITY INVOKER RPC for brand authority eligibility pools.

DO $cleanup$
DECLARE
  v_invalid record;
BEGIN
  FOR v_invalid IN
    SELECT ns.nspname AS schema_name, cls.relname AS index_name
    FROM pg_catalog.pg_index idx
    JOIN pg_catalog.pg_class cls ON cls.oid = idx.indexrelid
    JOIN pg_catalog.pg_namespace ns ON ns.oid = cls.relnamespace
    WHERE ns.nspname = 'public'
      AND NOT idx.indisvalid
      AND cls.relname = 'idx_products_merchant_brand_norm_active_updated'
  LOOP
    EXECUTE pg_catalog.format(
      'DROP INDEX IF EXISTS %I.%I',
      v_invalid.schema_name,
      v_invalid.index_name
    );
  END LOOP;
END $cleanup$;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_products_merchant_brand_norm_active_updated
  ON public.products (
    merchant_id,
    pg_catalog.lower(pg_catalog.btrim(brand)),
    updated_at DESC,
    id ASC
  )
  WHERE status = 'active'
    AND (is_parent IS TRUE OR parent_product_id IS NULL);

COMMENT ON INDEX public.idx_products_merchant_brand_norm_active_updated IS
  'Supports bounded brand authority pool queries filtered by normalized brand and ordered by updated_at DESC, id ASC.';

CREATE OR REPLACE FUNCTION public.get_storefront_brand_authority_pool_v1(
  p_merchant_id uuid,
  p_category_slug text,
  p_brands text[],
  p_max_products integer DEFAULT 300
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_cat_slug text := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_category_slug, ''))), '');
  v_cat_slug_norm text;
  v_brands text[];
  v_category_id uuid;
  v_sentinel_limit integer;
  v_result jsonb;
BEGIN
  IF p_max_products IS NULL OR p_max_products < 1 OR p_max_products > 300 THEN
    RAISE EXCEPTION 'invalid_max_products' USING ERRCODE = '22023';
  END IF;

  SELECT ARRAY(
    SELECT DISTINCT pg_catalog.lower(pg_catalog.btrim(b))
    FROM pg_catalog.unnest(COALESCE(p_brands, ARRAY[]::text[])) AS b
    WHERE NULLIF(pg_catalog.btrim(b), '') IS NOT NULL
  )
  INTO v_brands;

  IF COALESCE(pg_catalog.cardinality(v_brands), 0) = 0
     OR COALESCE(pg_catalog.cardinality(v_brands), 0) > 25 THEN
    RAISE EXCEPTION 'invalid_brand_filter' USING ERRCODE = '22023';
  END IF;

  IF p_merchant_id IS NULL OR v_cat_slug IS NULL THEN
    RETURN pg_catalog.jsonb_build_object(
      'categoryAvailable', false,
      'truncated', false,
      'products', '[]'::jsonb
    );
  END IF;

  v_cat_slug_norm := pg_catalog.btrim(
    pg_catalog.regexp_replace(
      pg_catalog.regexp_replace(
        pg_catalog.regexp_replace(v_cat_slug, '[[:space:]]+', '-', 'g'),
        '[^a-z0-9_-]+', '', 'g'
      ),
      '-{2,}', '-', 'g'
    ),
    '-'
  );

  SELECT c.id
  INTO v_category_id
  FROM public.categories c
  JOIN public.merchants m ON m.id = c.merchant_id
  WHERE c.merchant_id = p_merchant_id
    AND m.id = p_merchant_id
    AND m.is_published IS TRUE
    AND c.is_active IS TRUE
    AND pg_catalog.lower(pg_catalog.btrim(c.slug)) = v_cat_slug
  ORDER BY c.display_order ASC NULLS LAST, c.id ASC
  LIMIT 1;

  IF v_category_id IS NULL THEN
    RETURN pg_catalog.jsonb_build_object(
      'categoryAvailable', false,
      'truncated', false,
      'products', '[]'::jsonb
    );
  END IF;

  v_sentinel_limit := p_max_products + 1;

  WITH matched_products AS MATERIALIZED (
    SELECT
      p.id,
      p.name,
      p.slug,
      p.brand,
      p.price,
      p.stock,
      p.stock_quantity,
      p.manage_stock,
      p.is_parent,
      p.parent_product_id,
      p.category,
      p.category_id,
      p.updated_at,
      p.compare_at_price,
      p.condition,
      p.has_condition_offers,
      p.has_variants,
      p.inventory_tracking_policy
    FROM public.products p
    WHERE p.merchant_id = p_merchant_id
      AND p.status = 'active'
      AND (p.is_parent IS TRUE OR p.parent_product_id IS NULL)
      AND pg_catalog.lower(pg_catalog.btrim(p.brand)) = ANY(v_brands)
      AND (
        p.category_id = v_category_id
        OR EXISTS (
          SELECT 1
          FROM public.product_categories pc
          JOIN public.categories jc
            ON jc.id = pc.category_id
          WHERE pc.product_id = p.id
            AND jc.merchant_id = p_merchant_id
            AND jc.is_active IS TRUE
            AND (
              jc.id = v_category_id
              OR pg_catalog.lower(pg_catalog.btrim(jc.slug)) = v_cat_slug
              OR pg_catalog.btrim(
                pg_catalog.regexp_replace(
                  pg_catalog.regexp_replace(
                    pg_catalog.regexp_replace(
                      pg_catalog.lower(pg_catalog.btrim(jc.slug)),
                      '[[:space:]]+', '-', 'g'
                    ),
                    '[^a-z0-9_-]+', '', 'g'
                  ),
                  '-{2,}', '-', 'g'
                ),
                '-'
              ) = v_cat_slug_norm
            )
        )
        OR EXISTS (
          SELECT 1
          FROM public.categories dc
          WHERE dc.id = p.category_id
            AND dc.merchant_id = p_merchant_id
            AND dc.is_active IS TRUE
            AND (
              pg_catalog.lower(pg_catalog.btrim(dc.slug)) = v_cat_slug
              OR pg_catalog.btrim(
                pg_catalog.regexp_replace(
                  pg_catalog.regexp_replace(
                    pg_catalog.regexp_replace(
                      pg_catalog.lower(pg_catalog.btrim(dc.slug)),
                      '[[:space:]]+', '-', 'g'
                    ),
                    '[^a-z0-9_-]+', '', 'g'
                  ),
                  '-{2,}', '-', 'g'
                ),
                '-'
              ) = v_cat_slug_norm
            )
        )
        OR (
          NULLIF(pg_catalog.btrim(p.category), '') IS NOT NULL
          AND pg_catalog.btrim(
            pg_catalog.regexp_replace(
              pg_catalog.regexp_replace(
                pg_catalog.regexp_replace(
                  pg_catalog.lower(pg_catalog.btrim(p.category)),
                  '[[:space:]]+', '-', 'g'
                ),
                '[^a-z0-9_-]+', '', 'g'
              ),
              '-{2,}', '-', 'g'
            ),
            '-'
          ) = v_cat_slug_norm
        )
      )
    ORDER BY p.updated_at DESC, p.id ASC
    LIMIT v_sentinel_limit
  ),
  matched_meta AS MATERIALIZED (
    SELECT pg_catalog.count(*)::integer AS cnt
    FROM matched_products
  ),
  simple_batches AS MATERIALIZED (
    SELECT
      ((pg_catalog.row_number() OVER (ORDER BY mp.id ASC) - 1) / 200)::integer AS batch_idx,
      mp.id
    FROM matched_products mp
    CROSS JOIN matched_meta mm
    WHERE mm.cnt <= p_max_products
      AND COALESCE(mp.has_variants, false) IS NOT TRUE
  ),
  batch_arrays AS MATERIALIZED (
    SELECT
      sb.batch_idx,
      pg_catalog.array_agg(sb.id ORDER BY sb.id ASC) AS ids
    FROM simple_batches sb
    GROUP BY sb.batch_idx
  ),
  base_inventory AS MATERIALIZED (
    SELECT
      bi.product_id,
      bi.effective_policy,
      bi.available_units
    FROM batch_arrays ba
    CROSS JOIN LATERAL public.get_storefront_product_base_inventory(ba.ids) bi
  ),
  hydrated_products AS (
    SELECT
      mp.updated_at,
      mp.id,
      (
        pg_catalog.jsonb_build_object(
          'id', mp.id::text,
          'name', mp.name,
          'slug', mp.slug,
          'brand', mp.brand,
          'price', mp.price,
          'stock',
            CASE pol.resolved_policy
              WHEN 'serialized_strict' THEN pol.resolved_units
              WHEN 'serialized_then_unlimited' THEN
                CASE WHEN pol.resolved_units = 0 THEN 9999 ELSE pol.resolved_units END
              ELSE mp.stock
            END,
          'stock_quantity',
            CASE pol.resolved_policy
              WHEN 'serialized_strict' THEN pol.resolved_units
              WHEN 'serialized_then_unlimited' THEN
                CASE WHEN pol.resolved_units = 0 THEN 9999 ELSE pol.resolved_units END
              ELSE mp.stock_quantity
            END,
          'manage_stock',
            CASE pol.resolved_policy
              WHEN 'serialized_strict' THEN true
              WHEN 'serialized_then_unlimited' THEN false
              ELSE mp.manage_stock
            END,
          'is_parent', mp.is_parent,
          'parent_product_id', mp.parent_product_id,
          'category', mp.category,
          'updated_at', mp.updated_at,
          'compare_at_price', mp.compare_at_price,
          'condition', mp.condition,
          'has_condition_offers', mp.has_condition_offers,
          'has_variants', mp.has_variants,
          'inventory_tracking_policy', pol.resolved_policy,
          'serialized_stock_hydrated', true,
          'categories',
            CASE
              WHEN dc.id IS NULL THEN NULL::jsonb
              ELSE pg_catalog.jsonb_build_object('id', dc.id::text, 'slug', dc.slug)
            END,
          'product_categories', COALESCE(pc_agg.items, '[]'::jsonb),
          'product_key_specs',
            CASE
              WHEN pks.product_id IS NULL THEN NULL::jsonb
              ELSE pg_catalog.jsonb_strip_nulls(
                pg_catalog.jsonb_build_object(
                  'created_at', pks.created_at,
                  'screen_size_inches', pks.screen_size_inches,
                  'refresh_rate_hz', pks.refresh_rate_hz,
                  'chipset', pks.chipset,
                  'ram_gb', pks.ram_gb,
                  'storage_gb', pks.storage_gb,
                  'main_camera_mp', pks.main_camera_mp,
                  'battery_mah', pks.battery_mah,
                  'charging_watt', pks.charging_watt,
                  'has_5g', pks.has_5g,
                  'android_version', pks.android_version,
                  'network_technology', pks.network_technology,
                  'sim_type', pks.sim_type,
                  'has_nfc', pks.has_nfc,
                  'wifi_bands', pks.wifi_bands,
                  'bluetooth_version', pks.bluetooth_version,
                  'usb_type', pks.usb_type,
                  'has_usb_otg', pks.has_usb_otg,
                  'positioning', pks.positioning,
                  'has_fm_radio', pks.has_fm_radio,
                  'dimensions_mm', pks.dimensions_mm,
                  'weight_g', pks.weight_g,
                  'build_materials', pks.build_materials,
                  'ip_rating', pks.ip_rating,
                  'display_type', pks.display_type,
                  'display_resolution', pks.display_resolution,
                  'display_ppi', pks.display_ppi,
                  'display_protection', pks.display_protection,
                  'display_peak_brightness', pks.display_peak_brightness
                )
                || pg_catalog.jsonb_build_object(
                  'front_camera_mp', pks.front_camera_mp,
                  'front_camera_features', pks.front_camera_features,
                  'front_camera_video', pks.front_camera_video,
                  'rear_camera_features', pks.rear_camera_features,
                  'rear_camera_video', pks.rear_camera_video,
                  'has_dual_camera', pks.has_dual_camera,
                  'has_triple_camera', pks.has_triple_camera,
                  'has_quad_camera', pks.has_quad_camera,
                  'has_stereo_speakers', pks.has_stereo_speakers,
                  'has_headphone_jack', pks.has_headphone_jack,
                  'fingerprint_type', pks.fingerprint_type,
                  'sensors', pks.sensors,
                  'battery_removable', pks.battery_removable,
                  'has_wireless_charging', pks.has_wireless_charging,
                  'wireless_charging_watt', pks.wireless_charging_watt,
                  'has_reverse_charging', pks.has_reverse_charging,
                  'cpu_cores', pks.cpu_cores,
                  'gpu', pks.gpu,
                  'has_card_slot', pks.has_card_slot,
                  'card_slot_type', pks.card_slot_type,
                  'available_colors', pks.available_colors,
                  'model_numbers', pks.model_numbers,
                  'announced_date', pks.announced_date,
                  'release_date', pks.release_date,
                  'camera_score', pks.camera_score,
                  'battery_score', pks.battery_score,
                  'gaming_score', pks.gaming_score,
                  'recommended_for', pks.recommended_for,
                  'has_ois', pks.has_ois
                )
              )
            END
        )
        || CASE
          WHEN pol.resolved_policy = 'serialized_strict' THEN
            pg_catalog.jsonb_build_object(
              'quantity', pol.resolved_units,
              'track_quantity', true
            )
          WHEN pol.resolved_policy = 'serialized_then_unlimited' THEN
            pg_catalog.jsonb_build_object(
              'quantity',
              CASE WHEN pol.resolved_units = 0 THEN 9999 ELSE pol.resolved_units END,
              'track_quantity', false
            )
          ELSE '{}'::jsonb
        END
      ) AS row_json
    FROM matched_products mp
    CROSS JOIN matched_meta mm
    LEFT JOIN base_inventory bi ON bi.product_id = mp.id
    CROSS JOIN LATERAL (
      SELECT
        CASE
          WHEN COALESCE(mp.has_variants, false) IS TRUE
            THEN COALESCE(mp.inventory_tracking_policy, 'off')
          WHEN bi.effective_policy IN ('off', 'serialized_strict', 'serialized_then_unlimited')
            THEN bi.effective_policy
          WHEN mp.inventory_tracking_policy IN ('serialized_strict', 'serialized_then_unlimited')
            THEN mp.inventory_tracking_policy
          ELSE 'off'
        END AS resolved_policy,
        COALESCE(bi.available_units, 0) AS resolved_units
    ) pol
    LEFT JOIN public.categories dc
      ON dc.id = mp.category_id
     AND dc.merchant_id = p_merchant_id
     AND dc.is_active IS TRUE
    LEFT JOIN LATERAL (
      SELECT pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'categories',
          pg_catalog.jsonb_build_object('id', jc.id::text, 'slug', jc.slug)
        )
        ORDER BY jc.id ASC
      ) AS items
      FROM public.product_categories pc
      JOIN public.categories jc
        ON jc.id = pc.category_id
       AND jc.merchant_id = p_merchant_id
       AND jc.is_active IS TRUE
      WHERE pc.product_id = mp.id
    ) pc_agg ON true
    LEFT JOIN public.product_key_specs pks
      ON pks.product_id = mp.id
    WHERE mm.cnt <= p_max_products
  )
  SELECT CASE
    WHEN mm.cnt > p_max_products THEN pg_catalog.jsonb_build_object(
      'categoryAvailable', true,
      'truncated', true,
      'products', COALESCE(
        (
          SELECT pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object('id', mp.id::text)
            ORDER BY mp.updated_at DESC, mp.id ASC
          )
          FROM matched_products mp
        ),
        '[]'::jsonb
      )
    )
    ELSE pg_catalog.jsonb_build_object(
      'categoryAvailable', true,
      'truncated', false,
      'products', COALESCE(
        (
          SELECT pg_catalog.jsonb_agg(
            hp.row_json
            ORDER BY hp.updated_at DESC, hp.id ASC
          )
          FROM hydrated_products hp
        ),
        '[]'::jsonb
      )
    )
  END
  INTO v_result
  FROM matched_meta mm;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_storefront_brand_authority_pool_v1(uuid, text, text[], integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_storefront_brand_authority_pool_v1(uuid, text, text[], integer)
  TO anon, authenticated;

COMMENT ON FUNCTION public.get_storefront_brand_authority_pool_v1(uuid, text, text[], integer) IS
  'Bounded single-round-trip SECURITY INVOKER reader for brand authority eligibility pools under active published merchant/category/product visibility and serialized base-option counts.';
