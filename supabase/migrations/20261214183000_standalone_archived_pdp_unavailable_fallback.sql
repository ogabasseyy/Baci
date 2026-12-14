-- Serve previously published standalone archived PDPs
-- (`status = 'archived' AND parent_product_id IS NULL` with a recorded
-- `public.product_publication_history` entry and a non-blank slug on a published
-- storefront) as indexable 200 OK OutOfStock ("Currently Unavailable") product
-- pages with live alternatives instead of hard-404ing discontinued product URLs.
--
-- Scope rationale (ever-published guard for standalone `archived` SKUs):
--   External backlinks, customer bookmarks, and Google Search Console ranking signals
--   live outside PostgreSQL, so any previously active standalone SKU that transitions
--   to `status = 'archived'` is preserved as a non-purchasable 200 OK `OutOfStock` PDP
--   (while remaining excluded from product feeds, category grids, storefront search,
--   and cart/checkout). At migration time, `private.backfill_product_publication_history()`
--   records strictly pre-existing `active` catalog rows on currently published
--   storefronts (`merchants.is_published = true`), gating out pre-migration `archived`
--   rows and unpublished storefronts so never-public imports, feed-prep artifacts, or
--   `draft -> archived` rows can never be resurrected. Triggers on both
--   `public.products` (`AFTER INSERT OR UPDATE OF status, merchant_id`) and
--   `public.merchants` (`AFTER INSERT OR UPDATE OF is_published`) record SKUs only
--   while both `products.status = 'active'` and `merchants.is_published = true`, and
--   transitioning any SKU to `status = 'draft'` deletes its publication-history row so
--   `status = 'draft'` (including `active -> draft -> archived`) serves as an explicit
--   merchant opt-out.
--
-- Precedence (strictly preserved across preflight, slug-set, slug-resolution, and PDP core):
--   1. `status = 'active'` always wins and renders an active purchasable/managed PDP.
--   2. `status = 'archived' AND parent_product_id IS NOT NULL` continues to 308-redirect
--      to its active non-blank-slug parent (`legacy_redirect_target` / `alias`), and
--      continues to return `not_found` (`present = false`) when the parent is inactive
--      or has a blank slug.
--   3. `status = 'archived' AND parent_product_id IS NULL` with recorded publication
--      history (`public.product_publication_history`) resolves as a non-purchasable
--      unavailable PDP snapshot (`status = 'archived'`, `manage_stock = true`,
--      `stock = 0`, `stock_quantity = 0`, `effective_policy = 'off'`, variant/offer
--      `stock_quantity = 0`).
--   4. Never-published `archived` rows, `status = 'draft'`, and unpublished storefronts
--      remain excluded everywhere.

-- ---------------------------------------------------------------------------
-- 0. Ever-published provenance ledger (`public.product_publication_history`)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.product_publication_history (
  product_id uuid PRIMARY KEY REFERENCES public.products(id) ON DELETE CASCADE,
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  first_published_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_product_publication_history_merchant_product
  ON public.product_publication_history (merchant_id, product_id);

ALTER TABLE public.product_publication_history ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.product_publication_history
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.product_publication_history
  TO service_role;

DROP POLICY IF EXISTS service_role_product_publication_history
  ON public.product_publication_history;
CREATE POLICY service_role_product_publication_history
  ON public.product_publication_history
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

CREATE OR REPLACE FUNCTION private.backfill_product_publication_history()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.product_publication_history (product_id, merchant_id)
  SELECT p.id, p.merchant_id
  FROM public.products AS p
  JOIN public.merchants AS m
    ON m.id = p.merchant_id
   AND COALESCE(m.is_published, false) = true
  WHERE p.status = 'active'
  ON CONFLICT (product_id) DO NOTHING;
$$;

REVOKE ALL ON FUNCTION private.backfill_product_publication_history()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.backfill_product_publication_history()
  TO service_role;

SELECT private.backfill_product_publication_history();

CREATE OR REPLACE FUNCTION private.record_product_publication_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_merchant_is_published boolean := false;
BEGIN
  SELECT COALESCE(m.is_published, false)
  INTO v_merchant_is_published
  FROM public.merchants AS m
  WHERE m.id = NEW.merchant_id;

  IF NEW.status = 'active' THEN
    IF COALESCE(v_merchant_is_published, false) = true THEN
      INSERT INTO public.product_publication_history (product_id, merchant_id)
      VALUES (NEW.id, NEW.merchant_id)
      ON CONFLICT (product_id) DO UPDATE
        SET merchant_id = EXCLUDED.merchant_id,
            first_published_at = CASE
              WHEN public.product_publication_history.merchant_id IS DISTINCT FROM EXCLUDED.merchant_id
                THEN pg_catalog.now()
              ELSE public.product_publication_history.first_published_at
            END;
      RETURN NEW;
    END IF;
  END IF;

  IF NEW.status = 'draft'
    OR (
      TG_OP = 'UPDATE'
      AND OLD.merchant_id IS DISTINCT FROM NEW.merchant_id
    )
    OR (
      NEW.status = 'archived'
      AND COALESCE(v_merchant_is_published, false) = false
    )
  THEN
    DELETE FROM public.product_publication_history
    WHERE product_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.record_product_publication_history()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_products_record_publication_history ON public.products;
CREATE TRIGGER trg_products_record_publication_history
  AFTER INSERT OR UPDATE OF status, merchant_id ON public.products
  FOR EACH ROW
  EXECUTE FUNCTION private.record_product_publication_history();

CREATE OR REPLACE FUNCTION private.record_merchant_publication_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Intentional lifecycle: flipping `is_published` from `true -> false` does NOT
  -- delete existing `product_publication_history` rows (PDP/sitemap reads already
  -- gate on live `m.is_published = true`), so SKUs published and archived *before*
  -- a temporary storefront unpublish retain their ever-published recovery when
  -- the store republishes, whereas SKUs archived *while* `is_published = false`
  -- have their history cleared by `private.record_product_publication_history()`.
  IF COALESCE(NEW.is_published, false) = true THEN
    INSERT INTO public.product_publication_history (product_id, merchant_id)
    SELECT p.id, p.merchant_id
    FROM public.products AS p
    WHERE p.merchant_id = NEW.id
      AND p.status = 'active'
    ON CONFLICT (product_id) DO UPDATE
      SET merchant_id = EXCLUDED.merchant_id,
          first_published_at = CASE
            WHEN public.product_publication_history.merchant_id IS DISTINCT FROM EXCLUDED.merchant_id
              THEN pg_catalog.now()
            ELSE public.product_publication_history.first_published_at
          END;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.record_merchant_publication_history()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_merchants_record_publication_history ON public.merchants;
CREATE TRIGGER trg_merchants_record_publication_history
  AFTER INSERT OR UPDATE OF is_published ON public.merchants
  FOR EACH ROW
  EXECUTE FUNCTION private.record_merchant_publication_history();

-- ---------------------------------------------------------------------------
-- 1. public.get_merchant_product_slug_set(uuid)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_merchant_product_slug_set(
  p_merchant_id uuid
)
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(pg_catalog.array_agg(p.slug ORDER BY p.id), ARRAY[]::text[])
  FROM public.products AS p
  WHERE p.merchant_id = p_merchant_id
    AND NULLIF(pg_catalog.btrim(p.slug), '') IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.merchants AS m
      WHERE m.id = p_merchant_id
        AND COALESCE(m.is_published, FALSE) = TRUE
    )
    AND (
      p.status = 'active'
      OR (
        p.status = 'archived'
        AND (
          (
            p.parent_product_id IS NULL
            AND EXISTS (
              SELECT 1
              FROM public.product_publication_history AS pub
              WHERE pub.product_id = p.id
                AND pub.merchant_id = p_merchant_id
            )
          )
          OR EXISTS (
            SELECT 1
            FROM public.products AS parent
            WHERE parent.id = p.parent_product_id
              AND parent.merchant_id = p_merchant_id
              AND parent.status = 'active'
              AND NULLIF(pg_catalog.btrim(parent.slug), '') IS NOT NULL
          )
        )
      )
    );
$$;

REVOKE ALL ON FUNCTION public.get_merchant_product_slug_set(uuid)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_merchant_product_slug_set(uuid)
  TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. public.get_merchant_product_slug_resolution(uuid, text)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_merchant_product_slug_resolution(
  p_merchant_id uuid,
  p_product_slug text
)
RETURNS TABLE(
  present boolean,
  redirect_product_id uuid,
  redirect_product_name text,
  redirect_product_slug text,
  redirect_category text,
  redirect_category_id uuid,
  redirect_category_name text,
  redirect_category_slug text,
  redirect_category_parent_id uuid
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH normalized_input AS (
    SELECT
      pg_catalog.lower(pg_catalog.btrim(COALESCE(p_product_slug, ''))) AS slug,
      CASE
        WHEN pg_catalog.lower(pg_catalog.btrim(COALESCE(p_product_slug, ''))) ~
          '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN pg_catalog.lower(pg_catalog.btrim(COALESCE(p_product_slug, '')))::uuid
        ELSE NULL::uuid
      END AS product_id
  ),
  merchant_ok AS (
    SELECT 1
    FROM public.merchants AS m
    WHERE m.id = p_merchant_id
      AND COALESCE(m.is_published, FALSE) = TRUE
  ),
  matched AS (
    SELECT
      p.id,
      p.slug,
      p.status,
      p.parent_product_id
    FROM public.products AS p
    CROSS JOIN normalized_input AS input
    WHERE p.merchant_id = p_merchant_id
      AND input.slug <> ''
      AND (
        pg_catalog.lower(p.slug) = input.slug
        OR (input.product_id IS NOT NULL AND p.id = input.product_id)
      )
      AND EXISTS (SELECT 1 FROM merchant_ok)
      AND (
        p.status = 'active'
        OR (
          p.status = 'archived'
          AND (
            (
              p.parent_product_id IS NULL
              AND NULLIF(pg_catalog.btrim(p.slug), '') IS NOT NULL
              AND EXISTS (
                SELECT 1
                FROM public.product_publication_history AS pub
                WHERE pub.product_id = p.id
                  AND pub.merchant_id = p_merchant_id
              )
            )
            OR EXISTS (
              SELECT 1
              FROM public.products AS parent
              WHERE parent.id = p.parent_product_id
                AND parent.merchant_id = p_merchant_id
                AND parent.status = 'active'
                AND NULLIF(pg_catalog.btrim(parent.slug), '') IS NOT NULL
            )
          )
        )
      )
    ORDER BY
      CASE
        WHEN p.status = 'active' THEN 0
        WHEN p.parent_product_id IS NOT NULL THEN 1
        ELSE 2
      END,
      p.id
    LIMIT 1
  ),
  legacy_target AS (
    SELECT
      parent.id,
      parent.name,
      parent.slug,
      parent.category,
      category.id AS category_id,
      category.name AS category_name,
      category.slug AS category_slug,
      category.parent_id AS category_parent_id
    FROM matched
    JOIN public.products AS parent
      ON parent.id = matched.parent_product_id
    LEFT JOIN public.categories AS category
      ON category.id = parent.category_id
      AND category.merchant_id = p_merchant_id
    WHERE matched.status = 'archived'
      AND parent.merchant_id = p_merchant_id
      AND parent.status = 'active'
      AND NULLIF(pg_catalog.btrim(parent.slug), '') IS NOT NULL
  ),
  direct_match AS (
    SELECT 1
    FROM matched
    WHERE matched.status = 'active'
      OR (
        matched.status = 'archived'
        AND matched.parent_product_id IS NULL
        AND NULLIF(pg_catalog.btrim(matched.slug), '') IS NOT NULL
      )
  )
  SELECT
    (EXISTS (SELECT 1 FROM direct_match) OR EXISTS (SELECT 1 FROM legacy_target)) AS present,
    legacy_target.id AS redirect_product_id,
    legacy_target.name AS redirect_product_name,
    legacy_target.slug AS redirect_product_slug,
    legacy_target.category AS redirect_category,
    legacy_target.category_id AS redirect_category_id,
    legacy_target.category_name AS redirect_category_name,
    legacy_target.category_slug AS redirect_category_slug,
    legacy_target.category_parent_id AS redirect_category_parent_id
  FROM (SELECT 1) AS singleton
  LEFT JOIN legacy_target ON TRUE;
$$;

REVOKE ALL ON FUNCTION public.get_merchant_product_slug_resolution(uuid, text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_merchant_product_slug_resolution(uuid, text)
  TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. private.get_storefront_pdp_preflight(text, text)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.get_storefront_pdp_preflight(
  p_identifier text,
  p_product_slug text
)
RETURNS TABLE (
  storefront_status text,
  catalog_nonempty boolean,
  present boolean,
  match_kind text,
  product_id uuid,
  product_name text,
  product_slug text,
  product_category text,
  category_id uuid,
  category_name text,
  category_slug text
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
    SELECT
      m.id,
      COALESCE(m.is_published, false) AS is_published,
      0 AS match_rank
    FROM public.merchants AS m
    CROSS JOIN normalized_input AS input
    WHERE m.slug = input.identifier
    LIMIT 1
  ),
  matched_domain_candidates AS (
    SELECT
      d.merchant_id,
      pg_catalog.count(*) OVER () AS match_count,
      COALESCE(d.is_primary, false) AS is_primary,
      d.updated_at,
      d.created_at,
      d.id
    FROM public.domains AS d
    CROSS JOIN normalized_input AS input
    WHERE pg_catalog.lower(d.domain) = input.identifier
      AND d.status = 'active'
  ),
  domain_match AS (
    SELECT
      m.id,
      COALESCE(m.is_published, false) AS is_published,
      1 AS match_rank
    FROM (
      SELECT candidate.merchant_id
      FROM matched_domain_candidates AS candidate
      WHERE candidate.match_count = 1
      ORDER BY
        candidate.is_primary DESC,
        candidate.updated_at DESC NULLS LAST,
        candidate.created_at DESC NULLS LAST,
        candidate.id
      LIMIT 1
    ) AS md
    JOIN public.merchants AS m ON m.id = md.merchant_id
  ),
  resolved_merchant AS (
    SELECT candidate.id, candidate.is_published
    FROM (
      SELECT * FROM slug_match
      UNION ALL
      SELECT * FROM domain_match
    ) AS candidate
    ORDER BY candidate.match_rank, candidate.id
    LIMIT 1
  ),
  published_merchant AS (
    SELECT rm.id FROM resolved_merchant AS rm WHERE rm.is_published
  ),
  catalog AS (
    SELECT EXISTS (
      SELECT 1
      FROM public.products AS p
      JOIN published_merchant AS pm ON p.merchant_id = pm.id
      WHERE NULLIF(pg_catalog.btrim(p.slug), '') IS NOT NULL
        AND (
          p.status = 'active'
          OR (
            p.status = 'archived'
            AND (
              (
                p.parent_product_id IS NULL
                AND EXISTS (
                  SELECT 1
                  FROM public.product_publication_history AS pub
                  WHERE pub.product_id = p.id
                    AND pub.merchant_id = p.merchant_id
                )
              )
              OR EXISTS (
                SELECT 1
                FROM public.products AS parent
                WHERE parent.id = p.parent_product_id
                  AND parent.merchant_id = p.merchant_id
                  AND parent.status = 'active'
                  AND NULLIF(pg_catalog.btrim(parent.slug), '') IS NOT NULL
              )
            )
          )
        )
    ) AS nonempty
  ),
  membership AS (
    SELECT EXISTS (
      SELECT 1
      FROM public.products AS p
      CROSS JOIN normalized_input AS input
      JOIN published_merchant AS pm ON p.merchant_id = pm.id
      WHERE (
          (
            NULLIF(pg_catalog.btrim(p.slug), '') IS NOT NULL
            AND pg_catalog.lower(p.slug) = input.slug
          )
          OR (input.product_uuid IS NOT NULL AND p.id = input.product_uuid)
        )
        AND (
          p.status = 'active'
          OR (
            p.status = 'archived'
            AND (
              (
                p.parent_product_id IS NULL
                AND NULLIF(pg_catalog.btrim(p.slug), '') IS NOT NULL
                AND EXISTS (
                  SELECT 1
                  FROM public.product_publication_history AS pub
                  WHERE pub.product_id = p.id
                    AND pub.merchant_id = p.merchant_id
                )
              )
              OR EXISTS (
                SELECT 1
                FROM public.products AS parent
                WHERE parent.id = p.parent_product_id
                  AND parent.merchant_id = p.merchant_id
                  AND parent.status = 'active'
                  AND NULLIF(pg_catalog.btrim(parent.slug), '') IS NOT NULL
              )
            )
          )
        )
    ) AS present
  ),
  matched AS (
    SELECT p.id, p.status, p.parent_product_id
    FROM public.products AS p
    CROSS JOIN normalized_input AS input
    JOIN published_merchant AS pm ON p.merchant_id = pm.id
    WHERE (
        pg_catalog.lower(p.slug) = input.slug
        OR (input.product_uuid IS NOT NULL AND p.id = input.product_uuid)
      )
      AND (
        p.status = 'active'
        OR (
          p.status = 'archived'
          AND (
            (
              p.parent_product_id IS NULL
              AND NULLIF(pg_catalog.btrim(p.slug), '') IS NOT NULL
              AND EXISTS (
                SELECT 1
                FROM public.product_publication_history AS pub
                WHERE pub.product_id = p.id
                  AND pub.merchant_id = p.merchant_id
              )
            )
            OR EXISTS (
              SELECT 1
              FROM public.products AS parent
              WHERE parent.id = p.parent_product_id
                AND parent.merchant_id = p.merchant_id
                AND parent.status = 'active'
                AND NULLIF(pg_catalog.btrim(parent.slug), '') IS NOT NULL
            )
          )
        )
      )
    ORDER BY
      CASE
        WHEN p.status = 'active' THEN 0
        WHEN p.parent_product_id IS NOT NULL THEN 1
        ELSE 2
      END,
      p.id
    LIMIT 1
  ),
  target_product AS (
    SELECT
      prod.id,
      prod.name,
      prod.slug,
      prod.category,
      prod.category_id,
      CASE
        WHEN matched.status = 'active' OR matched.parent_product_id IS NULL
          THEN 'active'
        ELSE 'alias'
      END AS kind
    FROM matched
    JOIN public.products AS prod
      ON prod.id = CASE
        WHEN matched.status = 'active' OR matched.parent_product_id IS NULL
          THEN matched.id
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
      tp.id,
      tp.name,
      tp.slug,
      tp.category,
      tp.kind,
      c.id AS cat_id,
      c.name AS cat_name,
      c.slug AS cat_slug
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

-- ---------------------------------------------------------------------------
-- 4. private.get_storefront_pdp_core_v2(uuid, text, uuid)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.get_storefront_pdp_core_v2(
  p_merchant_id uuid,
  p_product_slug text,
  p_branch_id uuid DEFAULT NULL
)
RETURNS TABLE (
  resolution_status text,
  product_data jsonb
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  WITH normalized_input AS (
    SELECT
      pg_catalog.lower(pg_catalog.btrim(p_product_slug)) AS product_identifier,
      CASE
        WHEN pg_catalog.lower(pg_catalog.btrim(p_product_slug)) ~
          '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN pg_catalog.lower(pg_catalog.btrim(p_product_slug))::uuid
        ELSE NULL::uuid
      END AS product_id
    WHERE p_merchant_id IS NOT NULL
      AND p_product_slug IS NOT NULL
      AND pg_catalog.octet_length(p_product_slug) <= 512
      AND pg_catalog.btrim(p_product_slug) <> ''
  ),
  active_product AS MATERIALIZED (
    SELECT
      product_row.id,
      product_row.merchant_id,
      product_row.category_id,
      product_row.parent_product_id,
      product_row.created_at,
      product_row.updated_at,
      product_row.name,
      product_row.description,
      product_row.status,
      product_row.price,
      product_row.compare_at_price,
      product_row.stock,
      product_row.stock_quantity,
      product_row.manage_stock,
      product_row.low_stock_threshold,
      product_row.sku,
      product_row.slug,
      product_row.condition,
      product_row.condition_detail,
      product_row.variant_model,
      product_row.default_variant_id,
      product_row.available_conditions,
      product_row.min_variant_price,
      product_row.max_variant_price,
      product_row.brand,
      product_row.category,
      product_row.color,
      product_row.has_variants,
      product_row.has_condition_offers,
      product_row.variant_attributes,
      product_row.images,
      product_row.image_hint,
      product_row.specifications,
      product_row.weight_value,
      product_row.weight_unit,
      product_row.dimensions,
      product_row.taxable,
      product_row.tax_code,
      product_row.meta_title,
      product_row.meta_description,
      product_row.keywords,
      product_row.canonical_url,
      product_row.schema_markup,
      product_row.gtin,
      product_row.mpn,
      product_row.google_product_category,
      product_row.fulfillment_fields,
      product_row.inventory_tracking_policy
    FROM normalized_input AS input
    JOIN public.products AS product_row
      ON product_row.merchant_id = p_merchant_id
      AND product_row.status = 'active'
      AND (
        pg_catalog.lower(product_row.slug) = input.product_identifier
        OR product_row.id = input.product_id
      )
    -- Intentional merchant-gate distinction: `active_product` and
    -- `legacy_redirect_target` preserve `is_published OR is_platform_admin`
    -- for active platform-admin preview parity, whereas
    -- `standalone_archived_product` below admits `is_published = true` only so
    -- public archived recovery matches `get_storefront_pdp_preflight` and
    -- `get_merchant_product_slug_resolution` 1:1.
    JOIN public.merchants AS merchant_row
      ON merchant_row.id = product_row.merchant_id
      AND (
        COALESCE(merchant_row.is_published, false) = true
        OR COALESCE(merchant_row.is_platform_admin, false) = true
      )
    ORDER BY
      CASE WHEN pg_catalog.lower(product_row.slug) = input.product_identifier THEN 0 ELSE 1 END,
      product_row.id
    LIMIT 1
  ),
  legacy_redirect_target AS MATERIALIZED (
    SELECT
      parent_product.id,
      parent_product.name,
      parent_product.slug,
      parent_product.status,
      parent_product.category,
      canonical_category.id AS category_id,
      canonical_category.name AS category_name,
      canonical_category.slug AS category_slug,
      canonical_category.parent_id AS category_parent_id
    FROM normalized_input AS input
    JOIN public.products AS legacy_product
      ON legacy_product.merchant_id = p_merchant_id
      AND legacy_product.status = 'archived'
      AND (
        pg_catalog.lower(legacy_product.slug) = input.product_identifier
        OR legacy_product.id = input.product_id
      )
    JOIN public.products AS parent_product
      ON parent_product.id = legacy_product.parent_product_id
      AND parent_product.merchant_id = legacy_product.merchant_id
      AND parent_product.status = 'active'
      AND NULLIF(
        pg_catalog.btrim(parent_product.slug),
        ''
      ) IS NOT NULL
    JOIN public.merchants AS merchant_row
      ON merchant_row.id = parent_product.merchant_id
      AND (
        COALESCE(merchant_row.is_published, false) = true
        OR COALESCE(merchant_row.is_platform_admin, false) = true
      )
    LEFT JOIN LATERAL (
      SELECT
        category_candidate.id,
        category_candidate.name,
        category_candidate.slug,
        category_candidate.parent_id
      FROM (
        SELECT
          direct_category.id,
          direct_category.name,
          direct_category.slug,
          direct_category.parent_id,
          0 AS category_rank
        FROM public.categories AS direct_category
        WHERE direct_category.id = parent_product.category_id
          AND direct_category.is_active IS TRUE

        UNION ALL

        SELECT
          joined_category.id,
          joined_category.name,
          joined_category.slug,
          joined_category.parent_id,
          1 AS category_rank
        FROM public.product_categories AS membership
        JOIN public.categories AS joined_category
          ON joined_category.id = membership.category_id
          AND joined_category.is_active IS TRUE
        WHERE membership.product_id = parent_product.id
      ) AS category_candidate
      ORDER BY category_candidate.category_rank, category_candidate.id
      LIMIT 1
    ) AS canonical_category ON true
    ORDER BY
      CASE WHEN pg_catalog.lower(legacy_product.slug) = input.product_identifier THEN 0 ELSE 1 END,
      legacy_product.id,
      parent_product.id
    LIMIT 1
  ),
  standalone_archived_product AS MATERIALIZED (
    SELECT
      product_row.id,
      product_row.merchant_id,
      product_row.category_id,
      product_row.parent_product_id,
      product_row.created_at,
      product_row.updated_at,
      product_row.name,
      product_row.description,
      product_row.status,
      product_row.price,
      product_row.compare_at_price,
      product_row.stock,
      product_row.stock_quantity,
      product_row.manage_stock,
      product_row.low_stock_threshold,
      product_row.sku,
      product_row.slug,
      product_row.condition,
      product_row.condition_detail,
      product_row.variant_model,
      product_row.default_variant_id,
      product_row.available_conditions,
      product_row.min_variant_price,
      product_row.max_variant_price,
      product_row.brand,
      product_row.category,
      product_row.color,
      product_row.has_variants,
      product_row.has_condition_offers,
      product_row.variant_attributes,
      product_row.images,
      product_row.image_hint,
      product_row.specifications,
      product_row.weight_value,
      product_row.weight_unit,
      product_row.dimensions,
      product_row.taxable,
      product_row.tax_code,
      product_row.meta_title,
      product_row.meta_description,
      product_row.keywords,
      product_row.canonical_url,
      product_row.schema_markup,
      product_row.gtin,
      product_row.mpn,
      product_row.google_product_category,
      product_row.fulfillment_fields,
      product_row.inventory_tracking_policy
    FROM normalized_input AS input
    JOIN public.products AS product_row
      ON product_row.merchant_id = p_merchant_id
      AND product_row.status = 'archived'
      AND product_row.parent_product_id IS NULL
      AND NULLIF(pg_catalog.btrim(product_row.slug), '') IS NOT NULL
      AND (
        pg_catalog.lower(product_row.slug) = input.product_identifier
        OR product_row.id = input.product_id
      )
    -- Published storefronts only (intentionally stricter than `active_product`
    -- above; aligns 1:1 with `get_storefront_pdp_preflight` and public slug
    -- resolution so unpublished storefronts never surface archived recovery).
    JOIN public.merchants AS merchant_row
      ON merchant_row.id = product_row.merchant_id
      AND COALESCE(merchant_row.is_published, false) = true
    JOIN public.product_publication_history AS pub_row
      ON pub_row.product_id = product_row.id
      AND pub_row.merchant_id = product_row.merchant_id
    WHERE NOT EXISTS (SELECT 1 FROM active_product)
      AND NOT EXISTS (SELECT 1 FROM legacy_redirect_target)
    ORDER BY
      CASE WHEN pg_catalog.lower(product_row.slug) = input.product_identifier THEN 0 ELSE 1 END,
      product_row.id
    LIMIT 1
  ),
  selected_product AS MATERIALIZED (
    SELECT * FROM active_product
    UNION ALL
    SELECT * FROM standalone_archived_product
  ),
  serialized_product_scope AS (
    SELECT product_row.id, product_row.merchant_id
    FROM selected_product AS product_row
    WHERE product_row.status = 'active'
      AND (
        product_row.inventory_tracking_policy IN (
          'serialized_strict',
          'serialized_then_unlimited'
        )
        OR EXISTS (
          SELECT 1
          FROM public.product_variants AS variant_row
          WHERE variant_row.product_id = product_row.id
            AND variant_row.merchant_id = product_row.merchant_id
            AND variant_row.inventory_tracking_policy IN (
              'serialized_strict',
              'serialized_then_unlimited'
            )
        )
      )
  ),
  availability_counts AS MATERIALIZED (
    SELECT
      availability.product_id,
      availability.variant_id,
      availability.public_available_units
    FROM serialized_product_scope AS product_row
    CROSS JOIN LATERAL private.get_public_serialized_variant_availability_counts(
      product_row.merchant_id,
      ARRAY[product_row.id]::uuid[],
      p_branch_id
    ) AS availability
  ),
  simple_inventory_state AS (
    SELECT
      product_row.id AS product_id,
      CASE
        WHEN product_row.status <> 'active' THEN 'off'::text
        WHEN product_row.has_variants IS TRUE THEN 'off'::text
        WHEN anchor_variant.inventory_tracking_policy IN (
          'off',
          'serialized_strict',
          'serialized_then_unlimited'
        ) THEN anchor_variant.inventory_tracking_policy
        WHEN product_row.inventory_tracking_policy IN (
          'serialized_strict',
          'serialized_then_unlimited'
        ) THEN product_row.inventory_tracking_policy
        ELSE 'off'::text
      END AS effective_policy,
      CASE
        WHEN product_row.status <> 'active' THEN 0
        ELSE COALESCE(availability.public_available_units, 0)
      END AS available_units
    FROM selected_product AS product_row
    LEFT JOIN LATERAL (
      SELECT variant_row.inventory_tracking_policy
      FROM public.product_variants AS variant_row
      WHERE variant_row.product_id = product_row.id
        AND variant_row.merchant_id = product_row.merchant_id
        AND variant_row.is_inventory_anchor IS TRUE
      ORDER BY variant_row.id
      LIMIT 1
    ) AS anchor_variant ON true
    LEFT JOIN availability_counts AS availability
      ON availability.product_id = product_row.id
      AND availability.variant_id IS NULL
  ),
  variant_population AS MATERIALIZED (
    SELECT pg_catalog.count(variant_row.id)::integer AS total_count
    FROM selected_product AS product_row
    JOIN public.product_variants AS variant_row
      ON variant_row.product_id = product_row.id
      AND variant_row.merchant_id = product_row.merchant_id
      AND variant_row.is_inventory_anchor IS NOT TRUE
  ),
  variant_source AS MATERIALIZED (
    SELECT
      variant_row.id,
      variant_row.product_id,
      product_row.status AS product_status,
      variant_row.sku,
      variant_row.attributes,
      variant_row.condition,
      variant_row.price_override,
      variant_row.images,
      variant_row.primary_image,
      variant_row.created_at,
      variant_row.updated_at,
      CASE
        WHEN product_row.status <> 'active' THEN 'off'::text
        WHEN variant_row.inventory_tracking_policy IN (
          'off',
          'serialized_strict',
          'serialized_then_unlimited'
        ) THEN variant_row.inventory_tracking_policy
        WHEN product_row.inventory_tracking_policy IN (
          'serialized_strict',
          'serialized_then_unlimited'
        ) THEN product_row.inventory_tracking_policy
        ELSE 'off'::text
      END AS effective_policy,
      variant_row.stock_quantity AS stored_stock_quantity,
      COALESCE(availability.public_available_units, 0) AS available_units
    FROM selected_product AS product_row
    JOIN public.product_variants AS variant_row
      ON variant_row.product_id = product_row.id
      AND variant_row.merchant_id = product_row.merchant_id
      AND variant_row.is_inventory_anchor IS NOT TRUE
    LEFT JOIN availability_counts AS availability
      ON availability.product_id = variant_row.product_id
      AND availability.variant_id = variant_row.id
    ORDER BY
      (variant_row.id = product_row.default_variant_id) DESC,
      COALESCE(variant_row.price_override, product_row.price),
      variant_row.created_at,
      variant_row.id
    LIMIT 128
  ),
  variant_json AS (
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', variant.id,
          'product_id', variant.product_id,
          'sku', variant.sku,
          'attributes', variant.attributes,
          'condition', variant.condition,
          'price_override', variant.price_override,
          'stock_quantity',
            CASE
              WHEN variant.product_status <> 'active' THEN 0
              WHEN variant.effective_policy = 'serialized_strict' THEN variant.available_units
              WHEN variant.effective_policy = 'serialized_then_unlimited' THEN
                CASE
                  WHEN variant.available_units > 0 THEN variant.available_units
                  ELSE 9999
                END
              ELSE variant.stored_stock_quantity
            END,
          'images', variant.images,
          'primary_image', variant.primary_image,
          'created_at', variant.created_at,
          'updated_at', variant.updated_at,
          'inventory_tracking_policy', variant.effective_policy
        )
        ORDER BY variant.created_at, variant.id
      ),
      '[]'::jsonb
    ) AS data
    FROM variant_source AS variant
  ),
  offer_source AS MATERIALIZED (
    SELECT
      offer_row.id,
      product_row.status AS product_status,
      offer_row.condition,
      offer_row.price,
      offer_row.compare_at_price,
      offer_row.stock_quantity,
      offer_row.images,
      offer_row.condition_notes,
      offer_row.grade,
      offer_row.status
    FROM selected_product AS product_row
    JOIN public.product_offers AS offer_row
      ON offer_row.product_id = product_row.id
      AND offer_row.merchant_id = product_row.merchant_id
      AND offer_row.status = 'active'
    ORDER BY offer_row.condition, offer_row.id
    LIMIT 16
  ),
  offer_json AS (
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', offer.id,
          'condition', offer.condition,
          'price', offer.price,
          'compare_at_price', offer.compare_at_price,
          'stock_quantity',
            CASE
              WHEN offer.product_status <> 'active' THEN 0
              ELSE offer.stock_quantity
            END,
          'images', offer.images,
          'condition_notes', offer.condition_notes,
          'grade', offer.grade,
          'status', offer.status
        )
        ORDER BY offer.condition, offer.id
      ),
      '[]'::jsonb
    ) AS data
    FROM offer_source AS offer
  ),
  key_spec_json AS (
    SELECT
      product_row.id AS product_id,
      CASE
        WHEN key_spec.product_id IS NULL THEN NULL::jsonb
        ELSE
          jsonb_build_object(
            'created_at', key_spec.created_at,
            'screen_size_inches', key_spec.screen_size_inches,
            'refresh_rate_hz', key_spec.refresh_rate_hz,
            'chipset', key_spec.chipset,
            'ram_gb', key_spec.ram_gb,
            'storage_gb', key_spec.storage_gb,
            'main_camera_mp', key_spec.main_camera_mp,
            'battery_mah', key_spec.battery_mah,
            'charging_watt', key_spec.charging_watt,
            'has_5g', key_spec.has_5g,
            'android_version', key_spec.android_version,
            'network_technology', key_spec.network_technology,
            'sim_type', key_spec.sim_type,
            'has_nfc', key_spec.has_nfc,
            'wifi_bands', key_spec.wifi_bands,
            'bluetooth_version', key_spec.bluetooth_version,
            'usb_type', key_spec.usb_type,
            'has_usb_otg', key_spec.has_usb_otg,
            'positioning', key_spec.positioning,
            'has_fm_radio', key_spec.has_fm_radio,
            'dimensions_mm', key_spec.dimensions_mm,
            'weight_g', key_spec.weight_g,
            'build_materials', key_spec.build_materials,
            'ip_rating', key_spec.ip_rating,
            'display_type', key_spec.display_type,
            'display_resolution', key_spec.display_resolution,
            'display_ppi', key_spec.display_ppi,
            'display_protection', key_spec.display_protection,
            'display_peak_brightness', key_spec.display_peak_brightness
          )
          ||
          jsonb_build_object(
            'front_camera_mp', key_spec.front_camera_mp,
            'front_camera_features', key_spec.front_camera_features,
            'front_camera_video', key_spec.front_camera_video,
            'rear_camera_features', key_spec.rear_camera_features,
            'rear_camera_video', key_spec.rear_camera_video,
            'has_dual_camera', key_spec.has_dual_camera,
            'has_triple_camera', key_spec.has_triple_camera,
            'has_quad_camera', key_spec.has_quad_camera,
            'has_stereo_speakers', key_spec.has_stereo_speakers,
            'has_headphone_jack', key_spec.has_headphone_jack,
            'fingerprint_type', key_spec.fingerprint_type,
            'sensors', key_spec.sensors,
            'battery_removable', key_spec.battery_removable,
            'has_wireless_charging', key_spec.has_wireless_charging,
            'wireless_charging_watt', key_spec.wireless_charging_watt,
            'has_reverse_charging', key_spec.has_reverse_charging,
            'cpu_cores', key_spec.cpu_cores,
            'gpu', key_spec.gpu,
            'has_card_slot', key_spec.has_card_slot,
            'card_slot_type', key_spec.card_slot_type,
            'available_colors', key_spec.available_colors,
            'model_numbers', key_spec.model_numbers,
            'announced_date', key_spec.announced_date,
            'release_date', key_spec.release_date,
            'camera_score', key_spec.camera_score,
            'battery_score', key_spec.battery_score,
            'gaming_score', key_spec.gaming_score,
            'recommended_for', key_spec.recommended_for,
            'has_ois', key_spec.has_ois
          )
      END AS data
    FROM selected_product AS product_row
    LEFT JOIN public.product_key_specs AS key_spec
      ON key_spec.product_id = product_row.id
  )
  SELECT
    'found'::text AS resolution_status,
    (
      jsonb_build_object(
        'id', product_row.id,
        'merchant_id', product_row.merchant_id,
        'category_id', product_row.category_id,
        'created_at', product_row.created_at,
        'updated_at', product_row.updated_at,
        'name', product_row.name,
        'description', product_row.description,
        'status', product_row.status,
        'price', product_row.price,
        'compare_at_price', product_row.compare_at_price,
        'stock',
          CASE
            WHEN product_row.status <> 'active' THEN 0
            WHEN inventory.effective_policy = 'serialized_strict' THEN inventory.available_units
            WHEN inventory.effective_policy = 'serialized_then_unlimited' THEN
              CASE
                WHEN inventory.available_units > 0 THEN inventory.available_units
                ELSE 9999
              END
            ELSE product_row.stock
          END,
        'stock_quantity',
          CASE
            WHEN product_row.status <> 'active' THEN 0
            WHEN inventory.effective_policy = 'serialized_strict' THEN inventory.available_units
            WHEN inventory.effective_policy = 'serialized_then_unlimited' THEN
              CASE
                WHEN inventory.available_units > 0 THEN inventory.available_units
                ELSE 9999
              END
            ELSE product_row.stock_quantity
          END,
        'manage_stock',
          CASE
            WHEN product_row.status <> 'active' THEN true
            WHEN inventory.effective_policy = 'serialized_strict' THEN true
            WHEN inventory.effective_policy = 'serialized_then_unlimited' THEN false
            ELSE product_row.manage_stock
          END,
        'low_stock_threshold', product_row.low_stock_threshold,
        'sku', product_row.sku,
        'slug', product_row.slug,
        'condition', product_row.condition,
        'condition_detail', product_row.condition_detail,
        'variant_model', product_row.variant_model,
        'default_variant_id', product_row.default_variant_id,
        'available_conditions', product_row.available_conditions,
        'min_variant_price', product_row.min_variant_price,
        'max_variant_price', product_row.max_variant_price,
        'brand', product_row.brand,
        'category', product_row.category
      )
      ||
      jsonb_build_object(
        'color', product_row.color,
        'has_variants', product_row.has_variants,
        'has_condition_offers', product_row.has_condition_offers,
        'variant_attributes', product_row.variant_attributes,
        'images', product_row.images,
        'imageHint', product_row.image_hint,
        'specifications', product_row.specifications,
        'weight_value', product_row.weight_value,
        'weight_unit', product_row.weight_unit,
        'dimensions', product_row.dimensions,
        'taxable', product_row.taxable,
        'tax_code', product_row.tax_code,
        'meta_title', product_row.meta_title,
        'meta_description', product_row.meta_description,
        'keywords', product_row.keywords,
        'canonical_url', product_row.canonical_url,
        'schema_markup',
          CASE
            WHEN product_row.status <> 'active'
              AND pg_catalog.jsonb_typeof(product_row.schema_markup) = 'object'
              THEN product_row.schema_markup - 'offers'
            ELSE product_row.schema_markup
          END,
        'gtin', product_row.gtin,
        'mpn', product_row.mpn,
        'google_product_category', product_row.google_product_category,
        'fulfillmentFields', product_row.fulfillment_fields,
        'inventory_tracking_policy',
          CASE
            WHEN product_row.status <> 'active' THEN 'off'::text
            ELSE product_row.inventory_tracking_policy
          END,
        'effective_policy', inventory.effective_policy
      )
      ||
      jsonb_build_object(
        'parent_product_id', product_row.parent_product_id,
        'has_publication_history',
          EXISTS (
            SELECT 1
            FROM public.product_publication_history AS pub
            WHERE pub.product_id = product_row.id
              AND pub.merchant_id = product_row.merchant_id
          ),
        'categories',
          CASE
            WHEN canonical_category.id IS NULL THEN NULL::jsonb
            ELSE jsonb_build_object(
              'id', canonical_category.id,
              'name', canonical_category.name,
              'slug', canonical_category.slug,
              'parent_id', canonical_category.parent_id
            )
          END,
        'product_key_specs', key_specs.data,
        'product_offers', offers.data,
        'product_variants', variants.data,
        'variant_count', variant_population.total_count,
        'variants_truncated',
          variant_population.total_count >
            pg_catalog.jsonb_array_length(variants.data)
      )
    ) AS product_data
  FROM selected_product AS product_row
  LEFT JOIN simple_inventory_state AS inventory
    ON inventory.product_id = product_row.id
  LEFT JOIN LATERAL (
    SELECT
      category_candidate.id,
      category_candidate.name,
      category_candidate.slug,
      category_candidate.parent_id
    FROM (
      SELECT
        direct_category.id,
        direct_category.name,
        direct_category.slug,
        direct_category.parent_id,
        0 AS category_rank
      FROM public.categories AS direct_category
      WHERE direct_category.id = product_row.category_id
        AND direct_category.is_active IS TRUE

      UNION ALL

      SELECT
        joined_category.id,
        joined_category.name,
        joined_category.slug,
        joined_category.parent_id,
        1 AS category_rank
      FROM public.product_categories AS membership
      JOIN public.categories AS joined_category
        ON joined_category.id = membership.category_id
        AND joined_category.is_active IS TRUE
      WHERE membership.product_id = product_row.id
    ) AS category_candidate
    ORDER BY category_candidate.category_rank, category_candidate.id
    LIMIT 1
  ) AS canonical_category ON true
  LEFT JOIN key_spec_json AS key_specs
    ON key_specs.product_id = product_row.id
  CROSS JOIN offer_json AS offers
  CROSS JOIN variant_json AS variants
  CROSS JOIN variant_population

  UNION ALL

  SELECT
    'redirect'::text,
    jsonb_build_object(
      'id', redirect_target.id,
      'name', redirect_target.name,
      'slug', redirect_target.slug,
      'status', redirect_target.status,
      'category', redirect_target.category,
      'categories',
        CASE
          WHEN redirect_target.category_id IS NULL THEN NULL::jsonb
          ELSE jsonb_build_object(
            'id', redirect_target.category_id,
            'name', redirect_target.category_name,
            'slug', redirect_target.category_slug,
            'parent_id', redirect_target.category_parent_id
          )
        END
    )
  FROM legacy_redirect_target AS redirect_target
  WHERE NOT EXISTS (SELECT 1 FROM selected_product)

  UNION ALL

  SELECT
    'not_found'::text,
    NULL::jsonb
  WHERE NOT EXISTS (SELECT 1 FROM selected_product)
    AND NOT EXISTS (SELECT 1 FROM legacy_redirect_target);
$$;

REVOKE ALL ON FUNCTION private.get_storefront_pdp_core_v2(uuid, text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.get_storefront_pdp_core_v2(uuid, text, uuid)
  TO service_role;

-- ---------------------------------------------------------------------------
-- 4. public.get_storefront_ever_published_archived_sitemap_products(uuid, int, int)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_storefront_ever_published_archived_sitemap_products(
  p_merchant_id uuid,
  p_limit integer DEFAULT 1000,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
  id uuid,
  name text,
  slug text,
  category text,
  canonical_url text,
  images jsonb,
  updated_at timestamptz,
  category_slug text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    p.id,
    p.name,
    p.slug,
    p.category,
    p.canonical_url,
    p.images,
    p.updated_at,
    canonical_category.slug AS category_slug
  FROM public.products AS p
  JOIN public.merchants AS m
    ON m.id = p.merchant_id
   AND COALESCE(m.is_published, false) = true
  JOIN public.product_publication_history AS pub
    ON pub.product_id = p.id
   AND pub.merchant_id = p_merchant_id
  LEFT JOIN LATERAL (
    SELECT category_candidate.slug
    FROM (
      SELECT
        direct_category.id,
        direct_category.slug,
        0 AS category_rank
      FROM public.categories AS direct_category
      WHERE direct_category.id = p.category_id
        AND direct_category.is_active IS TRUE
      UNION ALL
      SELECT
        joined_category.id,
        joined_category.slug,
        1 AS category_rank
      FROM public.product_categories AS membership
      JOIN public.categories AS joined_category
        ON joined_category.id = membership.category_id
       AND joined_category.is_active IS TRUE
      WHERE membership.product_id = p.id
    ) AS category_candidate
    ORDER BY category_candidate.category_rank, category_candidate.id
    LIMIT 1
  ) AS canonical_category ON true
  WHERE p.merchant_id = p_merchant_id
    AND p.status = 'archived'
    AND p.parent_product_id IS NULL
    AND NULLIF(pg_catalog.btrim(p.slug), '') IS NOT NULL
    AND NULLIF(pg_catalog.btrim(p.name), '') IS NOT NULL
  ORDER BY p.id ASC
  LIMIT GREATEST(0, LEAST(COALESCE(p_limit, 1000), 1000))
  OFFSET GREATEST(0, COALESCE(p_offset, 0));
$$;

REVOKE ALL ON FUNCTION public.get_storefront_ever_published_archived_sitemap_products(uuid, integer, integer)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_storefront_ever_published_archived_sitemap_products(uuid, integer, integer)
  TO anon, authenticated, service_role;
