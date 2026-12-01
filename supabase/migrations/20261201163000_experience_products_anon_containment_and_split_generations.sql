-- PR 3 (1/4): Safe anon column containment (explicit public column allowlist,
-- never cost_price), split catalog_structure_generation + availability_generation,
-- and authenticated owner preview serialized availability counts.

DO $$
DECLARE
  v_approved_product_cols constant text[] := ARRAY[
    'available_conditions', 'average_rating', 'brand', 'brand_id', 'canonical_url',
    'category', 'category_id', 'color', 'color_images', 'commodity_code',
    'compare_at_price', 'condition', 'condition_detail', 'content_embedding',
    'created_at', 'default_variant_id', 'description', 'description_digital_source_type',
    'description_provenance_sha256', 'dimensions', 'discovery_metadata', 'faqs',
    'fulfillment_details', 'fulfillment_fields', 'google_product_category', 'gtin',
    'has_condition_offers', 'has_variants', 'id', 'image_hint', 'images',
    'inventory_anchor_variant_id', 'inventory_tracking_policy', 'is_parent',
    'keywords', 'low_stock_threshold', 'manage_stock', 'max_variant_price',
    'merchant_id', 'meta_description', 'meta_title', 'metadata', 'min_variant_price',
    'mpn', 'name', 'offers', 'parent_product_id', 'price', 'review_count',
    'schema_markup', 'search_doc_vector', 'search_identify_vector',
    'search_name_compact', 'search_name_norm', 'search_vector', 'sku', 'slug',
    'specifications', 'status', 'stock', 'stock_quantity', 'tax_code',
    'tax_exempt', 'taxable', 'unit_code', 'updated_at', 'variant_attributes',
    'variant_model', 'vat_category_code', 'vat_rate', 'view_count',
    'weight_unit', 'weight_value'
  ];
  v_approved_variant_cols constant text[] := ARRAY[
    'attributes', 'condition', 'created_at', 'id', 'images',
    'inventory_tracking_policy', 'is_inventory_anchor', 'merchant_id',
    'price_override', 'primary_image', 'product_id', 'sku',
    'stock_quantity', 'updated_at', 'variant_key'
  ];
  v_product_cols text;
  v_variant_cols text;
BEGIN
  REVOKE ALL ON TABLE public.products FROM anon;
  SELECT pg_catalog.string_agg(pg_catalog.quote_ident(a.attname), ', ' ORDER BY a.attnum)
  INTO v_product_cols
  FROM pg_catalog.pg_attribute a
  WHERE a.attrelid = 'public.products'::regclass
    AND a.attnum > 0
    AND NOT a.attisdropped
    AND a.attname = ANY(v_approved_product_cols);
  IF v_product_cols IS NULL THEN
    RAISE EXCEPTION 'Failed to resolve public.products approved public column list';
  END IF;
  EXECUTE pg_catalog.format('GRANT SELECT (%s) ON TABLE public.products TO anon', v_product_cols);

  REVOKE ALL ON TABLE public.product_variants FROM anon;
  SELECT pg_catalog.string_agg(pg_catalog.quote_ident(a.attname), ', ' ORDER BY a.attnum)
  INTO v_variant_cols
  FROM pg_catalog.pg_attribute a
  WHERE a.attrelid = 'public.product_variants'::regclass
    AND a.attnum > 0
    AND NOT a.attisdropped
    AND a.attname = ANY(v_approved_variant_cols);
  IF v_variant_cols IS NULL THEN
    RAISE EXCEPTION 'Failed to resolve public.product_variants approved public column list';
  END IF;
  EXECUTE pg_catalog.format('GRANT SELECT (%s) ON TABLE public.product_variants TO anon', v_variant_cols);
END $$;

ALTER TABLE public.experience_catalog_generations
  ADD COLUMN IF NOT EXISTS catalog_structure_generation bigint NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS availability_generation bigint NOT NULL DEFAULT 1;

UPDATE public.experience_catalog_generations
SET catalog_structure_generation = generation,
    availability_generation = generation;

GRANT SELECT (
  merchant_id,
  generation,
  catalog_structure_generation,
  availability_generation
) ON public.experience_catalog_generations TO anon, authenticated;

CREATE OR REPLACE FUNCTION experience_authorization.bump_catalog_generation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  old_merchant uuid;
  new_merchant uuid;
  availability_only boolean := false;
BEGIN
  IF TG_TABLE_NAME = 'merchants' THEN
    IF TG_OP = 'UPDATE' AND
      (to_jsonb(OLD)->'payout_currency',to_jsonb(OLD)->'currency',to_jsonb(OLD)->'is_published',to_jsonb(OLD)->'premium_features',to_jsonb(OLD)->'shared_cart_enabled',to_jsonb(OLD)->'shared_cart_accounts_enabled',to_jsonb(OLD)->'feature_settings',to_jsonb(OLD)->'plan_tier',to_jsonb(OLD)->'plan_expires_at')
      IS NOT DISTINCT FROM
      (to_jsonb(NEW)->'payout_currency',to_jsonb(NEW)->'currency',to_jsonb(NEW)->'is_published',to_jsonb(NEW)->'premium_features',to_jsonb(NEW)->'shared_cart_enabled',to_jsonb(NEW)->'shared_cart_accounts_enabled',to_jsonb(NEW)->'feature_settings',to_jsonb(NEW)->'plan_tier',to_jsonb(NEW)->'plan_expires_at')
    THEN
      RETURN NEW;
    END IF;
    new_merchant := NEW.id;
  ELSIF TG_TABLE_NAME = 'products' THEN
    IF TG_OP <> 'INSERT' THEN old_merchant := OLD.merchant_id; END IF;
    IF TG_OP <> 'DELETE' THEN new_merchant := NEW.merchant_id; END IF;
    IF TG_OP = 'UPDATE' AND OLD.merchant_id IS NOT DISTINCT FROM NEW.merchant_id THEN
      IF (
        to_jsonb(OLD)->'name', to_jsonb(OLD)->'slug', to_jsonb(OLD)->'sku',
        to_jsonb(OLD)->'description', to_jsonb(OLD)->'meta_description',
        to_jsonb(OLD)->'price', to_jsonb(OLD)->'compare_at_price',
        to_jsonb(OLD)->'brand', to_jsonb(OLD)->'condition',
        to_jsonb(OLD)->'category', to_jsonb(OLD)->'category_id',
        to_jsonb(OLD)->'images', to_jsonb(OLD)->'manage_stock',
        to_jsonb(OLD)->'has_variants', to_jsonb(OLD)->'inventory_tracking_policy',
        to_jsonb(OLD)->'status', to_jsonb(OLD)->'is_parent', to_jsonb(OLD)->'parent_product_id'
      ) IS NOT DISTINCT FROM (
        to_jsonb(NEW)->'name', to_jsonb(NEW)->'slug', to_jsonb(NEW)->'sku',
        to_jsonb(NEW)->'description', to_jsonb(NEW)->'meta_description',
        to_jsonb(NEW)->'price', to_jsonb(NEW)->'compare_at_price',
        to_jsonb(NEW)->'brand', to_jsonb(NEW)->'condition',
        to_jsonb(NEW)->'category', to_jsonb(NEW)->'category_id',
        to_jsonb(NEW)->'images', to_jsonb(NEW)->'manage_stock',
        to_jsonb(NEW)->'has_variants', to_jsonb(NEW)->'inventory_tracking_policy',
        to_jsonb(NEW)->'status', to_jsonb(NEW)->'is_parent', to_jsonb(NEW)->'parent_product_id'
      ) THEN
        IF (to_jsonb(OLD)->'stock', to_jsonb(OLD)->'stock_quantity')
           IS NOT DISTINCT FROM
           (to_jsonb(NEW)->'stock', to_jsonb(NEW)->'stock_quantity')
        THEN
          RETURN NEW;
        END IF;
        availability_only := true;
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME IN ('categories', 'branches') THEN
    IF TG_OP <> 'INSERT' THEN old_merchant := OLD.merchant_id; END IF;
    IF TG_OP <> 'DELETE' THEN new_merchant := NEW.merchant_id; END IF;
  ELSIF TG_TABLE_NAME = 'variant_inventory' THEN
    availability_only := true;
    IF TG_OP <> 'INSERT' THEN
      SELECT p.merchant_id INTO old_merchant
      FROM public.product_variants v
      JOIN public.products p ON p.id = v.product_id
      WHERE v.id = OLD.variant_id;
    END IF;
    IF TG_OP <> 'DELETE' THEN
      SELECT p.merchant_id INTO new_merchant
      FROM public.product_variants v
      JOIN public.products p ON p.id = v.product_id
      WHERE v.id = NEW.variant_id;
    END IF;
  ELSE
    IF TG_OP <> 'INSERT' THEN
      SELECT merchant_id INTO old_merchant FROM public.products WHERE id = OLD.product_id;
    END IF;
    IF TG_OP <> 'DELETE' THEN
      SELECT merchant_id INTO new_merchant FROM public.products WHERE id = NEW.product_id;
    END IF;
    IF TG_TABLE_NAME = 'product_variants'
      AND TG_OP = 'UPDATE'
      AND OLD.product_id IS NOT DISTINCT FROM NEW.product_id
    THEN
      IF (
        to_jsonb(OLD)->'sku', to_jsonb(OLD)->'attributes', to_jsonb(OLD)->'condition',
        to_jsonb(OLD)->'price_override', to_jsonb(OLD)->'images', to_jsonb(OLD)->'primary_image',
        to_jsonb(OLD)->'inventory_tracking_policy', to_jsonb(OLD)->'is_inventory_anchor'
      ) IS NOT DISTINCT FROM (
        to_jsonb(NEW)->'sku', to_jsonb(NEW)->'attributes', to_jsonb(NEW)->'condition',
        to_jsonb(NEW)->'price_override', to_jsonb(NEW)->'images', to_jsonb(NEW)->'primary_image',
        to_jsonb(NEW)->'inventory_tracking_policy', to_jsonb(NEW)->'is_inventory_anchor'
      ) THEN
        IF (to_jsonb(OLD)->'stock_quantity') IS NOT DISTINCT FROM (to_jsonb(NEW)->'stock_quantity') THEN
          RETURN NEW;
        END IF;
        availability_only := true;
      END IF;
    END IF;
  END IF;

  IF old_merchant IS NOT NULL AND EXISTS (SELECT 1 FROM public.merchants WHERE id = old_merchant) THEN
    INSERT INTO public.experience_catalog_generations (
      merchant_id, generation, catalog_structure_generation, availability_generation
    ) VALUES (old_merchant, 1, 1, 1)
    ON CONFLICT (merchant_id) DO UPDATE SET
      generation = public.experience_catalog_generations.generation + 1,
      catalog_structure_generation = public.experience_catalog_generations.catalog_structure_generation
        + CASE WHEN availability_only THEN 0 ELSE 1 END,
      availability_generation = public.experience_catalog_generations.availability_generation + 1;
  END IF;

  IF new_merchant IS NOT NULL
    AND new_merchant IS DISTINCT FROM old_merchant
    AND EXISTS (SELECT 1 FROM public.merchants WHERE id = new_merchant)
  THEN
    INSERT INTO public.experience_catalog_generations (
      merchant_id, generation, catalog_structure_generation, availability_generation
    ) VALUES (new_merchant, 1, 1, 1)
    ON CONFLICT (merchant_id) DO UPDATE SET
      generation = public.experience_catalog_generations.generation + 1,
      catalog_structure_generation = public.experience_catalog_generations.catalog_structure_generation
        + CASE WHEN availability_only THEN 0 ELSE 1 END,
      availability_generation = public.experience_catalog_generations.availability_generation + 1;
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$;
REVOKE ALL ON FUNCTION experience_authorization.bump_catalog_generation()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.experience_owner_serialized_availability_counts(
  p_merchant uuid,
  p_connection uuid,
  p_version bigint,
  p_product_ids uuid[]
)
RETURNS TABLE(product_id uuid, variant_id uuid, public_available_units integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  active_branch_count integer;
  only_active_branch_id uuid;
BEGIN
  PERFORM public.experience_authorize_read(p_merchant, p_connection, p_version);
  IF COALESCE(pg_catalog.cardinality(p_product_ids), 0) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'INVALID_REQUEST' USING ERRCODE = '22023';
  END IF;

  SELECT pg_catalog.count(*)::integer, (pg_catalog.array_agg(b.id))[1]
  INTO active_branch_count, only_active_branch_id
  FROM public.branches b
  WHERE b.merchant_id = p_merchant AND b.active IS TRUE;

  RETURN QUERY
  SELECT
    p.id,
    CASE WHEN pv.is_inventory_anchor THEN NULL::uuid ELSE pv.id END,
    pg_catalog.count(*)::integer
  FROM public.products p
  JOIN public.product_variants pv ON pv.product_id = p.id AND pv.merchant_id = p_merchant
  JOIN public.variant_inventory vi ON vi.variant_id = pv.id AND vi.merchant_id = p_merchant
  WHERE p.merchant_id = p_merchant
    AND p.status = 'active'
    AND p.id = ANY(p_product_ids)
    AND vi.status = 'available'
    AND vi.order_id IS NULL
    AND vi.order_item_id IS NULL
    AND vi.sold_at IS NULL
    AND (vi.branch_id IS NULL OR (active_branch_count = 1 AND vi.branch_id = only_active_branch_id))
  GROUP BY p.id, CASE WHEN pv.is_inventory_anchor THEN NULL::uuid ELSE pv.id END;
END;
$$;
REVOKE ALL ON FUNCTION public.experience_owner_serialized_availability_counts(uuid, uuid, bigint, uuid[])
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.experience_owner_serialized_availability_counts(uuid, uuid, bigint, uuid[])
  TO authenticated;
