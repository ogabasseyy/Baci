-- disable-transaction
-- PR 3 (2/5): Non-blocking CONCURRENTLY partial indexes for edge storefront catalog reads.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_products_edge_merchant_active_created
  ON public.products (merchant_id, created_at DESC, id)
  WHERE status = 'active' AND (is_parent IS TRUE OR parent_product_id IS NULL);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_products_edge_merchant_active_brand_cond
  ON public.products (
    merchant_id,
    lower(btrim(brand)),
    lower(btrim(condition)),
    created_at DESC,
    id
  )
  WHERE status = 'active' AND (is_parent IS TRUE OR parent_product_id IS NULL);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_products_edge_merchant_active_slug
  ON public.products (merchant_id, lower(slug))
  WHERE status = 'active' AND slug IS NOT NULL;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_categories_edge_merchant_active_slug
  ON public.categories (merchant_id, lower(slug))
  WHERE is_active IS TRUE;
