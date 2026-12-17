BEGIN;

-- Replace only the private R7 resolver. Preserve the exact digest contract,
-- source checks and ACLs, but use the acquisition fence's edge whitespace
-- and UTF-8 byte bound. Internal spaces are part of the canonical SKU.
CREATE OR REPLACE FUNCTION private.resolve_jumia_exact_batch_v1(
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
      WHERE (item->>'sellerSku') IS NULL
        OR octet_length(item->>'sellerSku') NOT BETWEEN 1 AND 512
        OR (item->>'sellerSku') <> btrim(item->>'sellerSku',
          U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
        OR (item->>'sellerSku') COLLATE "C" ~ U&'[\0001-\001F\007F-\009F]') THEN RETURN NULL; END IF;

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

COMMIT;
