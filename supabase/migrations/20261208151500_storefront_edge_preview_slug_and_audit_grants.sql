-- Hardens append-only audit_logs privileges for the authenticated role and exposes
-- merchant_slug from public.resolve_storefront_preview_routing for dispatch-side
-- preview slug-binding verification.

REVOKE UPDATE, DELETE ON TABLE public.audit_logs FROM authenticated;

DROP FUNCTION IF EXISTS public.resolve_storefront_preview_routing(uuid, text, text);

CREATE OR REPLACE FUNCTION public.resolve_storefront_preview_routing(
  p_merchant_id uuid,
  p_slug text,
  p_build_digest text
)
RETURNS TABLE(
  is_published boolean,
  merchant_slug text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT
    COALESCE(m.is_published, false) AS is_published,
    m.slug AS merchant_slug
  FROM public.merchants AS m
  WHERE p_merchant_id IS NOT NULL
    AND p_slug IS NOT NULL
    AND p_build_digest IS NOT NULL
    AND pg_catalog.octet_length(p_slug) <= 254
    AND pg_catalog.char_length(pg_catalog.btrim(p_build_digest)) = 64
    AND m.id = p_merchant_id
    AND pg_catalog.lower(pg_catalog.btrim(m.slug)) = pg_catalog.lower(pg_catalog.btrim(p_slug))
    AND EXISTS (
      SELECT 1
      FROM public.audit_logs AS a
      WHERE a.merchant_id = m.id
        AND a.resource_type = 'storefront_worker'
        AND a.action = 'storefront_worker_preview_deploy'
        AND a.status = 'success'
        AND pg_catalog.lower(COALESCE(a.changes->>'buildDigest', '')) =
          pg_catalog.lower(pg_catalog.btrim(p_build_digest))
        AND NOT EXISTS (
          SELECT 1
          FROM public.audit_logs AS u
          WHERE u.merchant_id = m.id
            AND u.resource_type = 'storefront_worker'
            AND u.action = 'storefront_worker_unpublish'
            AND u.status = 'success'
            AND u."timestamp" >= a."timestamp"
        )
    )
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.resolve_storefront_preview_routing(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_storefront_preview_routing(uuid, text, text)
  TO anon, authenticated;
