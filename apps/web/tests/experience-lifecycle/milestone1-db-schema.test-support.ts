import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { createCommerceEngineFixture } from '../experience-commerce/cart-engine-fixture';
import { prepareCommerceCatalog } from '../experience-commerce/catalog-fixture';

export const MERCHANT_B_ID = '22222222-2222-4222-8222-222222222222';
export const VARIANT_SILVER_ID = '44444444-4444-4444-8444-444444444444';
export const VARIANT_OBSIDIAN_ID = '55555555-5555-4555-8555-555555555555';
export const SECRET_COST_PRICE = 610000;

const readMigration = (name: string) =>
  readFileSync(
    new URL(`../../../../supabase/migrations/${name}`, import.meta.url),
    'utf8'
  ).replace(
    'CREATE ROLE baci_experience_verifier NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;',
    ''
  );

export async function applyMilestone1DatabaseSchemaAndSeed(
  f: Awaited<ReturnType<typeof createCommerceEngineFixture>>
) {
  const seeded = await prepareCommerceCatalog(f);
  await f.pool.query(`
    CREATE SCHEMA IF NOT EXISTS builder_authorization;
    REVOKE ALL ON SCHEMA builder_authorization FROM PUBLIC, anon, service_role;
    GRANT USAGE ON SCHEMA builder_authorization TO authenticated;
    CREATE TABLE builder_authorization.connections (
      id uuid PRIMARY KEY,
      actor_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
      provider_grant_id text NOT NULL,
      scopes text[] NOT NULL,
      allowed_merchant_ids uuid[] NOT NULL DEFAULT '{}',
      allow_create_store boolean NOT NULL DEFAULT false,
      grant_version bigint NOT NULL DEFAULT 1,
      status text NOT NULL DEFAULT 'active',
      revoked_at timestamptz,
      expires_at timestamptz NOT NULL
    );
    GRANT SELECT, UPDATE ON builder_authorization.connections TO authenticated;
    ALTER TABLE builder_authorization.connections ENABLE ROW LEVEL SECURITY;
    ALTER TABLE builder_authorization.connections FORCE ROW LEVEL SECURITY;
    CREATE POLICY connections_owner_all ON builder_authorization.connections
      FOR ALL TO authenticated
      USING (actor_user_id = auth.uid())
      WITH CHECK (actor_user_id = auth.uid());
    CREATE OR REPLACE FUNCTION public.builder_lock_connection(
      p_connection uuid, p_version bigint, p_merchant uuid, p_create boolean DEFAULT false
    ) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
    DECLARE c builder_authorization.connections%ROWTYPE;
    BEGIN
      SELECT * INTO c FROM builder_authorization.connections
      WHERE id = p_connection AND actor_user_id = auth.uid() FOR UPDATE;
      IF NOT FOUND OR c.status <> 'active' OR c.revoked_at IS NOT NULL
         OR c.expires_at <= clock_timestamp() OR c.grant_version <> p_version THEN
        RAISE EXCEPTION 'CONNECTION_REVOKED' USING ERRCODE = '42501';
      END IF;
      IF NOT 'storefront.write' = ANY(c.scopes) THEN
        RAISE EXCEPTION 'INSUFFICIENT_SCOPE' USING ERRCODE = '42501';
      END IF;
      IF NOT p_create AND (
        NOT p_merchant = ANY(c.allowed_merchant_ids)
        OR NOT EXISTS(SELECT 1 FROM public.merchants WHERE id = p_merchant AND user_id = auth.uid())
      ) THEN
        RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '42501';
      END IF;
    END $$;
    GRANT EXECUTE ON FUNCTION public.builder_lock_connection(uuid, bigint, uuid, boolean) TO authenticated;
    CREATE OR REPLACE FUNCTION public.builder_website_guard(p_merchant_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
    BEGIN
      IF NOT pg_try_advisory_xact_lock(hashtextextended('baci.website:' || p_merchant_id::text, 0)) THEN
        RAISE EXCEPTION 'website_busy' USING ERRCODE = '40001';
      END IF;
    END $$;
    GRANT EXECUTE ON FUNCTION public.builder_website_guard(uuid) TO authenticated;
    CREATE TABLE IF NOT EXISTS public.branches (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      merchant_id uuid NOT NULL REFERENCES public.merchants(id),
      active boolean DEFAULT true
    );
    ALTER TABLE public.categories
      ADD COLUMN IF NOT EXISTS display_order integer DEFAULT 0,
      ADD COLUMN IF NOT EXISTS is_active boolean DEFAULT true;
    ALTER TABLE public.merchants
      ADD COLUMN IF NOT EXISTS custom_domain text,
      ADD COLUMN IF NOT EXISTS plan_tier text DEFAULT 'pro',
      ADD COLUMN IF NOT EXISTS plan_expires_at timestamptz;
    ALTER TABLE public.products
      ADD COLUMN IF NOT EXISTS sku text,
      ADD COLUMN IF NOT EXISTS description text,
      ADD COLUMN IF NOT EXISTS meta_description text,
      ADD COLUMN IF NOT EXISTS cost_price numeric(12,2),
      ADD COLUMN IF NOT EXISTS brand text,
      ADD COLUMN IF NOT EXISTS condition text DEFAULT 'new',
      ADD COLUMN IF NOT EXISTS category text,
      ADD COLUMN IF NOT EXISTS images jsonb DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS stock integer DEFAULT 0,
      ADD COLUMN IF NOT EXISTS stock_quantity integer DEFAULT 0,
      ADD COLUMN IF NOT EXISTS parent_product_id uuid,
      ADD COLUMN IF NOT EXISTS is_parent boolean DEFAULT false,
      ADD COLUMN IF NOT EXISTS search_name_norm text GENERATED ALWAYS AS (lower(name)) STORED,
      ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now(),
      ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();
    ALTER TABLE public.product_variants
      ADD COLUMN IF NOT EXISTS sku text,
      ADD COLUMN IF NOT EXISTS attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
      ADD COLUMN IF NOT EXISTS condition text,
      ADD COLUMN IF NOT EXISTS price_override numeric(12,2),
      ADD COLUMN IF NOT EXISTS cost_price numeric(12,2),
      ADD COLUMN IF NOT EXISTS stock_quantity integer NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS images jsonb DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS primary_image text,
      ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now(),
      ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();
    ALTER TABLE public.variant_inventory
      ADD COLUMN IF NOT EXISTS id uuid DEFAULT gen_random_uuid(),
      ADD COLUMN IF NOT EXISTS branch_id uuid REFERENCES public.branches(id);
    ALTER TABLE public.experience_evidence DROP COLUMN IF EXISTS host_origin;
    CREATE OR REPLACE FUNCTION public.get_storefront_product_variants(p_product_ids uuid[])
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
        AND pv.product_id = ANY(p_product_ids) AND pv.is_inventory_anchor IS FALSE
        AND p.status = 'active' AND m.is_published IS TRUE
    $$;
    GRANT EXECUTE ON FUNCTION public.get_storefront_product_variants(uuid[]) TO anon, authenticated;
    CREATE OR REPLACE FUNCTION public.get_storefront_product_base_inventory(p_product_ids uuid[])
    RETURNS TABLE(product_id uuid, effective_policy text, available_units integer)
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
      SELECT p.id, COALESCE(p.inventory_tracking_policy, 'legacy'), 0
      FROM public.products p JOIN public.merchants m ON m.id = p.merchant_id
      WHERE COALESCE(pg_catalog.cardinality(p_product_ids), 0) BETWEEN 1 AND 500
        AND p.id = ANY(p_product_ids) AND p.status = 'active' AND m.is_published IS TRUE
    $$;
    GRANT EXECUTE ON FUNCTION public.get_storefront_product_base_inventory(uuid[]) TO anon, authenticated;
  `);

  for (const mig of [
    '20261015160000_commerce_cart_redeem_grant_expiry.sql',
    '20261105210000_commerce_cart_checkout_database_clock.sql',
    '20261024073157_experience_private_uploads.sql',
    '20261024073533_experience_job_and_draft_lifecycle.sql',
    '20261024074638_experience_private_preview.sql',
    '20261024171619_experience_owner_intents.sql',
    '20261025060500_experience_upload_manifest_validation.sql',
    '20261028162326_experience_retry_build_quota.sql',
    '20261103161500_experience_https_build_origins.sql',
    '20261103195300_experience_publish_scope_authorization.sql',
    '20261201163000_experience_products_anon_containment_and_split_generations.sql',
    '20261201163100_experience_edge_catalog_projection.sql',
    '20261201163150_experience_edge_catalog_availability_rpc.sql',
    '20261201163200_experience_edge_catalog_search_and_pdp_rpcs.sql',
    '20261202013000_experience_evidence_worker_digest.sql',
  ]) {
    await f.pool.query(readMigration(mig));
  }

  await f.pool.query(`
    GRANT EXECUTE ON FUNCTION auth.jwt(), auth.uid(), auth.role() TO anon, authenticated;
    GRANT SELECT (
      id, slug, business_name, payout_currency, is_published,
      custom_domain, premium_features, plan_tier, plan_expires_at
    ) ON public.merchants TO anon, authenticated;
    GRANT SELECT (user_id) ON public.merchants TO authenticated;
    DROP POLICY IF EXISTS milestone1_anon_merchants ON public.merchants;
    CREATE POLICY milestone1_anon_merchants ON public.merchants
      FOR SELECT TO anon, authenticated USING (is_published IS TRUE OR user_id = auth.uid());
    GRANT SELECT ON public.categories, public.product_categories TO anon, authenticated;
    DROP POLICY IF EXISTS milestone1_anon_categories ON public.categories;
    CREATE POLICY milestone1_anon_categories ON public.categories FOR SELECT TO anon, authenticated USING (is_active IS TRUE);
    DROP POLICY IF EXISTS milestone1_anon_prod_cats ON public.product_categories;
    CREATE POLICY milestone1_anon_prod_cats ON public.product_categories FOR SELECT TO anon, authenticated USING (true);
    DROP POLICY IF EXISTS milestone1_anon_products ON public.products;
    CREATE POLICY milestone1_anon_products ON public.products FOR SELECT TO anon, authenticated USING (status = 'active');
    DROP POLICY IF EXISTS milestone1_anon_variants ON public.product_variants;
    CREATE POLICY milestone1_anon_variants ON public.product_variants FOR SELECT TO anon, authenticated USING (true);
    CREATE OR REPLACE FUNCTION public.resolve_storefront_auth_merchant(p_identifier text)
    RETURNS TABLE(id uuid, slug text, business_name text, custom_domain text, is_published boolean)
    LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
      SELECT m.id, m.slug, m.business_name, m.custom_domain, m.is_published
      FROM public.merchants m
      WHERE m.is_published IS TRUE
        AND (lower(m.slug) = lower(btrim(p_identifier))
             OR lower(coalesce(m.custom_domain, '')) = lower(btrim(p_identifier))
             OR m.id::text = lower(btrim(p_identifier)))
      LIMIT 1
    $$;
    GRANT EXECUTE ON FUNCTION public.resolve_storefront_auth_merchant(text) TO anon, authenticated;
  `);

  const actorB = randomUUID();
  const sessionB = randomUUID();
  const connectionA = randomUUID();
  const connectionB = randomUUID();
  await f.pool.query('INSERT INTO auth.users VALUES ($1)', [actorB]);
  await f.pool.query('INSERT INTO auth.sessions VALUES ($1, $2, NULL)', [
    sessionB,
    actorB,
  ]);

  await f.pool.query(
    `UPDATE public.merchants
     SET slug = 'orbit-gadgets',
         business_name = 'Orbit Gadgets',
         custom_domain = 'shop.orbitgadgets.example',
         premium_features = '["edge_anonymous_cart","shared_cart"]'::jsonb
     WHERE id = $1`,
    [seeded.merchant]
  );
  await f.pool.query(
    `INSERT INTO public.merchants (id, user_id, slug, business_name, is_published, payout_currency, country, premium_features)
     VALUES ($1, $2, 'atelier-b', 'Atelier B', true, 'NGN', 'NG', '["edge_anonymous_cart","shared_cart"]'::jsonb)`,
    [MERCHANT_B_ID, actorB]
  );

  const productId = '33333333-3333-4333-8333-333333333333';
  await f.pool.query(
    `UPDATE public.products
     SET name = 'Orbit Pro X', slug = 'orbit-pro-x', price = 850000, cost_price = $1,
         status = 'active', has_variants = true, manage_stock = false
     WHERE id = $2`,
    [SECRET_COST_PRICE, productId]
  );
  await f.pool.query(
    'DELETE FROM public.product_variants WHERE product_id = $1',
    [productId]
  );
  await f.pool.query(
    `INSERT INTO public.product_variants (id, product_id, merchant_id, sku, attributes, price_override, stock_quantity, condition)
     VALUES
       ($1, $3, $4, 'ORB-128-SLV', '{"storage":"128GB","color":"Silver"}'::jsonb, 850000, 10, 'new'),
       ($2, $3, $4, 'ORB-256-OBS', '{"storage":"256GB","color":"Obsidian"}'::jsonb, 920000, 8, 'new')`,
    [VARIANT_SILVER_ID, VARIANT_OBSIDIAN_ID, productId, seeded.merchant]
  );

  for (const [conn, actor, merchant] of [
    [connectionA, seeded.owner, seeded.merchant],
    [connectionB, actorB, MERCHANT_B_ID],
  ] as const) {
    await f.pool.query(
      `INSERT INTO builder_authorization.connections
       (id, actor_user_id, provider_grant_id, scopes, allowed_merchant_ids, allow_create_store, expires_at)
       VALUES ($1::uuid, $2::uuid, $1::text, ARRAY['storefront.read','storefront.write','storefront.publish'], ARRAY[$3::uuid], false, clock_timestamp() + interval '1 hour')`,
      [conn, actor, merchant]
    );
  }

  return {
    ...seeded,
    actorB,
    connectionA,
    connectionB,
    productId,
    sessionB,
  };
}
