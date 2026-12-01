-- PR 3 (2/3): SECURITY INVOKER edge storefront product projection and
-- per-variant availability overlay RPCs under anon RLS.

CREATE OR REPLACE FUNCTION public.project_edge_storefront_products(
  p_merchant_id uuid,
  p_product_ids uuid[]
)
RETURNS TABLE(product_id uuid, projected jsonb)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  WITH merchant_ctx AS (
    SELECT m.id, UPPER(COALESCE(NULLIF(pg_catalog.btrim(m.payout_currency), ''), 'NGN')) AS currency
    FROM public.merchants m
    WHERE m.id = p_merchant_id AND m.is_published IS TRUE
  ),
  target_products AS (
    SELECT p.id, p.slug, p.sku, p.name, p.description, p.meta_description, p.price,
           p.brand, p.condition, p.category, p.category_id, p.images, p.manage_stock,
           p.has_variants, p.stock, p.stock_quantity, p.inventory_tracking_policy
    FROM public.products p
    JOIN merchant_ctx mc ON mc.id = p.merchant_id
    WHERE COALESCE(pg_catalog.cardinality(p_product_ids), 0) BETWEEN 1 AND 100
      AND p.id = ANY(p_product_ids)
      AND p.status = 'active'
      AND (p.is_parent IS TRUE OR p.parent_product_id IS NULL)
  ),
  variant_rows AS (
    SELECT v.*
    FROM public.get_storefront_product_variants(
      ARRAY(SELECT tp.id FROM target_products tp)
    ) v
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
    CROSS JOIN LATERAL public.get_public_serialized_variant_availability_counts(
      p_merchant_id,
      si.ids,
      NULL
    ) s
    WHERE s.variant_id IS NULL
  )
  SELECT
    tp.id AS product_id,
    (
      jsonb_build_object(
        'id', tp.id::text,
        'slug', COALESCE(NULLIF(pg_catalog.btrim(tp.slug), ''), tp.id::text),
        'name', tp.name,
        'categorySlug', COALESCE(cat_choice.slug, ''),
        'categoryName', COALESCE(cat_choice.name, NULLIF(pg_catalog.btrim(tp.category), ''), 'General'),
        'brand', COALESCE(NULLIF(pg_catalog.btrim(tp.brand), ''), 'Generic'),
        'condition', COALESCE(NULLIF(pg_catalog.btrim(tp.condition), ''), 'new'),
        'priceNgn', (tp.price)::double precision,
        'price', (tp.price)::double precision,
        'currency', mc.currency,
        'inStock', avail.in_stock,
        'available', avail.in_stock,
        'has_variants', COALESCE(tp.has_variants, false) OR jsonb_array_length(vproj.variants_json) > 0,
        'requiresVariant', COALESCE(tp.has_variants, false) OR jsonb_array_length(vproj.variants_json) > 0,
        'imageUrl', img_choice.image_url,
        'imageAlt', tp.name,
        'shortSpecs', pg_catalog.left(
          COALESCE(NULLIF(pg_catalog.btrim(tp.meta_description), ''), NULLIF(pg_catalog.btrim(tp.description), ''), tp.name),
          240
        ),
        'canonicalPath', CASE
          WHEN COALESCE(cat_choice.slug, '') <> ''
            THEN '/' || cat_choice.slug || '/' || COALESCE(NULLIF(pg_catalog.btrim(tp.slug), ''), tp.id::text)
          ELSE '/products/' || COALESCE(NULLIF(pg_catalog.btrim(tp.slug), ''), tp.id::text)
        END,
        'variants', vproj.variants_json
      )
      || CASE WHEN NULLIF(pg_catalog.btrim(tp.sku), '') IS NOT NULL
           THEN jsonb_build_object('sku', pg_catalog.btrim(tp.sku)) ELSE '{}'::jsonb END
      || CASE WHEN cat_choice.id IS NOT NULL
           THEN jsonb_build_object('categoryId', cat_choice.id::text) ELSE '{}'::jsonb END
    ) AS projected
  FROM target_products tp
  CROSS JOIN merchant_ctx mc
  LEFT JOIN LATERAL (
    SELECT c.id, c.slug, c.name
    FROM public.categories c
    WHERE c.merchant_id = p_merchant_id
      AND c.is_active IS TRUE
      AND (
        c.id = tp.category_id
        OR EXISTS (
          SELECT 1 FROM public.product_categories pc
          WHERE pc.product_id = tp.id AND pc.category_id = c.id
        )
      )
    ORDER BY (c.id = tp.category_id) DESC, c.display_order ASC NULLS LAST, c.id ASC
    LIMIT 1
  ) cat_choice ON true
  LEFT JOIN LATERAL (
    SELECT COALESCE(
      (
        SELECT CASE
          WHEN jsonb_typeof(elem) = 'string' THEN elem #>> '{}'
          WHEN jsonb_typeof(elem) = 'object' THEN COALESCE(elem->>'url', '')
          ELSE ''
        END
        FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(tp.images) = 'array' THEN tp.images ELSE '[]'::jsonb END
        ) elem
        LIMIT 1
      ),
      ''
    ) AS image_url
  ) img_choice ON true
  LEFT JOIN LATERAL (
    SELECT COALESCE(
      jsonb_agg(
        (
          jsonb_build_object(
            'id', vr.id::text,
            'label', COALESCE(
              NULLIF(
                (
                  SELECT pg_catalog.string_agg(kv.value, ' / ' ORDER BY kv.key)
                  FROM jsonb_each_text(
                    CASE WHEN jsonb_typeof(vr.attributes) = 'object' THEN vr.attributes ELSE '{}'::jsonb END
                  ) kv
                  WHERE NULLIF(pg_catalog.btrim(kv.value), '') IS NOT NULL
                ),
                ''
              ),
              NULLIF(pg_catalog.btrim(vr.condition), ''),
              'Option'
            ),
            'priceNgn', COALESCE(vr.price_override, tp.price)::double precision,
            'price', COALESCE(vr.price_override, tp.price)::double precision,
            'inStock', v_in_stock.flag,
            'available', v_in_stock.flag
          )
          || CASE WHEN NULLIF(pg_catalog.btrim(vr.sku), '') IS NOT NULL
               THEN jsonb_build_object('sku', pg_catalog.btrim(vr.sku)) ELSE '{}'::jsonb END
          || CASE WHEN jsonb_typeof(vr.attributes) = 'object' AND NULLIF(pg_catalog.btrim(vr.attributes->>'storage'), '') IS NOT NULL
               THEN jsonb_build_object('storage', pg_catalog.btrim(vr.attributes->>'storage')) ELSE '{}'::jsonb END
          || CASE WHEN jsonb_typeof(vr.attributes) = 'object' AND NULLIF(pg_catalog.btrim(vr.attributes->>'color'), '') IS NOT NULL
               THEN jsonb_build_object('color', pg_catalog.btrim(vr.attributes->>'color')) ELSE '{}'::jsonb END
        )
        ORDER BY vr.created_at ASC, vr.id ASC
      ),
      '[]'::jsonb
    ) AS variants_json,
    COALESCE(pg_catalog.bool_or(v_in_stock.flag), false) AS any_variant_in_stock,
    pg_catalog.count(vr.id) AS variant_count
    FROM variant_rows vr
    CROSS JOIN LATERAL (
      SELECT CASE
        WHEN vr.effective_policy = 'serialized_strict' THEN COALESCE(vr.available_units, 0) > 0
        WHEN vr.effective_policy = 'serialized_then_unlimited' THEN true
        WHEN tp.manage_stock IS FALSE THEN true
        ELSE COALESCE(vr.stock_quantity, 0) > 0
      END AS flag
    ) v_in_stock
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
$$;
REVOKE ALL ON FUNCTION public.project_edge_storefront_products(uuid, uuid[])
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.project_edge_storefront_products(uuid, uuid[])
  TO anon, authenticated;
