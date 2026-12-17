BEGIN;

-- Keep R2's immutable contract/fingerprint and historical rows unchanged.
-- A caller can neither write this binding nor authenticate it by passing
-- similarly named JSON fields to the legacy RPC.
CREATE TABLE private.jumia_verified_batch_handoffs_v1 (
  batch_id uuid PRIMARY KEY REFERENCES public.jumia_product_export_batches(id) ON DELETE CASCADE,
  shop_id text NOT NULL,
  confirmation jsonb NOT NULL
);
ALTER TABLE private.jumia_verified_batch_handoffs_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.jumia_verified_batch_handoffs_v1 FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public.create_jumia_product_export_batch_intent(jsonb) SET SCHEMA private;
REVOKE ALL ON FUNCTION private.create_jumia_product_export_batch_intent(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

-- One snapshot for the whole frozen selection. The browser does not name
-- products, variants or SKUs. This resolves source-only intent, not provider
-- metadata, scope, approval, a prepared feed or permission to dispatch.
CREATE FUNCTION private.resolve_jumia_exact_batch_v1(
  p_merchant uuid, p_integration uuid, p_selection uuid, p_category uuid,
  p_jumia_category text
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = '' SET timezone = 'UTC' AS $$
DECLARE
  selection public.jumia_product_export_selections%ROWTYPE;
  destination public.marketplace_integrations%ROWTYPE;
  source jsonb;
  versions jsonb;
  product_ids jsonb;
  items jsonb;
  intent jsonb;
  product_count integer;
  item_count integer;
  versions_match boolean;
BEGIN
  SELECT * INTO selection FROM public.jumia_product_export_selections s
  WHERE s.id = p_selection AND s.merchant_id = p_merchant
    AND s.source_category_id = p_category AND s.expires_at > statement_timestamp()
    AND s.total_items BETWEEN 1 AND 500;
  IF NOT FOUND OR NOT EXISTS (
    SELECT FROM public.categories c WHERE c.id = p_category
      AND c.merchant_id = p_merchant AND c.is_active AND lower(btrim(c.name)) = 'gaming'
  ) THEN RETURN NULL; END IF;

  SELECT * INTO destination FROM public.marketplace_integrations i
  WHERE i.id = p_integration AND i.merchant_id = p_merchant
    AND i.platform = 'jumia' AND i.is_active AND i.country_code = 'NG'
    AND octet_length(i.shop_id) BETWEEN 1 AND 256
    AND char_length(i.marketplace_key) BETWEEN 1 AND 128
    AND i.shop_id = btrim(i.shop_id) AND i.marketplace_key = btrim(i.marketplace_key)
    AND i.shop_id !~ '[[:cntrl:]]' AND i.marketplace_key !~ '[[:cntrl:]]'
    AND lower(i.shop_id) NOT IN ('oauth', 'default', 'unknown', 'null', 'undefined')
    AND lower(i.marketplace_key) NOT IN ('oauth', 'default', 'unknown', 'null', 'undefined');
  IF NOT FOUND THEN RETURN NULL; END IF;

  -- Bound rows before building JSON. Reject out-of-tenant variants and
  -- inconsistent standalone/variation shapes, even if the snapshot is fresh.
  SELECT count(*) INTO item_count FROM (
    SELECT 1 FROM public.jumia_product_export_selection_items s
    LEFT JOIN public.product_variants v ON v.product_id = s.product_id
      AND v.is_inventory_anchor IS NOT TRUE
    WHERE s.selection_id = p_selection AND s.merchant_id = p_merchant
    LIMIT 2001
  ) bounded;
  IF item_count NOT BETWEEN 1 AND 2000 OR EXISTS (
    SELECT FROM public.jumia_product_export_selection_items s
    JOIN public.product_variants v ON v.product_id = s.product_id
    WHERE s.selection_id = p_selection AND s.merchant_id = p_merchant
      AND v.merchant_id IS DISTINCT FROM p_merchant
  ) THEN RETURN NULL; END IF;

  WITH members AS MATERIALIZED (
    SELECT s.product_id, s.source_version,
      private.jumia_product_export_source_projection_v1(p_merchant, s.product_id) AS projection
    FROM public.jumia_product_export_selection_items s
    WHERE s.selection_id = p_selection AND s.merchant_id = p_merchant
    ORDER BY s.product_id LIMIT 501
  )
  SELECT count(*), jsonb_agg(product_id ORDER BY product_id),
    jsonb_agg(jsonb_build_object('productId', product_id, 'sourceVersion', source_version)
      ORDER BY product_id),
    bool_and(projection IS NOT NULL
      AND projection #>> '{product,status}' = 'active'
      AND EXISTS (SELECT FROM jsonb_array_elements(projection->'categoryMemberships') category
        WHERE category->>'id' = p_category::text)
      AND source_version = encode(extensions.digest(convert_to(projection::text,'UTF8'), 'sha256'), 'hex')),
    jsonb_agg(projection ORDER BY product_id)
  INTO product_count, product_ids, versions, versions_match, source
  FROM members;
  IF product_count <> selection.total_items OR versions_match IS NOT TRUE THEN RETURN NULL; END IF;

  IF EXISTS (
    SELECT FROM jsonb_array_elements(source) p
    CROSS JOIN LATERAL (
      SELECT count(*) FILTER (WHERE v->'isInventoryAnchor' = 'true'::jsonb) AS anchors,
        min(v->>'id') FILTER (WHERE v->'isInventoryAnchor' = 'true'::jsonb) AS anchor_id,
        count(*) FILTER (WHERE v->'isInventoryAnchor' = 'false'::jsonb) AS sellable
      FROM jsonb_array_elements(p->'variants') v
    ) variant_scope
    WHERE p #> '{product,hasVariants}' NOT IN ('true'::jsonb, 'false'::jsonb)
      OR p #> '{product,hasVariants}' IS NULL
      OR (p #> '{product,hasVariants}' = 'false'::jsonb AND variant_scope.sellable > 0)
      OR (p #> '{product,hasVariants}' = 'true'::jsonb AND jsonb_array_length(p->'variants') = 0)
      OR variant_scope.anchors > 1
      OR variant_scope.anchor_id IS DISTINCT FROM p #>> '{product,inventoryAnchorVariantId}'
  ) THEN RETURN NULL; END IF;

  SELECT jsonb_agg(jsonb_build_object(
      'productId', p #>> '{product,id}', 'variantId', v->>'id',
      'sellerSku', CASE WHEN v IS NULL THEN p #>> '{product,sku}' ELSE v->>'sku' END,
      'parentSku', CASE WHEN v IS NULL THEN p #>> '{product,sku}' ELSE variants.first_sku END,
      'jumiaCategoryCode', p_jumia_category, 'mappingIntent', '{}'::jsonb
    ) ORDER BY p #>> '{product,id}', v->>'id')
  INTO items
  FROM jsonb_array_elements(source) p
  LEFT JOIN LATERAL (
    SELECT v, first_value(v->>'sku') OVER (ORDER BY (v->>'id')::uuid) AS first_sku
    FROM jsonb_array_elements(p->'variants') v WHERE (v->'isInventoryAnchor') = 'false'::jsonb
  ) variants ON true;
  IF jsonb_array_length(items) IS DISTINCT FROM item_count
    OR (SELECT count(DISTINCT (item->>'sellerSku') COLLATE "C")
      FROM jsonb_array_elements(items) item) <> item_count
    OR EXISTS (SELECT FROM jsonb_array_elements(items) item
      WHERE char_length(item->>'sellerSku') NOT BETWEEN 1 AND 512
        OR (item->>'sellerSku') <> btrim(item->>'sellerSku')
        OR (item->>'sellerSku') ~ '[[:space:][:cntrl:]]') THEN RETURN NULL; END IF;

  intent := jsonb_build_object(
    'merchantId', p_merchant, 'integrationId', p_integration, 'selectionId', p_selection,
    'sourceCategoryId', p_category, 'businessClientCode', destination.marketplace_key,
    'productIds', product_ids, 'sourceVersions', versions, 'items', items
  );
  RETURN jsonb_build_object(
    'scope', 'exact-selection', 'shopId', destination.shop_id,
    'countryCode', destination.country_code, 'expiresAt', selection.expires_at,
    'selectionProductCount', product_count, 'selectionItemCount', item_count, 'intent', intent,
    'digest', 'jumia-exact-batch-v1:' || encode(sha256(convert_to(jsonb_build_array(
      destination.shop_id, destination.country_code, p_jumia_category, intent
    )::text,'UTF8')), 'hex')
  );
END $$;
REVOKE ALL ON FUNCTION private.resolve_jumia_exact_batch_v1(uuid, uuid, uuid, uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.handoff_jumia_export_batch_v1(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET timezone = 'UTC'
SET lock_timeout = '500ms' AS $$
DECLARE
  actor uuid := (SELECT auth.uid());
  merchant uuid;
  integration uuid;
  selection_id uuid;
  category uuid;
  jumia_category text;
  key text;
  digest text;
  expected jsonb;
  proof jsonb;
  batch public.jumia_product_export_batches%ROWTYPE;
  accepted record;
BEGIN
  IF actor IS NULL THEN RAISE insufficient_privilege; END IF;
  IF jsonb_typeof(p_request) IS DISTINCT FROM 'object' OR octet_length(p_request::text) > 4096
    OR (p_request - ARRAY['merchantId','integrationId','selectionId','sourceCategoryId',
      'jumiaCategoryCode','digest','idempotencyKey']) <> '{}'::jsonb
    OR COALESCE(p_request->>'jumiaCategoryCode','') !~ '^[1-9][0-9]{0,14}$'
  THEN RAISE invalid_parameter_value; END IF;
  BEGIN
    merchant := (p_request->>'merchantId')::uuid;
    integration := (p_request->>'integrationId')::uuid;
    selection_id := (p_request->>'selectionId')::uuid;
    category := (p_request->>'sourceCategoryId')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN RAISE invalid_parameter_value;
  END;
  IF merchant IS NULL OR integration IS NULL OR selection_id IS NULL OR category IS NULL THEN
    RAISE invalid_parameter_value;
  END IF;
  IF NOT (EXISTS (SELECT FROM public.merchants m WHERE m.id = merchant AND m.user_id = actor)
    OR public.check_staff_permission(actor, merchant, 'integrations', 'manage') IS TRUE)
  THEN RAISE insufficient_privilege; END IF;

  jumia_category := p_request->>'jumiaCategoryCode';
  key := p_request->>'idempotencyKey';
  digest := p_request->>'digest';
  IF p_request ? 'idempotencyKey' OR p_request ? 'digest' THEN
    IF jsonb_typeof(p_request->'idempotencyKey') IS DISTINCT FROM 'string'
      OR jsonb_typeof(p_request->'digest') IS DISTINCT FROM 'string'
      OR char_length(key) NOT BETWEEN 8 AND 200 OR btrim(key) <> key OR key ~ '[[:cntrl:]]'
      OR digest !~ '^jumia-exact-batch-v1:[0-9a-f]{64}$'
    THEN RAISE invalid_parameter_value; END IF;
    expected := jsonb_build_object('selectionId', selection_id, 'integrationId', integration,
      'sourceCategoryId', category, 'jumiaCategoryCode', jumia_category, 'digest', digest);

    -- Share the R2 key lock. Legacy keys cannot turn into verified keys; only
    -- the exact original confirmation can replay, even after a retarget,
    -- expiry, plan downgrade or source mutation.
    PERFORM pg_advisory_xact_lock(hashtextextended(merchant::text || ':' || key, 0));
    SELECT b.* INTO batch FROM public.jumia_product_export_batches b
      WHERE b.merchant_id = merchant AND b.idempotency_key = key;
    IF FOUND THEN
      IF NOT EXISTS (SELECT FROM private.jumia_verified_batch_handoffs_v1 h
        WHERE h.batch_id = batch.id AND h.shop_id COLLATE "C" = batch.jumia_shop_id COLLATE "C"
          AND h.confirmation = expected)
      THEN RAISE unique_violation USING MESSAGE = 'Jumia idempotency key conflicts with an existing request'; END IF;
      RETURN jsonb_build_object('batch_id', batch.id, 'status', batch.status,
        'total_items', batch.total_items, 'replayed', true);
    END IF;
  END IF;

  IF private.merchant_has_marketplace_sync_v1(merchant, clock_timestamp()) IS NOT TRUE
  THEN RAISE insufficient_privilege USING MESSAGE = 'Marketplace sync entitlement required'; END IF;

  IF key IS NOT NULL THEN
    PERFORM FROM public.marketplace_integrations i WHERE i.id = integration
      AND i.merchant_id = merchant FOR UPDATE NOWAIT;
    PERFORM FROM public.jumia_product_export_selections s WHERE s.id = selection_id
      AND s.merchant_id = merchant FOR UPDATE NOWAIT;
  END IF;
  proof := private.resolve_jumia_exact_batch_v1(merchant, integration, selection_id, category, jumia_category);
  IF proof IS NULL THEN RAISE invalid_parameter_value; END IF;
  IF key IS NULL THEN RETURN proof; END IF;
  IF (proof->>'digest') COLLATE "C" IS DISTINCT FROM digest COLLATE "C" THEN
    RAISE invalid_parameter_value;
  END IF;

  -- Old atomic create locks the source rows and checks current versions and
  -- expiry again. Any race between the proof and these locks rolls back.
  SELECT * INTO STRICT accepted FROM private.create_jumia_product_export_batch_intent(
    (proof->'intent') || jsonb_build_object('idempotencyKey', key)
  );
  IF accepted.replayed OR accepted.status <> 'preflight'
    OR accepted.total_items <> (proof->>'selectionItemCount')::integer
  THEN RAISE invalid_parameter_value; END IF;
  INSERT INTO private.jumia_verified_batch_handoffs_v1(batch_id, shop_id, confirmation)
  SELECT b.id, b.jumia_shop_id, expected FROM public.jumia_product_export_batches b
  WHERE b.id = accepted.batch_id AND b.merchant_id = merchant AND b.jumia_shop_id COLLATE "C" = (proof->>'shopId') COLLATE "C";
  IF NOT FOUND THEN RAISE invalid_parameter_value; END IF;
  RETURN jsonb_build_object('batch_id', accepted.batch_id, 'status', accepted.status,
    'total_items', accepted.total_items, 'replayed', false);
END $$;
REVOKE ALL ON FUNCTION public.handoff_jumia_export_batch_v1(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.handoff_jumia_export_batch_v1(jsonb) TO authenticated;

CREATE FUNCTION public.create_jumia_product_export_batch_intent(p_intent jsonb)
RETURNS TABLE(batch_id uuid, status text, total_items integer, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := (SELECT auth.uid());
  merchant uuid;
  key text;
BEGIN
  IF actor IS NULL OR jsonb_typeof(p_intent) IS DISTINCT FROM 'object'
  THEN RAISE insufficient_privilege USING MESSAGE = 'Not authorized to create Jumia export intent'; END IF;
  IF octet_length(p_intent::text) > 2097152
  THEN RAISE invalid_parameter_value USING MESSAGE = 'Jumia export intent exceeds bounded request limits'; END IF;
  BEGIN merchant := (p_intent->>'merchantId')::uuid;
  EXCEPTION WHEN invalid_text_representation
    THEN RAISE invalid_parameter_value USING MESSAGE = 'Invalid Jumia export intent identifiers';
  END;
  key := p_intent->>'idempotencyKey';
  IF merchant IS NULL OR jsonb_typeof(p_intent->'idempotencyKey') IS DISTINCT FROM 'string'
    OR char_length(key) NOT BETWEEN 8 AND 200 OR btrim(key) <> key
  THEN RAISE invalid_parameter_value USING MESSAGE = 'Invalid Jumia export intent contract'; END IF;
  IF NOT (EXISTS (SELECT FROM public.merchants m WHERE m.id = merchant AND m.user_id = actor)
    OR public.check_staff_permission(actor, merchant, 'integrations', 'manage') IS TRUE)
  THEN RAISE insufficient_privilege USING MESSAGE = 'Not authorized to manage Jumia export intent'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(merchant::text || ':' || key, 0));
  IF EXISTS (SELECT FROM public.jumia_product_export_batches b
    JOIN private.jumia_verified_batch_handoffs_v1 h ON h.batch_id = b.id
    WHERE b.merchant_id = merchant AND b.idempotency_key = key)
  THEN RAISE unique_violation USING MESSAGE = 'Jumia idempotency key conflicts with an existing request'; END IF;
  RETURN QUERY SELECT * FROM private.create_jumia_product_export_batch_intent(p_intent);
END $$;
REVOKE ALL ON FUNCTION public.create_jumia_product_export_batch_intent(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_jumia_product_export_batch_intent(jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
