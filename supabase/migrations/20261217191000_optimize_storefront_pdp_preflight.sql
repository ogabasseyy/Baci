-- Optimize private.get_storefront_pdp_preflight and public.get_storefront_pdp_preflight:
-- 1. Split matched into UNION ALL of slug-index seek and UUID PK lookup.
-- 2. Derive membership from materialized matched and short-circuit catalog_nonempty.
-- 3. Guard outer LEFT JOIN LATERAL on product_categories with base.category_id IS NULL
--    AND base.product_id IS NOT NULL.
-- Preserves SECURITY DEFINER, SET search_path TO '', privileges, and return contract.

CREATE OR REPLACE FUNCTION private.get_storefront_pdp_preflight(
  p_identifier text,
  p_product_slug text
)
RETURNS TABLE (
  storefront_status text, catalog_nonempty boolean, present boolean, match_kind text,
  product_id uuid, product_name text, product_slug text, product_category text,
  category_id uuid, category_name text, category_slug text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  WITH normalized_input AS (
    SELECT
      pg_catalog.lower(pg_catalog.btrim(p_identifier)) AS identifier,
      pg_catalog.lower(pg_catalog.btrim(p_product_slug)) AS slug,
      CASE
        WHEN pg_catalog.lower(pg_catalog.btrim(p_product_slug)) ~
          '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN pg_catalog.lower(pg_catalog.btrim(p_product_slug))::uuid
        ELSE NULL::uuid
      END AS product_uuid
    WHERE p_identifier IS NOT NULL
      AND pg_catalog.octet_length(p_identifier) <= 254
      AND pg_catalog.btrim(p_identifier) <> ''
      AND p_product_slug IS NOT NULL
      AND pg_catalog.octet_length(p_product_slug) <= 512
      AND pg_catalog.btrim(p_product_slug) <> ''
  ),
  slug_match AS (
    SELECT m.id, COALESCE(m.is_published, false) AS is_published, 0 AS match_rank
    FROM public.merchants AS m
    CROSS JOIN normalized_input AS input
    WHERE m.slug = input.identifier
    LIMIT 1
  ),
  matched_domain_candidates AS (
    SELECT
      d.merchant_id, pg_catalog.count(*) OVER () AS match_count,
      COALESCE(d.is_primary, false) AS is_primary, d.updated_at, d.created_at, d.id
    FROM public.domains AS d
    CROSS JOIN normalized_input AS input
    WHERE pg_catalog.lower(d.domain) = input.identifier AND d.status = 'active'
  ),
  domain_match AS (
    SELECT m.id, COALESCE(m.is_published, false) AS is_published, 1 AS match_rank
    FROM (
      SELECT candidate.merchant_id
      FROM matched_domain_candidates AS candidate
      WHERE candidate.match_count = 1
      ORDER BY
        candidate.is_primary DESC, candidate.updated_at DESC NULLS LAST,
        candidate.created_at DESC NULLS LAST, candidate.id
      LIMIT 1
    ) AS md
    JOIN public.merchants AS m ON m.id = md.merchant_id
  ),
  resolved_merchant AS (
    SELECT candidate.id, candidate.is_published
    FROM (
      SELECT sm.id, sm.is_published, sm.match_rank FROM slug_match AS sm
      UNION ALL
      SELECT dm.id, dm.is_published, dm.match_rank FROM domain_match AS dm
    ) AS candidate
    ORDER BY candidate.match_rank, candidate.id
    LIMIT 1
  ),
  published_merchant AS (
    SELECT rm.id FROM resolved_merchant AS rm WHERE rm.is_published
  ),
  matched AS MATERIALIZED (
    SELECT candidate.id, candidate.status, candidate.parent_product_id, candidate.slug
    FROM (
      SELECT p.id, p.merchant_id, p.status, p.parent_product_id, p.slug
      FROM public.products AS p
      CROSS JOIN normalized_input AS input
      JOIN published_merchant AS pm ON p.merchant_id = pm.id
      WHERE p.status IN ('active', 'archived')
        AND pg_catalog.lower(p.slug) = input.slug

      UNION ALL

      SELECT p.id, p.merchant_id, p.status, p.parent_product_id, p.slug
      FROM public.products AS p
      CROSS JOIN normalized_input AS input
      JOIN published_merchant AS pm ON p.merchant_id = pm.id
      WHERE input.product_uuid IS NOT NULL
        AND p.id = input.product_uuid
        AND p.status IN ('active', 'archived')
    ) AS candidate
    WHERE candidate.status = 'active'
      OR (
        candidate.status = 'archived'
        AND (
          (
            candidate.parent_product_id IS NULL
            AND NULLIF(pg_catalog.btrim(candidate.slug), '') IS NOT NULL
            AND EXISTS (
              SELECT 1 FROM public.product_publication_history AS pub
              WHERE pub.product_id = candidate.id
                AND pub.merchant_id = candidate.merchant_id
            )
          )
          OR EXISTS (
            SELECT 1 FROM public.products AS parent
            WHERE parent.id = candidate.parent_product_id
              AND parent.merchant_id = candidate.merchant_id
              AND parent.status = 'active'
              AND NULLIF(pg_catalog.btrim(parent.slug), '') IS NOT NULL
          )
        )
      )
    ORDER BY
      CASE
        WHEN candidate.status = 'active' THEN 0
        WHEN candidate.parent_product_id IS NOT NULL THEN 1
        ELSE 2
      END,
      candidate.id
    LIMIT 1
  ),
  membership AS (
    SELECT EXISTS (SELECT 1 FROM matched) AS present
  ),
  catalog AS (
    SELECT
      CASE
        WHEN NOT EXISTS (SELECT 1 FROM published_merchant) THEN false
        WHEN EXISTS (
          SELECT 1 FROM matched AS m
          WHERE NULLIF(pg_catalog.btrim(m.slug), '') IS NOT NULL
        ) THEN true
        WHEN EXISTS (
          SELECT 1 FROM public.products AS p
          JOIN published_merchant AS pm ON p.merchant_id = pm.id
          WHERE p.status = 'active'
            AND p.slug IS NOT NULL
            AND NULLIF(pg_catalog.btrim(p.slug), '') IS NOT NULL
        ) THEN true
        ELSE EXISTS (
          SELECT 1 FROM public.products AS p
          JOIN published_merchant AS pm ON p.merchant_id = pm.id
          WHERE p.status = 'archived'
            AND p.slug IS NOT NULL
            AND NULLIF(pg_catalog.btrim(p.slug), '') IS NOT NULL
            AND (
              (
                p.parent_product_id IS NULL
                AND EXISTS (
                  SELECT 1 FROM public.product_publication_history AS pub
                  WHERE pub.product_id = p.id AND pub.merchant_id = p.merchant_id
                )
              )
              OR EXISTS (
                SELECT 1 FROM public.products AS parent
                WHERE parent.id = p.parent_product_id
                  AND parent.merchant_id = p.merchant_id
                  AND parent.status = 'active'
                  AND NULLIF(pg_catalog.btrim(parent.slug), '') IS NOT NULL
              )
            )
        )
      END AS nonempty
  ),
  target_product AS (
    SELECT
      prod.id, prod.name, prod.slug, prod.category, prod.category_id,
      CASE
        WHEN matched.status = 'active' OR matched.parent_product_id IS NULL THEN 'active'
        ELSE 'alias'
      END AS kind
    FROM matched
    JOIN public.products AS prod
      ON prod.id = CASE
        WHEN matched.status = 'active' OR matched.parent_product_id IS NULL THEN matched.id
        ELSE matched.parent_product_id
      END
    WHERE matched.status = 'active'
      OR (
        matched.status = 'archived'
        AND matched.parent_product_id IS NULL
        AND NULLIF(pg_catalog.btrim(prod.slug), '') IS NOT NULL
      )
      OR (
        prod.merchant_id = (SELECT pm.id FROM published_merchant AS pm)
        AND prod.status = 'active'
        AND NULLIF(pg_catalog.btrim(prod.slug), '') IS NOT NULL
      )
  ),
  target AS (
    SELECT
      tp.id, tp.name, tp.slug, tp.category, tp.kind,
      c.id AS cat_id, c.name AS cat_name, c.slug AS cat_slug
    FROM target_product AS tp
    LEFT JOIN public.categories AS c
      ON c.id = tp.category_id
      AND c.merchant_id = (SELECT pm.id FROM published_merchant AS pm)
      AND c.is_active IS TRUE
  )
  SELECT
    CASE
      WHEN NOT EXISTS (SELECT 1 FROM normalized_input) THEN 'unknown'
      WHEN NOT EXISTS (SELECT 1 FROM resolved_merchant) THEN 'unknown'
      WHEN NOT EXISTS (SELECT 1 FROM published_merchant) THEN 'unpublished'
      ELSE 'published'
    END AS storefront_status,
    COALESCE((SELECT c.nonempty FROM catalog AS c), false) AS catalog_nonempty,
    COALESCE((SELECT ms.present FROM membership AS ms), false) AS present,
    COALESCE((SELECT t.kind FROM target AS t), 'none') AS match_kind,
    (SELECT t.id FROM target AS t) AS product_id,
    (SELECT t.name FROM target AS t) AS product_name,
    (SELECT t.slug FROM target AS t) AS product_slug,
    (SELECT t.category FROM target AS t) AS product_category,
    (SELECT t.cat_id FROM target AS t) AS category_id,
    (SELECT t.cat_name FROM target AS t) AS category_name,
    (SELECT t.cat_slug FROM target AS t) AS category_slug;
$$;

REVOKE ALL ON FUNCTION private.get_storefront_pdp_preflight(text, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.get_storefront_pdp_preflight(text, text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.get_storefront_pdp_preflight(
  p_identifier text,
  p_product_slug text
)
RETURNS TABLE (
  storefront_status text, catalog_nonempty boolean, present boolean, match_kind text,
  product_id uuid, product_name text, product_slug text, product_category text,
  category_id uuid, category_name text, category_slug text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT
    base.storefront_status, base.catalog_nonempty, base.present, base.match_kind,
    base.product_id, base.product_name, base.product_slug, base.product_category,
    COALESCE(base.category_id, relation_category.id) AS category_id,
    COALESCE(base.category_name, relation_category.name) AS category_name,
    COALESCE(base.category_slug, relation_category.slug) AS category_slug
  FROM private.get_storefront_pdp_preflight(p_identifier, p_product_slug) AS base
  LEFT JOIN LATERAL (
    SELECT joined_category.id, joined_category.name, joined_category.slug
    FROM public.product_categories AS membership
    JOIN public.products AS relation_product
      ON relation_product.id = membership.product_id
      AND relation_product.id = base.product_id
    JOIN public.categories AS joined_category
      ON joined_category.id = membership.category_id
      AND joined_category.is_active IS TRUE
      AND joined_category.merchant_id = relation_product.merchant_id
    WHERE base.category_id IS NULL
      AND base.product_id IS NOT NULL
      AND relation_product.id = base.product_id
    ORDER BY membership.category_id
    LIMIT 1
  ) AS relation_category ON true;
$$;

COMMENT ON FUNCTION public.get_storefront_pdp_preflight(text, text) IS
  'Single-round-trip PDP preflight verdict with active relation-category fallback for proxy canonical parity.';

REVOKE ALL ON FUNCTION public.get_storefront_pdp_preflight(text, text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_storefront_pdp_preflight(text, text)
  TO anon, authenticated, service_role;
