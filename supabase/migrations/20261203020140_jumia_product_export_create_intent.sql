CREATE OR REPLACE FUNCTION public.create_jumia_product_export_batch_intent(p_intent jsonb)
RETURNS TABLE(batch_id uuid, status text, total_items integer, replayed boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_merchant_id uuid;
  v_integration_id uuid;
  v_selection_id uuid;
  v_category_id uuid;
  v_key text;
  v_business_client text;
  v_contract jsonb;
  v_fingerprint text;
  v_batch public.jumia_product_export_batches%ROWTYPE;
  v_integration public.marketplace_integrations%ROWTYPE;
  v_product_ids uuid[];
  v_source_versions jsonb;
  v_items jsonb;
  v_item jsonb;
  v_product_id uuid;
  v_variant_id uuid;
  v_version text;
  v_source_snapshot jsonb;
  v_source_record jsonb;
  v_inserted_count integer := 0;
  v_inserted_rows integer;
  v_item_count integer;
BEGIN
  -- Bound direct RPC work before array normalization and product/source loops.
  IF v_user_id IS NULL OR jsonb_typeof(p_intent) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Not authorized to create Jumia export intent' USING ERRCODE = '42501';
  END IF;
  IF octet_length(p_intent::text) > 2097152
    OR jsonb_typeof(p_intent->'productIds') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_intent->'sourceVersions') IS DISTINCT FROM 'array'
    OR jsonb_typeof(p_intent->'items') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Jumia export intent exceeds bounded request limits' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_intent->'productIds') NOT BETWEEN 1 AND 500
    OR jsonb_array_length(p_intent->'sourceVersions') NOT BETWEEN 1 AND 500
    OR jsonb_array_length(p_intent->'items') NOT BETWEEN 1 AND 2000 THEN
    RAISE EXCEPTION 'Jumia export intent exceeds bounded request limits' USING ERRCODE = '22023';
  END IF;
  BEGIN
    v_merchant_id := (p_intent->>'merchantId')::uuid;
    v_integration_id := (p_intent->>'integrationId')::uuid;
    v_selection_id := (p_intent->>'selectionId')::uuid;
    v_category_id := (p_intent->>'sourceCategoryId')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'Invalid Jumia export intent identifiers' USING ERRCODE = '22023';
  END;
  IF jsonb_typeof(p_intent->'idempotencyKey') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'Invalid Jumia export intent contract' USING ERRCODE = '22023';
  END IF;
  v_key := p_intent->>'idempotencyKey';
  v_business_client := p_intent->>'businessClientCode';
  IF p_intent ? 'jumiaEnvironment' THEN
    RAISE EXCEPTION 'Jumia runtime environment is not part of the intent contract'
      USING ERRCODE = '22023';
  END IF;
  IF v_business_client IS NULL OR btrim(v_business_client) = '' THEN
    RAISE EXCEPTION 'Invalid Jumia export intent contract' USING ERRCODE = '22023';
  END IF;
  IF v_merchant_id IS NULL OR v_integration_id IS NULL OR v_selection_id IS NULL
    OR v_category_id IS NULL OR v_key IS NULL OR btrim(v_key) <> v_key
    OR char_length(v_key) NOT BETWEEN 8 AND 200 THEN
    RAISE EXCEPTION 'Invalid Jumia export intent contract' USING ERRCODE = '22023';
  END IF;
  IF NOT (
    EXISTS (SELECT 1 FROM public.merchants AS merchant
      WHERE merchant.id = v_merchant_id AND merchant.user_id = v_user_id)
    OR public.check_staff_permission(v_user_id, v_merchant_id, 'integrations', 'manage')
  ) THEN
    RAISE EXCEPTION 'Not authorized to manage Jumia export intent' USING ERRCODE = '42501';
  END IF;

  SELECT normalized.product_ids, normalized.source_versions, normalized.items
  INTO v_product_ids, v_source_versions, v_items
  FROM private.normalize_jumia_export_intent_selection(p_intent) AS normalized;
  v_contract := jsonb_build_object(
    'integrationId', v_integration_id,
    'businessClientCode', v_business_client,
    'selectionId', v_selection_id,
    'sourceCategoryId', v_category_id,
    'productIds', to_jsonb(v_product_ids),
    'sourceVersions', COALESCE(v_source_versions, '[]'::jsonb),
    'items', COALESCE(v_items, '[]'::jsonb)
  );
  v_fingerprint := encode(extensions.digest(convert_to(v_contract::text, 'UTF8'), 'sha256'), 'hex');

  -- Serialize same-key calls before mutable eligibility checks. Authentication
  -- and current merchant permission above still apply to replay.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_merchant_id::text || ':' || v_key, 0)
  );
  SELECT batch.* INTO v_batch
  FROM public.jumia_product_export_batches AS batch
  WHERE batch.merchant_id = v_merchant_id AND batch.idempotency_key = v_key;
  IF FOUND THEN
    IF v_batch.request_contract IS DISTINCT FROM v_contract THEN
      RAISE EXCEPTION 'Jumia idempotency key conflicts with an existing request' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT v_batch.id, v_batch.status, v_batch.total_items, true;
    RETURN;
  END IF;

  -- The integration is the first business row lock for new work; its metadata
  -- is identity only, not provider evidence. A future worker must resolve and
  -- revalidate the exact runtime environment immediately before remote work.
  -- Later claim
  -- and cancellation paths use integration -> batch -> feed consistently.
  SELECT integration.* INTO v_integration
  FROM public.marketplace_integrations AS integration
  WHERE integration.id = v_integration_id AND integration.merchant_id = v_merchant_id
  FOR UPDATE;
  IF NOT FOUND OR v_integration.platform IS DISTINCT FROM 'jumia' OR v_integration.is_active IS NOT TRUE
    OR upper(btrim(v_integration.country_code)) IS DISTINCT FROM 'NG' OR v_integration.shop_id IS NULL
    OR btrim(v_integration.shop_id) = '' OR v_integration.marketplace_key IS NULL
    OR btrim(v_integration.marketplace_key) = ''
    OR lower(btrim(v_integration.shop_id)) IN ('oauth', 'default', 'unknown', 'null', 'undefined')
    OR lower(btrim(v_integration.marketplace_key)) IN ('default', 'oauth', 'unknown', 'null', 'undefined')
    OR v_integration.marketplace_key IS DISTINCT FROM v_business_client THEN
    RAISE EXCEPTION 'Jumia integration destination unavailable' USING ERRCODE = '55000';
  END IF;

  v_source_snapshot := private.capture_jumia_export_intent_source(
    v_merchant_id, v_selection_id, v_category_id, v_product_ids, v_source_versions
  );
  v_item_count := private.validate_jumia_export_intent_items(
    v_product_ids, v_items, v_source_snapshot
  );

  INSERT INTO public.jumia_product_export_batches (
    merchant_id, integration_id, jumia_shop_id,
    business_client_code, country_code, selection_id, source_category_id,
    idempotency_key, request_contract, request_fingerprint, total_items, created_by
  ) VALUES (
    v_merchant_id, v_integration_id, v_integration.shop_id,
    v_integration.marketplace_key, upper(v_integration.country_code), v_selection_id,
    v_category_id, v_key, v_contract, v_fingerprint, v_item_count, v_user_id
  ) RETURNING * INTO v_batch;

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_items)
  LOOP
    v_product_id := (v_item->>'productId')::uuid;
    v_variant_id := (v_item->>'variantId')::uuid;
    SELECT current.value INTO v_source_record
    FROM jsonb_array_elements(v_source_snapshot) AS current(value)
    WHERE current.value->>'productId' = v_product_id::text;
    v_version := v_source_record->>'sourceVersion';
    IF v_version IS NULL THEN
      RAISE EXCEPTION 'Jumia source disappeared during intent acceptance' USING ERRCODE = '22023';
    END IF;
    IF v_variant_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(v_source_record->'variants') AS variant(value)
      WHERE variant.value->>'id' = v_variant_id::text
        AND COALESCE((variant.value->>'isInventoryAnchor')::boolean, false) IS FALSE
    ) THEN
      RAISE EXCEPTION 'Jumia variant is unavailable or not sellable' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.jumia_product_export_batch_items (
      batch_id, merchant_id, source_product_id, source_variant_id,
      product_id, variant_id, source_version, product_updated_at,
      variant_updated_at, parent_sku, seller_sku, jumia_category_code, mapping_intent
    )
    SELECT v_batch.id, v_merchant_id, v_product_id, v_variant_id,
      v_product_id, v_variant_id, v_version,
      (v_source_record->>'productUpdatedAt')::timestamptz,
      (SELECT (variant.value->>'updatedAt')::timestamptz
       FROM jsonb_array_elements(v_source_record->'variants') AS variant(value)
       WHERE variant.value->>'id' = v_variant_id::text),
      v_item->>'parentSku', v_item->>'sellerSku', v_item->>'jumiaCategoryCode',
      v_item->'mappingIntent'
    ;
    GET DIAGNOSTICS v_inserted_rows = ROW_COUNT;
    v_inserted_count := v_inserted_count + v_inserted_rows;
  END LOOP;

  IF v_inserted_count <> v_item_count THEN
    RAISE EXCEPTION 'Jumia source changed during intent acceptance' USING ERRCODE = '22023';
  END IF;

  -- The accepted intent is inert: no feed group or mapping is created here.
  RETURN QUERY SELECT v_batch.id, v_batch.status, v_batch.total_items, false;
END;
$$;

REVOKE ALL ON FUNCTION public.create_jumia_product_export_batch_intent(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
