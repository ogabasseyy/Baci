-- Non-skipping disposable SQL suite (Quality Gate - Disposable SQL Suites, BACI_BUILDER_LOCAL_PG=1).
-- Verifies anon cost_price column containment, split catalog/availability generations,
-- owner serialized availability authorization, and SECURITY INVOKER edge catalog RPCs.
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY, email text);
CREATE SCHEMA IF NOT EXISTS experience_authorization;

CREATE TABLE public.merchants (
  id uuid PRIMARY KEY, user_id uuid, email text, business_name text, slug text,
  payout_currency text DEFAULT 'NGN', currency text DEFAULT 'NGN', is_published boolean DEFAULT false,
  premium_features jsonb, shared_cart_enabled boolean, shared_cart_accounts_enabled boolean,
  feature_settings jsonb, plan_tier text, plan_expires_at timestamptz
);
ALTER TABLE public.merchants ENABLE ROW LEVEL SECURITY;
GRANT SELECT (id, slug, business_name, payout_currency, is_published) ON public.merchants TO anon, authenticated;
CREATE POLICY disp_pub_merchants ON public.merchants FOR SELECT TO anon, authenticated USING (is_published IS TRUE);

CREATE TABLE public.branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id),
  active boolean DEFAULT true
);

CREATE TABLE public.categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id),
  name text NOT NULL,
  slug text NOT NULL,
  display_order integer DEFAULT 0,
  is_active boolean DEFAULT true
);
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.categories TO anon, authenticated;
CREATE POLICY disp_pub_categories ON public.categories FOR SELECT TO anon, authenticated USING (is_active IS TRUE);

CREATE TABLE public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id),
  name text NOT NULL, slug text, sku text, description text, meta_description text,
  price numeric(12,2) NOT NULL, cost_price numeric(12,2), brand text, condition text DEFAULT 'new',
  category text,
  category_id uuid REFERENCES public.categories(id),
  images jsonb DEFAULT '[]'::jsonb,
  manage_stock boolean DEFAULT true,
  has_variants boolean DEFAULT false,
  stock integer DEFAULT 0,
  stock_quantity integer DEFAULT 0,
  inventory_tracking_policy text NOT NULL DEFAULT 'off',
  parent_product_id uuid,
  is_parent boolean DEFAULT false,
  status text DEFAULT 'draft',
  search_name_norm text GENERATED ALWAYS AS (lower(name)) STORED,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
GRANT ALL ON TABLE public.products TO anon, authenticated, service_role;
CREATE POLICY disp_pub_products ON public.products FOR SELECT TO anon, authenticated USING (status = 'active');

CREATE TABLE public.product_categories (
  product_id uuid REFERENCES public.products(id) ON DELETE CASCADE,
  category_id uuid REFERENCES public.categories(id) ON DELETE CASCADE
);
ALTER TABLE public.product_categories ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.product_categories TO anon, authenticated;
CREATE POLICY disp_pub_prod_cats ON public.product_categories FOR SELECT TO anon, authenticated USING (true);

CREATE TABLE public.product_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  merchant_id uuid NOT NULL REFERENCES public.merchants(id),
  sku text,
  attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
  condition text,
  price_override numeric(12,2),
  cost_price numeric(12,2),
  stock_quantity integer NOT NULL DEFAULT 0,
  images jsonb DEFAULT '[]'::jsonb,
  primary_image text,
  inventory_tracking_policy text NOT NULL DEFAULT 'inherit',
  is_inventory_anchor boolean NOT NULL DEFAULT false,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);
ALTER TABLE public.product_variants ENABLE ROW LEVEL SECURITY;
GRANT ALL ON TABLE public.product_variants TO anon, authenticated, service_role;

CREATE TABLE public.product_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE
);

CREATE TABLE public.variant_inventory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  variant_id uuid NOT NULL REFERENCES public.product_variants(id) ON DELETE CASCADE,
  merchant_id uuid NOT NULL REFERENCES public.merchants(id),
  branch_id uuid REFERENCES public.branches(id),
  status text DEFAULT 'available',
  order_id uuid,
  order_item_id uuid,
  sold_at timestamptz
);

CREATE TABLE public.experience_catalog_generations (
  merchant_id uuid PRIMARY KEY REFERENCES public.merchants(id) ON DELETE CASCADE,
  generation bigint NOT NULL DEFAULT 1
);
ALTER TABLE public.experience_catalog_generations ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.experience_authorize_read(p_merchant uuid, p_connection uuid, p_version bigint)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_version < 1 OR p_connection IS NULL THEN
    RAISE EXCEPTION 'INSUFFICIENT_SCOPE' USING ERRCODE = '42501';
  END IF;
  RETURN true;
END;
$$;
GRANT EXECUTE ON FUNCTION public.experience_authorize_read(uuid, uuid, bigint) TO authenticated;

CREATE FUNCTION public.get_storefront_product_variants(p_product_ids uuid[])
RETURNS TABLE(
  id uuid, product_id uuid, sku text, attributes jsonb, condition text,
  price_override numeric, stock_quantity integer, images jsonb, primary_image text,
  created_at timestamptz, updated_at timestamptz, effective_policy text, available_units integer
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT pv.id, pv.product_id, pv.sku, pv.attributes, pv.condition,
         pv.price_override, pv.stock_quantity, pv.images, pv.primary_image,
         pv.created_at, pv.updated_at,
         CASE WHEN pv.inventory_tracking_policy = 'inherit' THEN p.inventory_tracking_policy ELSE pv.inventory_tracking_policy END,
         (SELECT count(*)::integer FROM public.variant_inventory vi
          WHERE vi.variant_id = pv.id AND vi.status = 'available' AND vi.order_id IS NULL AND vi.order_item_id IS NULL AND vi.sold_at IS NULL)
  FROM public.product_variants pv
  JOIN public.products p ON p.id = pv.product_id
  JOIN public.merchants m ON m.id = p.merchant_id
  WHERE COALESCE(pg_catalog.cardinality(p_product_ids), 0) BETWEEN 1 AND 10000
    AND pv.product_id = ANY(p_product_ids)
    AND pv.is_inventory_anchor IS FALSE
    AND p.status = 'active'
    AND m.is_published IS TRUE;
$$;
GRANT EXECUTE ON FUNCTION public.get_storefront_product_variants(uuid[]) TO anon, authenticated;

CREATE FUNCTION public.get_public_serialized_variant_availability_counts(
  p_merchant_id uuid, p_product_ids uuid[], p_branch_id uuid DEFAULT NULL
) RETURNS TABLE(product_id uuid, variant_id uuid, public_available_units integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF pg_catalog.array_length(p_product_ids, 1) IS NULL OR pg_catalog.array_length(p_product_ids, 1) > 200 THEN
    RAISE EXCEPTION 'too_many_product_ids' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT pv.product_id,
         CASE WHEN pv.is_inventory_anchor THEN NULL::uuid ELSE pv.id END,
         pg_catalog.count(vi.id)::integer
  FROM public.product_variants pv
  JOIN public.variant_inventory vi ON vi.variant_id = pv.id
  WHERE pv.merchant_id = p_merchant_id
    AND pv.product_id = ANY(p_product_ids)
    AND vi.status = 'available' AND vi.order_id IS NULL AND vi.order_item_id IS NULL AND vi.sold_at IS NULL
  GROUP BY pv.product_id, CASE WHEN pv.is_inventory_anchor THEN NULL::uuid ELSE pv.id END;
END;
$$;
GRANT EXECUTE ON FUNCTION public.get_public_serialized_variant_availability_counts(uuid, uuid[], uuid) TO anon, authenticated;

CREATE FUNCTION public.get_storefront_product_base_inventory(p_product_ids uuid[])
RETURNS TABLE(product_id uuid, effective_policy text, available_units integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.id,
         COALESCE(
           (SELECT CASE WHEN av.inventory_tracking_policy IN ('off','serialized_strict','serialized_then_unlimited') THEN av.inventory_tracking_policy END
            FROM public.product_variants av WHERE av.product_id = p.id AND av.merchant_id = p.merchant_id AND av.is_inventory_anchor IS TRUE ORDER BY av.id LIMIT 1),
           p.inventory_tracking_policy, 'legacy'
         ),
         (SELECT count(*)::integer FROM public.product_variants av JOIN public.variant_inventory vi ON vi.variant_id = av.id
          WHERE av.product_id = p.id AND av.merchant_id = p.merchant_id AND av.is_inventory_anchor IS TRUE AND vi.status = 'available' AND vi.order_id IS NULL AND vi.order_item_id IS NULL AND vi.sold_at IS NULL)
  FROM public.products p JOIN public.merchants m ON m.id = p.merchant_id
  WHERE COALESCE(pg_catalog.cardinality(p_product_ids), 0) BETWEEN 1 AND 500 AND p.id = ANY(p_product_ids) AND p.status = 'active' AND m.is_published IS TRUE;
$$;
GRANT EXECUTE ON FUNCTION public.get_storefront_product_base_inventory(uuid[]) TO anon, authenticated;

\ir ../migrations/20261024120000_experience_catalog_generations.sql
\ir ../migrations/20261201163000_experience_products_anon_containment_and_split_generations.sql
\ir ../migrations/20261201163100_experience_edge_catalog_projection.sql
\ir ../migrations/20261201163150_experience_edge_catalog_availability_rpc.sql
\ir ../migrations/20261201163200_experience_edge_catalog_search_and_pdp_rpcs.sql

DO $$
DECLARE
  v_m uuid := '10000000-0000-4000-8000-000000000001';
  v_m_priv uuid := '10000000-0000-4000-8000-000000000002';
  v_cat uuid := '20000000-0000-4000-8000-000000000001';
  v_p uuid := '30000000-0000-4000-8000-000000000001';
  v_v uuid := '40000000-0000-4000-8000-000000000001';
  v_s0 bigint; v_a0 bigint; v_s1 bigint; v_a1 bigint; v_s2 bigint; v_a2 bigint;
BEGIN
  INSERT INTO public.merchants (id, business_name, slug, is_published) VALUES
    (v_m, 'Ogabassey', 'ogabassey', true),
    (v_m_priv, 'Hidden Store', 'hidden-store', false);
  INSERT INTO public.categories (id, merchant_id, name, slug, is_active) VALUES (v_cat, v_m, 'Phones', 'phones', true);
  INSERT INTO public.products (id, merchant_id, name, slug, sku, price, cost_price, brand, condition, category_id, has_variants, manage_stock, inventory_tracking_policy, images, status)
  VALUES (v_p, v_m, 'Galaxy S26 Ultra', 'galaxy-s26-ultra', 'S26U', 2100000, 1750000, 'Samsung', 'new', v_cat, true, true, 'serialized_strict', '["https://cdn.usebaci.com/s26u.webp"]'::jsonb, 'active');
  INSERT INTO public.product_variants (id, product_id, merchant_id, sku, attributes, condition, price_override, cost_price, stock_quantity)
  VALUES (v_v, v_p, v_m, 'S26U-512-TI', '{"storage":"512GB","color":"Titanium"}'::jsonb, 'new', 2250000, 1820000, 2);

  SELECT catalog_structure_generation, availability_generation INTO STRICT v_s0, v_a0 FROM public.experience_catalog_generations WHERE merchant_id = v_m;
  UPDATE public.products SET cost_price = 1760000 WHERE id = v_p;
  SELECT catalog_structure_generation, availability_generation INTO STRICT v_s1, v_a1 FROM public.experience_catalog_generations WHERE merchant_id = v_m;
  IF v_s1 IS DISTINCT FROM v_s0 OR v_a1 IS DISTINCT FROM v_a0 THEN
    RAISE EXCEPTION 'Internal cost_price update bumped generations despite STORED generated columns (%->%, %->%)', v_s0, v_s1, v_a0, v_a1;
  END IF;
  UPDATE public.products SET stock_quantity = 9 WHERE id = v_p;
  SELECT catalog_structure_generation, availability_generation INTO STRICT v_s1, v_a1 FROM public.experience_catalog_generations WHERE merchant_id = v_m;
  IF v_s1 IS DISTINCT FROM v_s0 OR NOT (v_a1 > v_a0) THEN
    RAISE EXCEPTION 'Product stock_quantity update must bump availability only (%->%, %->%)', v_s0, v_s1, v_a0, v_a1;
  END IF;
  v_a0 := v_a1;
  INSERT INTO public.variant_inventory (variant_id, merchant_id, status) VALUES (v_v, v_m, 'available');
  SELECT catalog_structure_generation, availability_generation INTO STRICT v_s1, v_a1 FROM public.experience_catalog_generations WHERE merchant_id = v_m;
  IF v_s0 IS NULL OR v_a0 IS NULL OR v_s1 IS DISTINCT FROM v_s0 OR NOT (v_a1 > v_a0) THEN
    RAISE EXCEPTION 'Serialized unit insert should bump availability only (%->%, %->%)', v_s0, v_s1, v_a0, v_a1;
  END IF;

  UPDATE public.products SET price = 2150000 WHERE id = v_p;
  SELECT catalog_structure_generation, availability_generation INTO STRICT v_s2, v_a2 FROM public.experience_catalog_generations WHERE merchant_id = v_m;
  IF v_s2 IS NULL OR v_a2 IS NULL OR NOT (v_s2 > v_s1) OR NOT (v_a2 > v_a1) THEN
    RAISE EXCEPTION 'Price update must bump structure and availability';
  END IF;
  INSERT INTO public.products (id, merchant_id, name, slug, price, has_variants, manage_stock, status) VALUES
    ('30000000-0000-4000-8000-000000000002', v_m, 'Unpopulated Parent', 'unpopulated-parent', 900000, true, false, 'active'),
    ('30000000-0000-4000-8000-000000000003', v_m, 'Emoji Item', '   ', 45000, false, false, 'active');
END $$;

SET LOCAL ROLE anon;
DO $$
DECLARE
  v_m uuid := '10000000-0000-4000-8000-000000000001';
  v_p uuid := '30000000-0000-4000-8000-000000000001';
  v_denied boolean := false;
  v_cost numeric;
  v_search jsonb;
  v_pdp jsonb;
BEGIN
  BEGIN SELECT cost_price INTO v_cost FROM public.products LIMIT 1; EXCEPTION WHEN insufficient_privilege THEN v_denied := true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'anon read products.cost_price'; END IF;
  v_denied := false;
  BEGIN SELECT cost_price INTO v_cost FROM public.product_variants LIMIT 1; EXCEPTION WHEN insufficient_privilege THEN v_denied := true; END;
  IF NOT v_denied THEN RAISE EXCEPTION 'anon read product_variants.cost_price'; END IF;

  v_search := public.search_edge_storefront_catalog(v_m, 'Galaxy', 'phones', NULL, 'Samsung', 'new', 12, 1);
  IF v_search IS NULL OR v_search::text ~* 'cost_?price|1750000|1820000' OR jsonb_array_length(v_search->'products') IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'Containment or search mismatch: %', v_search;
  END IF;
  v_pdp := public.get_edge_storefront_product(v_m, 'galaxy-s26-ultra', NULL, 'S26U-512-TI', 'phones', NULL);
  IF v_pdp IS NULL OR v_pdp->'product' IS NULL OR (v_pdp->'product'->'variants'->0->>'inStock')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Serialized PDP availability mismatch: %', v_pdp;
  END IF;
  v_pdp := public.get_edge_storefront_product(v_m, 'unpopulated-parent', NULL, NULL, NULL, NULL);
  IF (v_pdp->'product'->>'requiresVariant')::boolean IS NOT TRUE
     OR (v_pdp->'product'->>'inStock')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'Unpopulated variant parent must fail closed: %', v_pdp;
  END IF;
  v_pdp := public.get_edge_storefront_product(v_m, '30000000-0000-4000-8000-000000000003', NULL, NULL, NULL, NULL);
  IF v_pdp->'product'->>'id' IS DISTINCT FROM '30000000-0000-4000-8000-000000000003' THEN
    RAISE EXCEPTION 'Blank-slug product must resolve via projected UUID slug fallback: %', v_pdp;
  END IF;
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
  v_cnt integer;
BEGIN
  SELECT public_available_units INTO STRICT v_cnt
  FROM public.experience_owner_serialized_availability_counts(
    '10000000-0000-4000-8000-000000000001',
    '90000000-0000-4000-8000-000000000001',
    1,
    ARRAY['30000000-0000-4000-8000-000000000001'::uuid]
  );
  IF v_cnt IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'Expected 1 serialized available unit, got %', v_cnt; END IF;
END $$;
RESET ROLE;

ROLLBACK;
