BEGIN;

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
    -- A single inventory anchor is not a sellable variant. The verified
    -- resolver checks its canonical pointer and source version before this
    -- locked validation accepts the product-level SKU fallback.
    IF v_has_variants IS TRUE AND NOT (
      cardinality(v_expected_variants) = 0
      AND jsonb_array_length(v_source_record->'variants') = 1
      AND v_source_record #> '{variants,0,isInventoryAnchor}' = 'true'::jsonb
      AND (SELECT p.inventory_anchor_variant_id::text FROM public.products p WHERE p.id = v_product_id)
        IS NOT DISTINCT FROM v_source_record #>> '{variants,0,id}'
    ) THEN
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

COMMIT;
