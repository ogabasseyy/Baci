-- Reduced local dependencies only. Never register or run on an existing DB.
CREATE ROLE authenticator NOINHERIT;
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE ROLE jumia_credential_loader;
CREATE SCHEMA auth;
CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
CREATE TABLE auth.users(id uuid primary key, instance_id uuid, aud text, role text, email text, encrypted_password text, email_confirmed_at timestamptz, created_at timestamptz, updated_at timestamptz, raw_app_meta_data jsonb, raw_user_meta_data jsonb);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION public.check_staff_permission(uuid,uuid,text,text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE TABLE public.merchants(id uuid primary key, user_id uuid, email text, business_name text, slug text, plan_tier text, plan_expires_at timestamptz, premium_features jsonb);
CREATE TABLE public.categories(id uuid primary key, merchant_id uuid, name text, slug text, is_active boolean);
CREATE TABLE public.products(id uuid primary key, merchant_id uuid, name text, description text, price numeric, status text, sku text, stock integer, stock_quantity integer, manage_stock boolean, has_variants boolean, category text, category_id uuid, images jsonb, variant_model text, updated_at timestamptz default now(), inventory_tracking_policy text, inventory_anchor_variant_id uuid, condition text, weight_value numeric, weight_unit text, color text);
CREATE TABLE public.product_variants(id uuid primary key, product_id uuid references public.products(id) on delete cascade, merchant_id uuid, attributes jsonb, sku text, price_override numeric, stock_quantity integer, inventory_tracking_policy text, condition text, updated_at timestamptz default now(), created_at timestamptz default now(), is_inventory_anchor boolean default false, primary_image text, images jsonb);
CREATE TABLE public.product_categories(product_id uuid,category_id uuid);
CREATE TABLE public.product_feed_images(id uuid, merchant_id uuid, product_id uuid, variant_id uuid, status text, verified_url text, verified_format text, is_primary boolean, position integer, verified_at timestamptz, updated_at timestamptz);
CREATE TABLE public.marketplace_integrations(id uuid primary key, merchant_id uuid, platform text, shop_id text, marketplace_key text, country_code text, is_active boolean);
GRANT USAGE ON SCHEMA auth, extensions TO authenticated;
GRANT SELECT ON public.merchants TO authenticated;

ALTER TABLE public.marketplace_integrations ADD connection_method text, ADD jumia_authorization_id uuid;
CREATE TABLE public.jumia_authorizations(id uuid PRIMARY KEY,merchant_id uuid,client_key_hash text,
  credential_ciphertext text,token_expires_at timestamptz);
CREATE TABLE public.jumia_product_mappings(jumia_shop_id text,jumia_seller_sku text,jumia_sku text);
