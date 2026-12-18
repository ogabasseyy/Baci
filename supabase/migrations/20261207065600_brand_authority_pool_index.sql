-- disable-transaction
-- Append-only: brand-keyed partial index on public.products for bounded
-- brand authority pool reads.

DO $cleanup$
DECLARE
  v_invalid record;
BEGIN
  FOR v_invalid IN
    SELECT ns.nspname AS schema_name, cls.relname AS index_name
    FROM pg_catalog.pg_index idx
    JOIN pg_catalog.pg_class cls ON cls.oid = idx.indexrelid
    JOIN pg_catalog.pg_namespace ns ON ns.oid = cls.relnamespace
    WHERE ns.nspname = 'public'
      AND NOT idx.indisvalid
      AND cls.relname = 'idx_products_merchant_brand_norm_active_updated'
  LOOP
    EXECUTE pg_catalog.format(
      'DROP INDEX IF EXISTS %I.%I',
      v_invalid.schema_name,
      v_invalid.index_name
    );
  END LOOP;
END $cleanup$;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_products_merchant_brand_norm_active_updated
  ON public.products (
    merchant_id,
    pg_catalog.lower(pg_catalog.btrim(brand)),
    updated_at DESC,
    id ASC
  )
  WHERE status = 'active'
    AND (is_parent IS TRUE OR parent_product_id IS NULL);

COMMENT ON INDEX public.idx_products_merchant_brand_norm_active_updated IS
  'Supports bounded brand authority pool queries filtered by normalized brand and ordered by updated_at DESC, id ASC.';
