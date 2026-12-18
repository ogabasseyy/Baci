-- PR 3 (3/3): SECURITY INVOKER edge storefront catalog search, facet,
-- collection, and PDP RPCs under anon RLS.

CREATE OR REPLACE FUNCTION public.search_edge_storefront_catalog(
  p_merchant_id uuid,
  p_query text DEFAULT NULL,
  p_category_slug text DEFAULT NULL,
  p_category_id uuid DEFAULT NULL,
  p_brand text DEFAULT NULL,
  p_condition text DEFAULT NULL,
  p_limit integer DEFAULT 24,
  p_page integer DEFAULT 1
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 24), 1), 48);
  v_page integer := LEAST(GREATEST(COALESCE(p_page, 1), 1), 200);
  v_offset integer := (v_page - 1) * v_limit;
  v_q text := NULLIF(pg_catalog.btrim(COALESCE(p_query, '')), '');
  v_q_like text := CASE
    WHEN NULLIF(pg_catalog.btrim(COALESCE(p_query, '')), '') IS NOT NULL
      THEN '%' || pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(pg_catalog.btrim(p_query), '\', '\\'), '%', '\%'), '_', '\_') || '%'
    ELSE NULL
  END;
  v_cat_slug text := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_category_slug, ''))), '');
  v_brand text := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_brand, ''))), '');
  v_cond text := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_condition, ''))), '');
  v_struct_gen bigint := 0;
  v_avail_gen bigint := 0;
  v_cat_exists boolean := true;
  v_cat_title text := NULL;
  v_result jsonb;
BEGIN
  IF v_cat_slug = 'all' THEN v_cat_slug := NULL; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.merchants m WHERE m.id = p_merchant_id AND m.is_published IS TRUE) THEN
    RETURN jsonb_build_object(
      'merchantId', COALESCE(p_merchant_id::text, ''),
      'generation', 0,
      'availabilityGeneration', 0,
      'title', 'Storefront',
      'categoryExists', false,
      'products', '[]'::jsonb,
      'facets', jsonb_build_object('brands', '[]'::jsonb, 'conditions', '[]'::jsonb, 'totalMatches', 0)
    );
  END IF;

  SELECT COALESCE(g.catalog_structure_generation, g.generation, 1),
         COALESCE(g.availability_generation, g.generation, 1)
  INTO v_struct_gen, v_avail_gen
  FROM public.experience_catalog_generations g
  WHERE g.merchant_id = p_merchant_id;
  v_struct_gen := COALESCE(v_struct_gen, 1);
  v_avail_gen := COALESCE(v_avail_gen, 1);

  IF v_cat_slug IS NOT NULL OR p_category_id IS NOT NULL THEN
    SELECT c.name INTO v_cat_title
    FROM public.categories c
    WHERE c.merchant_id = p_merchant_id
      AND c.is_active IS TRUE
      AND (v_cat_slug IS NULL OR pg_catalog.lower(c.slug) = v_cat_slug)
      AND (p_category_id IS NULL OR c.id = p_category_id)
    ORDER BY c.display_order ASC NULLS LAST, c.id ASC
    LIMIT 1;
    v_cat_exists := v_cat_title IS NOT NULL;
  END IF;

  WITH matched AS (
    SELECT p.id, p.created_at,
           COALESCE(NULLIF(pg_catalog.btrim(p.brand), ''), 'Generic') AS brand_label,
           COALESCE(NULLIF(pg_catalog.btrim(p.condition), ''), 'new') AS cond_label
    FROM public.products p
    WHERE p.merchant_id = p_merchant_id
      AND p.status = 'active'
      AND (p.is_parent IS TRUE OR p.parent_product_id IS NULL)
      AND (
        (v_cat_slug IS NULL AND p_category_id IS NULL)
        OR EXISTS (
          SELECT 1 FROM public.categories c
          WHERE c.merchant_id = p_merchant_id
            AND c.is_active IS TRUE
            AND (v_cat_slug IS NULL OR pg_catalog.lower(c.slug) = v_cat_slug)
            AND (p_category_id IS NULL OR c.id = p_category_id)
            AND (
              c.id = p.category_id
              OR EXISTS (
                SELECT 1 FROM public.product_categories pc
                WHERE pc.product_id = p.id AND pc.category_id = c.id
              )
            )
        )
      )
      AND (v_brand IS NULL OR pg_catalog.lower(COALESCE(NULLIF(pg_catalog.btrim(p.brand), ''), 'Generic')) = v_brand)
      AND (v_cond IS NULL OR pg_catalog.lower(COALESCE(NULLIF(pg_catalog.btrim(p.condition), ''), 'new')) = v_cond)
      AND (
        v_q_like IS NULL
        OR p.name ILIKE v_q_like ESCAPE '\'
        OR COALESCE(p.brand, '') ILIKE v_q_like ESCAPE '\'
        OR COALESCE(p.sku, '') ILIKE v_q_like ESCAPE '\'
        OR COALESCE(p.description, '') ILIKE v_q_like ESCAPE '\'
      )
  ),
  paged_ids AS (
    SELECT m.id, pg_catalog.row_number() OVER (ORDER BY m.created_at DESC, m.id ASC) AS ord
    FROM matched m
    ORDER BY m.created_at DESC, m.id ASC
    OFFSET v_offset LIMIT v_limit
  ),
  page_array AS MATERIALIZED (
    SELECT ids
    FROM (
      SELECT ARRAY(SELECT p2.id FROM paged_ids p2 ORDER BY p2.ord ASC) AS ids
    ) raw_page
    WHERE COALESCE(pg_catalog.cardinality(raw_page.ids), 0) > 0
  ),
  projected_rows AS MATERIALIZED (
    SELECT pr.product_id, pr.projected
    FROM page_array pa
    CROSS JOIN LATERAL public.project_edge_storefront_products(p_merchant_id, pa.ids) pr
  ),
  projected_page AS (
    SELECT COALESCE(jsonb_agg(pr.projected ORDER BY pi.ord ASC), '[]'::jsonb) AS items
    FROM paged_ids pi
    JOIN projected_rows pr ON pr.product_id = pi.id
  ),
  brand_facets AS (
    SELECT COALESCE(
      jsonb_agg(jsonb_build_object('value', b.brand_label, 'count', b.cnt) ORDER BY b.cnt DESC, b.brand_key ASC),
      '[]'::jsonb
    ) AS items
    FROM (
      SELECT pg_catalog.lower(m.brand_label) AS brand_key,
             pg_catalog.min(m.brand_label) AS brand_label,
             pg_catalog.count(*)::integer AS cnt
      FROM matched m
      GROUP BY pg_catalog.lower(m.brand_label)
      ORDER BY cnt DESC, brand_key ASC
      LIMIT 100
    ) b
  ),
  cond_facets AS (
    SELECT COALESCE(
      jsonb_agg(jsonb_build_object('value', c.cond_label, 'count', c.cnt) ORDER BY c.cnt DESC, c.cond_key ASC),
      '[]'::jsonb
    ) AS items
    FROM (
      SELECT pg_catalog.lower(m.cond_label) AS cond_key,
             pg_catalog.min(m.cond_label) AS cond_label,
             pg_catalog.count(*)::integer AS cnt
      FROM matched m
      GROUP BY pg_catalog.lower(m.cond_label)
      ORDER BY cnt DESC, cond_key ASC
      LIMIT 100
    ) c
  )
  SELECT jsonb_build_object(
    'merchantId', p_merchant_id::text,
    'generation', v_struct_gen,
    'availabilityGeneration', v_avail_gen,
    'title', COALESCE(
      v_cat_title,
      CASE WHEN v_q IS NOT NULL THEN 'Search: "' || pg_catalog.left(v_q, 80) || '"' ELSE 'Featured Products' END
    ),
    'categoryExists', v_cat_exists,
    'products', COALESCE((SELECT items FROM projected_page), '[]'::jsonb),
    'facets', jsonb_build_object(
      'brands', (SELECT items FROM brand_facets),
      'conditions', (SELECT items FROM cond_facets),
      'totalMatches', (SELECT pg_catalog.count(*)::integer FROM matched)
    )
  ) INTO v_result;

  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.search_edge_storefront_catalog(uuid, text, text, uuid, text, text, integer, integer)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.search_edge_storefront_catalog(uuid, text, text, uuid, text, text, integer, integer)
  TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_edge_storefront_product(
  p_merchant_id uuid,
  p_product_slug text DEFAULT NULL,
  p_product_id uuid DEFAULT NULL,
  p_sku text DEFAULT NULL,
  p_category_slug text DEFAULT NULL,
  p_category_id uuid DEFAULT NULL
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_slug text := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_product_slug, ''))), '');
  v_sku text := NULLIF(pg_catalog.btrim(COALESCE(p_sku, '')), '');
  v_cat_slug text := NULLIF(pg_catalog.lower(pg_catalog.btrim(COALESCE(p_category_slug, ''))), '');
  v_struct_gen bigint := 0;
  v_avail_gen bigint := 0;
  v_target_id uuid;
  v_product jsonb := NULL;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.merchants m WHERE m.id = p_merchant_id AND m.is_published IS TRUE) THEN
    RETURN jsonb_build_object(
      'merchantId', COALESCE(p_merchant_id::text, ''),
      'generation', 0,
      'availabilityGeneration', 0,
      'product', NULL
    );
  END IF;

  SELECT COALESCE(g.catalog_structure_generation, g.generation, 1),
         COALESCE(g.availability_generation, g.generation, 1)
  INTO v_struct_gen, v_avail_gen
  FROM public.experience_catalog_generations g
  WHERE g.merchant_id = p_merchant_id;
  v_struct_gen := COALESCE(v_struct_gen, 1);
  v_avail_gen := COALESCE(v_avail_gen, 1);

  IF v_slug IS NULL AND p_product_id IS NULL AND v_sku IS NULL THEN
    RETURN jsonb_build_object(
      'merchantId', p_merchant_id::text,
      'generation', v_struct_gen,
      'availabilityGeneration', v_avail_gen,
      'product', NULL
    );
  END IF;

  SELECT p.id INTO v_target_id
  FROM public.products p
  WHERE p.merchant_id = p_merchant_id
    AND p.status = 'active'
    AND (p.is_parent IS TRUE OR p.parent_product_id IS NULL)
    AND (p_product_id IS NULL OR p.id = p_product_id)
    AND (
      v_slug IS NULL
      OR (NULLIF(pg_catalog.btrim(p.slug), '') IS NOT NULL AND pg_catalog.lower(pg_catalog.btrim(p.slug)) = v_slug)
      OR (NULLIF(pg_catalog.btrim(p.slug), '') IS NULL AND p.id::text = v_slug)
    )
    AND (
      v_sku IS NULL
      OR p.sku = v_sku
      OR EXISTS (
        SELECT 1 FROM public.get_storefront_product_variants(ARRAY[p.id]) gv
        WHERE gv.sku = v_sku
      )
    )
    AND (
      (v_cat_slug IS NULL AND p_category_id IS NULL)
      OR EXISTS (
        SELECT 1 FROM public.categories c
        WHERE c.merchant_id = p_merchant_id
          AND c.is_active IS TRUE
          AND (v_cat_slug IS NULL OR pg_catalog.lower(c.slug) = v_cat_slug)
          AND (p_category_id IS NULL OR c.id = p_category_id)
          AND (
            c.id = p.category_id
            OR EXISTS (
              SELECT 1 FROM public.product_categories pc
              WHERE pc.product_id = p.id AND pc.category_id = c.id
            )
          )
      )
    )
  ORDER BY p.created_at DESC, p.id ASC
  LIMIT 1;

  IF v_target_id IS NOT NULL THEN
    SELECT pr.projected INTO v_product
    FROM public.project_edge_storefront_products(p_merchant_id, ARRAY[v_target_id]) pr
    LIMIT 1;
  END IF;

  RETURN jsonb_build_object(
    'merchantId', p_merchant_id::text,
    'generation', v_struct_gen,
    'availabilityGeneration', v_avail_gen,
    'product', v_product
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_edge_storefront_product(uuid, text, uuid, text, text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_edge_storefront_product(uuid, text, uuid, text, text, uuid)
  TO anon, authenticated;
