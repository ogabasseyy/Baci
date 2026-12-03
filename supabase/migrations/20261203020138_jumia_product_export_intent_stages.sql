-- Internal stages of the authenticated create RPC. These functions have no
-- client grants or definer privilege: they run only with the invoking role.

CREATE OR REPLACE FUNCTION private.normalize_jumia_export_intent_selection(
  p_intent jsonb,
  OUT product_ids uuid[], OUT source_versions jsonb, OUT items jsonb
)
RETURNS record
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  BEGIN
    SELECT pg_catalog.array_agg(parsed.id ORDER BY parsed.id)
    INTO product_ids
    FROM (
      SELECT value::uuid AS id FROM jsonb_array_elements_text(p_intent->'productIds')
    ) AS parsed;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'Jumia product selection contains invalid IDs' USING ERRCODE = '22023';
  END;
  IF cardinality(product_ids) <> jsonb_array_length(p_intent->'productIds')
    OR (SELECT count(DISTINCT id) FROM unnest(product_ids) AS id) <> cardinality(product_ids) THEN
    RAISE EXCEPTION 'Jumia product selection contains invalid or duplicate IDs' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT FROM jsonb_array_elements(p_intent->'sourceVersions') AS input(item)
    WHERE jsonb_typeof(item->'productId') IS DISTINCT FROM 'string'
      OR (item->>'productId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      OR jsonb_typeof(item->'sourceVersion') IS DISTINCT FROM 'string') THEN
    RAISE EXCEPTION 'Invalid Jumia source version contract' USING ERRCODE = '22023';
  END IF;
  SELECT jsonb_agg(jsonb_build_object('productId', (item->>'productId')::uuid, 'sourceVersion', item->'sourceVersion')
                   ORDER BY (item->>'productId')::uuid)
  INTO source_versions
  FROM jsonb_array_elements(p_intent->'sourceVersions') AS rows(item);
  -- Replay identity is the persisted, typed wire contract, never extra UI keys.
  -- JSONB preserves all mapping choices independent of object-key order.
  IF EXISTS (SELECT FROM jsonb_array_elements(p_intent->'items') AS input(item)
    WHERE jsonb_typeof(item) IS DISTINCT FROM 'object'
      OR jsonb_typeof(item->'productId') IS DISTINCT FROM 'string'
      OR (item->>'productId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      OR (item->>'variantId' IS NOT NULL AND (jsonb_typeof(item->'variantId') <> 'string'
        OR (item->>'variantId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'))
      OR jsonb_typeof(item->'parentSku') IS DISTINCT FROM 'string' OR btrim(item->>'parentSku') = ''
      OR jsonb_typeof(item->'sellerSku') IS DISTINCT FROM 'string' OR btrim(item->>'sellerSku') = ''
      OR jsonb_typeof(item->'jumiaCategoryCode') IS DISTINCT FROM 'string' OR btrim(item->>'jumiaCategoryCode') = ''
      OR jsonb_typeof(item->'mappingIntent') IS DISTINCT FROM 'object') THEN
    RAISE EXCEPTION 'Invalid Jumia item contract' USING ERRCODE = '22023';
  END IF;
  SELECT jsonb_agg(jsonb_build_object(
    'productId', (item->>'productId')::uuid, 'variantId', (item->>'variantId')::uuid,
    'parentSku', item->'parentSku', 'sellerSku', item->'sellerSku',
    'jumiaCategoryCode', item->'jumiaCategoryCode', 'mappingIntent', item->'mappingIntent'
  ) ORDER BY (item->>'productId')::uuid, (item->>'variantId')::uuid)
  INTO items FROM jsonb_array_elements(p_intent->'items') AS input(item);
  RETURN;
END;
$$;

REVOKE ALL ON FUNCTION private.normalize_jumia_export_intent_selection(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.capture_jumia_export_intent_source(
  p_merchant_id uuid, p_selection_id uuid, p_category_id uuid,
  p_product_ids uuid[], p_source_versions jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_selection public.jumia_product_export_selections%ROWTYPE;
  v_accept_at timestamptz;
  v_source_snapshot jsonb;
BEGIN
  -- Fresh temporal eligibility is sampled only after all source locks below.
  -- Catalog writers can lock a child row before their media/projection trigger
  -- locks its parent. Never wait on a source row with earlier source locks held.
  -- An equivalent accepted key has already returned; contention is not stale input.
  BEGIN
    SELECT selection.* INTO v_selection
    FROM public.jumia_product_export_selections AS selection
    WHERE selection.id = p_selection_id AND selection.merchant_id = p_merchant_id
      AND selection.source_category_id = p_category_id
    FOR UPDATE NOWAIT;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Jumia selection is unavailable or expired' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.categories AS category
      WHERE category.id = p_category_id AND category.merchant_id = p_merchant_id
        AND category.is_active IS TRUE AND lower(btrim(category.name)) = 'gaming'
    ) THEN
      RAISE EXCEPTION 'Canonical Gaming category is unavailable' USING ERRCODE = '22023';
    END IF;
    PERFORM snapshot.product_id FROM public.jumia_product_export_selection_items AS snapshot
      WHERE snapshot.selection_id = p_selection_id AND snapshot.merchant_id = p_merchant_id
        AND snapshot.product_id = ANY(p_product_ids)
      ORDER BY snapshot.product_id FOR UPDATE NOWAIT;

    -- Linearize acceptance against catalog writes with narrow, deterministic
    -- locks. The snapshot below is then the only source read used for inserts.
    PERFORM product.id FROM public.products AS product
      WHERE product.id = ANY(p_product_ids) AND product.merchant_id = p_merchant_id
      ORDER BY product.id FOR UPDATE NOWAIT;
    PERFORM category.id FROM public.categories AS category
      WHERE category.merchant_id = p_merchant_id AND category.id IN (
        SELECT product.category_id FROM public.products AS product
        WHERE product.id = ANY(p_product_ids) AND product.merchant_id = p_merchant_id
        UNION
        SELECT membership.category_id FROM public.product_categories AS membership
        WHERE membership.product_id = ANY(p_product_ids)
      )
      ORDER BY category.id FOR UPDATE NOWAIT;
    PERFORM membership.product_id FROM public.product_categories AS membership
      WHERE membership.product_id = ANY(p_product_ids)
      ORDER BY membership.product_id, membership.category_id FOR UPDATE NOWAIT;
    PERFORM variant.id FROM public.product_variants AS variant
      WHERE variant.product_id = ANY(p_product_ids) AND variant.merchant_id = p_merchant_id
      ORDER BY variant.product_id, variant.id FOR UPDATE NOWAIT;
    PERFORM image.id FROM public.product_feed_images AS image
      WHERE image.product_id = ANY(p_product_ids) AND image.merchant_id = p_merchant_id
      ORDER BY image.product_id, image.id FOR UPDATE NOWAIT;
  EXCEPTION WHEN lock_not_available THEN
    RAISE EXCEPTION 'Jumia selection source is busy; reload and retry' USING ERRCODE = '55P03';
  END;

  v_accept_at := pg_catalog.clock_timestamp();
  IF private.merchant_has_marketplace_sync_v1(p_merchant_id, v_accept_at) IS NOT TRUE THEN
    RAISE EXCEPTION 'Marketplace sync entitlement required' USING ERRCODE = '42501';
  END IF;
  IF v_selection.expires_at <= v_accept_at THEN
    RAISE EXCEPTION 'Jumia selection is unavailable or expired' USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_agg(jsonb_build_object(
    'productId', source.product_id,
    'sourceVersion', source.source_version,
    'productUpdatedAt', source.projection #>> '{product,updatedAt}',
    'hasVariants', source.projection #>> '{product,hasVariants}',
    'variants', COALESCE(source.projection->'variants', '[]'::jsonb)
  ) ORDER BY source.product_id)
  INTO v_source_snapshot
  FROM (
    SELECT selected.product_id,
      private.jumia_product_export_source_projection_v1(p_merchant_id, selected.product_id) AS projection,
      private.jumia_product_export_source_version_v1(p_merchant_id, selected.product_id) AS source_version
    FROM unnest(p_product_ids) AS selected(product_id)
  ) AS source;

  IF jsonb_array_length(COALESCE(p_source_versions, '[]'::jsonb)) <> cardinality(p_product_ids)
    OR (SELECT count(DISTINCT item->>'productId') FROM jsonb_array_elements(p_source_versions) AS rows(item)) <> cardinality(p_product_ids) THEN
    RAISE EXCEPTION 'Jumia source versions must cover each selected product exactly once' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM unnest(p_product_ids) AS selected(product_id)
    LEFT JOIN public.jumia_product_export_selection_items AS snapshot
      ON snapshot.selection_id = p_selection_id AND snapshot.merchant_id = p_merchant_id
      AND snapshot.product_id = selected.product_id
    LEFT JOIN jsonb_array_elements(p_source_versions) AS supplied(value)
      ON supplied.value->>'productId' = selected.product_id::text
    WHERE snapshot.product_id IS NULL
      OR supplied.value->>'sourceVersion' IS DISTINCT FROM snapshot.source_version
      OR NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_source_snapshot) AS current(value)
        WHERE current.value->>'productId' = selected.product_id::text
          AND current.value->>'sourceVersion' = snapshot.source_version
      )
      OR NOT EXISTS (
        SELECT 1 FROM public.products AS product
        WHERE product.id = selected.product_id AND product.merchant_id = p_merchant_id
          AND product.status = 'active'
          AND (product.category_id = p_category_id OR EXISTS (
            SELECT 1 FROM public.product_categories AS membership
            WHERE membership.product_id = product.id AND membership.category_id = p_category_id
          ))
      )
  ) THEN
    RAISE EXCEPTION 'Jumia selection source is stale or out of scope' USING ERRCODE = '22023';
  END IF;
  RETURN v_source_snapshot;
END;
$$;

REVOKE ALL ON FUNCTION private.capture_jumia_export_intent_source(uuid, uuid, uuid, uuid[], jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.validate_jumia_export_intent_items(
  p_product_ids uuid[], p_items jsonb, p_source_snapshot jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_product_id uuid;
  v_source_record jsonb;
  v_expected_variants uuid[];
  v_actual_variants uuid[];
  v_has_variants boolean;
  v_product_item_count integer;
  v_total_product_items integer;
  v_item_count integer;
BEGIN
  SELECT count(*)::integer INTO v_item_count FROM jsonb_array_elements(p_items);
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS rows(item)
    WHERE NOT (item->>'productId') = ANY(SELECT selected::text FROM unnest(p_product_ids) AS selected)
  ) THEN
    RAISE EXCEPTION 'Jumia item intent is invalid or outside the selection' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(p_product_ids) AS selected(product_id)
    WHERE NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(p_items) AS rows(item)
      WHERE item->>'productId' = selected.product_id::text
    )
  ) THEN
    RAISE EXCEPTION 'Jumia item intent must cover every selected product' USING ERRCODE = '22023';
  END IF;
  FOREACH v_product_id IN ARRAY p_product_ids LOOP
    SELECT current.value INTO v_source_record
    FROM jsonb_array_elements(p_source_snapshot) AS current(value)
    WHERE current.value->>'productId' = v_product_id::text;
    v_has_variants := (v_source_record->>'hasVariants')::boolean;
    SELECT COALESCE(array_agg((variant.value->>'id')::uuid ORDER BY variant.value->>'id'), ARRAY[]::uuid[])
      INTO v_expected_variants
    FROM jsonb_array_elements(v_source_record->'variants') AS variant(value)
    WHERE COALESCE((variant.value->>'isInventoryAnchor')::boolean, false) IS FALSE;
    SELECT COALESCE(array_agg((item->>'variantId')::uuid ORDER BY item->>'variantId'), ARRAY[]::uuid[]),
      count(*)::integer
      INTO v_actual_variants, v_product_item_count
    FROM jsonb_array_elements(p_items) AS rows(item)
    WHERE item->>'productId' = v_product_id::text
      AND item->>'variantId' IS NOT NULL;
    SELECT count(*)::integer INTO v_total_product_items
    FROM jsonb_array_elements(p_items) AS rows(item)
    WHERE item->>'productId' = v_product_id::text;
    IF v_has_variants IS TRUE THEN
      IF cardinality(v_expected_variants) = 0 OR v_expected_variants IS DISTINCT FROM v_actual_variants
        OR v_product_item_count <> cardinality(v_expected_variants)
        OR v_total_product_items <> cardinality(v_expected_variants) THEN
        RAISE EXCEPTION 'Jumia item intent must cover every current sellable variant' USING ERRCODE = '22023';
      END IF;
    ELSE
      SELECT count(*)::integer INTO v_product_item_count
      FROM jsonb_array_elements(p_items) AS rows(item)
      WHERE item->>'productId' = v_product_id::text
        AND item->>'variantId' IS NULL;
      IF v_product_item_count <> 1 OR v_total_product_items <> 1 THEN
        RAISE EXCEPTION 'Non-variant Jumia products require one product item' USING ERRCODE = '22023';
      END IF;
    END IF;
  END LOOP;
  RETURN v_item_count;
END;
$$;

REVOKE ALL ON FUNCTION private.validate_jumia_export_intent_items(uuid[], jsonb, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
