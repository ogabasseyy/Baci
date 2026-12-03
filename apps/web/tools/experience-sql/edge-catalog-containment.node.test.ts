import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { isContainedPublicCatalogJson } from '../../../storefront-compiler/src/benchmark/catalog-containment-check.ts';
import { experienceSqlFixture } from './fixture.ts';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../../..');

test('edge-catalog-containment enforces anon cost_price denial, split generations, and contained catalog JSON under BACI_BUILDER_LOCAL_PG', async () => {
  assert.equal(
    process.env.BACI_BUILDER_LOCAL_PG,
    '1',
    'BACI_BUILDER_LOCAL_PG must be 1 (non-skipping containment gate)'
  );
  const f = await experienceSqlFixture();
  try {
    await f.pool.query(
      readFileSync(
        join(
          REPO_ROOT,
          'supabase/migrations/20261024072905_experience_private_foundation.sql'
        ),
        'utf8'
      )
    );
    await f.pool.query(`
      ALTER TABLE public.merchants
        ADD COLUMN IF NOT EXISTS slug text,
        ADD COLUMN IF NOT EXISTS business_name text,
        ADD COLUMN IF NOT EXISTS payout_currency text DEFAULT 'NGN',
        ADD COLUMN IF NOT EXISTS currency text DEFAULT 'NGN',
        ADD COLUMN IF NOT EXISTS premium_features jsonb,
        ADD COLUMN IF NOT EXISTS shared_cart_enabled boolean,
        ADD COLUMN IF NOT EXISTS shared_cart_accounts_enabled boolean,
        ADD COLUMN IF NOT EXISTS feature_settings jsonb,
        ADD COLUMN IF NOT EXISTS plan_tier text,
        ADD COLUMN IF NOT EXISTS plan_expires_at timestamptz;
      GRANT SELECT (id, slug, business_name, payout_currency, is_published) ON public.merchants TO anon, authenticated;
      CREATE POLICY fixture_pub_merchant ON public.merchants FOR SELECT TO anon, authenticated USING (is_published IS TRUE);

      CREATE TABLE public.branches (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), merchant_id uuid NOT NULL REFERENCES public.merchants(id), active boolean DEFAULT true);
      CREATE TABLE public.categories (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), merchant_id uuid NOT NULL REFERENCES public.merchants(id), name text NOT NULL, slug text NOT NULL, display_order integer DEFAULT 0, is_active boolean DEFAULT true);
      ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
      GRANT SELECT ON public.categories TO anon, authenticated;
      CREATE POLICY fixture_pub_cats ON public.categories FOR SELECT TO anon, authenticated USING (is_active IS TRUE);

      CREATE TABLE public.products (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), merchant_id uuid NOT NULL REFERENCES public.merchants(id),
        name text NOT NULL, slug text, sku text, description text, meta_description text,
        price numeric(12,2) NOT NULL, cost_price numeric(12,2), brand text, condition text DEFAULT 'new',
        category text, category_id uuid REFERENCES public.categories(id), images jsonb DEFAULT '[]'::jsonb,
        manage_stock boolean DEFAULT true, has_variants boolean DEFAULT false, stock integer DEFAULT 0,
        stock_quantity integer DEFAULT 0, inventory_tracking_policy text NOT NULL DEFAULT 'off',
        parent_product_id uuid, is_parent boolean DEFAULT false, status text DEFAULT 'draft',
        search_name_norm text GENERATED ALWAYS AS (lower(name)) STORED,
        created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()
      );
      ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
      GRANT ALL ON TABLE public.products TO anon, authenticated, service_role;
      CREATE POLICY fixture_pub_products ON public.products FOR SELECT TO anon, authenticated USING (status = 'active');

      CREATE TABLE public.product_categories (product_id uuid REFERENCES public.products(id) ON DELETE CASCADE, category_id uuid REFERENCES public.categories(id) ON DELETE CASCADE);
      ALTER TABLE public.product_categories ENABLE ROW LEVEL SECURITY;
      GRANT SELECT ON public.product_categories TO anon, authenticated;
      CREATE POLICY fixture_pub_prod_cats ON public.product_categories FOR SELECT TO anon, authenticated USING (true);

      CREATE TABLE public.product_variants (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
        merchant_id uuid NOT NULL REFERENCES public.merchants(id), sku text, attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
        condition text, price_override numeric(12,2), cost_price numeric(12,2), stock_quantity integer NOT NULL DEFAULT 0,
        images jsonb DEFAULT '[]'::jsonb, primary_image text, inventory_tracking_policy text NOT NULL DEFAULT 'inherit',
        is_inventory_anchor boolean NOT NULL DEFAULT false, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()
      );
      ALTER TABLE public.product_variants ENABLE ROW LEVEL SECURITY;
      GRANT ALL ON TABLE public.product_variants TO anon, authenticated, service_role;

      CREATE TABLE public.product_offers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE);
      CREATE TABLE public.variant_inventory (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), variant_id uuid NOT NULL REFERENCES public.product_variants(id) ON DELETE CASCADE,
        merchant_id uuid NOT NULL REFERENCES public.merchants(id), branch_id uuid REFERENCES public.branches(id),
        status text DEFAULT 'available', order_id uuid, order_item_id uuid, sold_at timestamptz
      );

      CREATE FUNCTION public.experience_authorize_read(uuid, uuid, bigint) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS 'SELECT true';
      GRANT EXECUTE ON FUNCTION public.experience_authorize_read(uuid, uuid, bigint) TO authenticated;

      CREATE FUNCTION public.get_storefront_product_variants(p_product_ids uuid[])
      RETURNS TABLE(id uuid, product_id uuid, sku text, attributes jsonb, condition text, price_override numeric, stock_quantity integer, images jsonb, primary_image text, created_at timestamptz, updated_at timestamptz, effective_policy text, available_units integer)
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
        SELECT pv.id, pv.product_id, pv.sku, pv.attributes, pv.condition, pv.price_override, pv.stock_quantity, pv.images, pv.primary_image, pv.created_at, pv.updated_at,
               CASE WHEN pv.inventory_tracking_policy = 'inherit' THEN p.inventory_tracking_policy ELSE pv.inventory_tracking_policy END,
               (SELECT count(*)::integer FROM public.variant_inventory vi WHERE vi.variant_id = pv.id AND vi.status = 'available' AND vi.order_id IS NULL AND vi.order_item_id IS NULL AND vi.sold_at IS NULL)
        FROM public.product_variants pv JOIN public.products p ON p.id = pv.product_id JOIN public.merchants m ON m.id = p.merchant_id
        WHERE COALESCE(pg_catalog.cardinality(p_product_ids), 0) BETWEEN 1 AND 10000 AND pv.product_id = ANY(p_product_ids) AND pv.is_inventory_anchor IS FALSE AND p.status = 'active' AND m.is_published IS TRUE;
      $$;
      GRANT EXECUTE ON FUNCTION public.get_storefront_product_variants(uuid[]) TO anon, authenticated;

      CREATE FUNCTION public.get_public_serialized_variant_availability_counts(p_merchant_id uuid, p_product_ids uuid[], p_branch_id uuid DEFAULT NULL)
      RETURNS TABLE(product_id uuid, variant_id uuid, public_available_units integer)
      LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
      BEGIN
        IF pg_catalog.array_length(p_product_ids, 1) IS NULL OR pg_catalog.array_length(p_product_ids, 1) > 200 THEN
          RAISE EXCEPTION 'too_many_product_ids' USING ERRCODE = '22023';
        END IF;
        RETURN QUERY SELECT pv.product_id, CASE WHEN pv.is_inventory_anchor THEN NULL::uuid ELSE pv.id END, pg_catalog.count(vi.id)::integer
        FROM public.product_variants pv JOIN public.variant_inventory vi ON vi.variant_id = pv.id
        WHERE pv.merchant_id = p_merchant_id AND pv.product_id = ANY(p_product_ids) AND vi.status = 'available' AND vi.order_id IS NULL AND vi.order_item_id IS NULL AND vi.sold_at IS NULL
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
    `);
    for (const file of [
      '20261024120000_experience_catalog_generations.sql',
      '20261201163000_experience_products_anon_containment_and_split_generations.sql',
      '20261201163100_experience_edge_catalog_projection.sql',
      '20261201163150_experience_edge_catalog_availability_rpc.sql',
      '20261201163200_experience_edge_catalog_search_and_pdp_rpcs.sql',
    ]) {
      await f.pool.query(
        readFileSync(join(REPO_ROOT, 'supabase/migrations', file), 'utf8')
      );
    }
    const indexSql = readFileSync(
      join(
        REPO_ROOT,
        'supabase/migrations/20261201163050_experience_edge_catalog_indexes.sql'
      ),
      'utf8'
    );
    for (const stmt of indexSql
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean)) {
      await f.pool.query(stmt);
    }

    const mPub = '10000000-0000-4000-8000-000000000001';
    const catId = '20000000-0000-4000-8000-000000000001';
    const prodId = '30000000-0000-4000-8000-000000000001';
    const varId = '40000000-0000-4000-8000-000000000001';
    await f.pool.query(
      `INSERT INTO public.merchants (id, slug, business_name, is_published) VALUES ($1, 'ogabassey', 'Ogabassey', true)`,
      [mPub]
    );
    await f.pool.query(
      `INSERT INTO public.categories (id, merchant_id, name, slug, is_active) VALUES ($1, $2, 'Smartphones', 'smartphones', true)`,
      [catId, mPub]
    );
    await f.pool.query(
      `INSERT INTO public.products (id, merchant_id, name, slug, sku, price, cost_price, brand, condition, category_id, has_variants, manage_stock, stock_quantity, images, status)
       VALUES ($1, $2, 'iPhone 16 Pro Max', 'iphone-16-pro-max', 'IP16PM', 2100000, 1790000, 'Apple', 'new', $3, true, true, 5, '["https://cdn.usebaci.com/ip16pm.webp"]'::jsonb, 'active')`,
      [prodId, mPub, catId]
    );
    await f.pool.query(
      `INSERT INTO public.product_variants (id, product_id, merchant_id, sku, attributes, condition, price_override, cost_price, stock_quantity)
       VALUES ($1, $2, $3, 'IP16PM-256-NAT', '{"storage":"256GB","color":"Natural Titanium"}'::jsonb, 'new', 2150000, 1810000, 4)`,
      [varId, prodId, mPub]
    );

    const g0 = (
      await f.pool.query(
        'SELECT catalog_structure_generation AS s, availability_generation AS a FROM public.experience_catalog_generations WHERE merchant_id=$1',
        [mPub]
      )
    ).rows[0];
    await f.pool.query(
      'UPDATE public.products SET cost_price = 1800000 WHERE id = $1',
      [prodId]
    );
    const gCost = (
      await f.pool.query(
        'SELECT catalog_structure_generation AS s, availability_generation AS a FROM public.experience_catalog_generations WHERE merchant_id=$1',
        [mPub]
      )
    ).rows[0];
    assert.equal(BigInt(gCost.s), BigInt(g0.s));
    assert.equal(BigInt(gCost.a), BigInt(g0.a));
    await f.pool.query(
      'UPDATE public.product_variants SET stock_quantity = 2 WHERE id = $1',
      [varId]
    );
    const g1 = (
      await f.pool.query(
        'SELECT catalog_structure_generation AS s, availability_generation AS a FROM public.experience_catalog_generations WHERE merchant_id=$1',
        [mPub]
      )
    ).rows[0];
    assert.equal(BigInt(g1.s), BigInt(g0.s));
    assert.ok(BigInt(g1.a) > BigInt(g0.a));

    const client = await f.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE anon');
      await client.query('SAVEPOINT sp_products');
      await assert.rejects(
        client.query('SELECT cost_price FROM public.products'),
        /permission denied/
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_products');
      await client.query('SAVEPOINT sp_variants');
      await assert.rejects(
        client.query('SELECT cost_price FROM public.product_variants'),
        /permission denied/
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_variants');
      const searchRes = await client.query(
        `SELECT public.search_edge_storefront_catalog($1, 'iPhone', 'smartphones', NULL, 'Apple', 'new', 12, 1)::text AS body`,
        [mPub]
      );
      const pdpRes = await client.query(
        `SELECT public.get_edge_storefront_product($1, 'iphone-16-pro-max', NULL, 'IP16PM-256-NAT', 'smartphones', NULL)::text AS body`,
        [mPub]
      );
      assert.equal(isContainedPublicCatalogJson(searchRes.rows[0].body), true);
      assert.equal(isContainedPublicCatalogJson(pdpRes.rows[0].body), true);
      assert.equal(/1790000|1810000/.test(searchRes.rows[0].body), false);
      assert.equal(/1790000|1810000/.test(pdpRes.rows[0].body), false);
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  } finally {
    await f.close();
  }
});
