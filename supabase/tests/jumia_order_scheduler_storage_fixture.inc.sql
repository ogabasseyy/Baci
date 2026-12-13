-- Minimal socket-only schema; the contract file also runs under full migration replay.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE ROLE authenticator NOINHERIT;
CREATE ROLE jumia_preflight_worker;
CREATE ROLE jumia_preflight_credential_reader;
CREATE ROLE jumia_preflight_proof_writer;
CREATE ROLE jumia_quota_reserver;
CREATE ROLE jumia_credential_loader;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid primary key,instance_id uuid,aud text,role text,email text,created_at timestamptz,
  updated_at timestamptz,raw_app_meta_data jsonb,raw_user_meta_data jsonb);
CREATE TABLE public.merchants(id uuid primary key,user_id uuid,email text,business_name text,slug text,plan_tier text,premium_features jsonb);
CREATE SCHEMA private;
CREATE FUNCTION private.merchant_has_marketplace_sync_v1(uuid,timestamptz) RETURNS boolean LANGUAGE sql AS
  'SELECT EXISTS (SELECT FROM public.merchants WHERE id=$1 AND plan_tier=''pro'')';
CREATE TABLE public.jumia_authorizations(id uuid primary key,merchant_id uuid,client_key_hash text,credential_ciphertext text,
  token_expires_at timestamptz,rotation_version bigint);
CREATE TABLE public.marketplace_integrations(id uuid primary key,merchant_id uuid REFERENCES public.merchants(id),platform text,shop_id text,
  marketplace_key text,country_code text,is_active boolean,connection_method text,jumia_authorization_id uuid,
  last_sync_at timestamptz,sync_error text,sync_config jsonb NOT NULL DEFAULT '{"orders":true}');
CREATE TABLE public.orders(id uuid primary key,merchant_id uuid,order_number text,total numeric,external_source text,
  external_id text,import_metadata jsonb);
CREATE TABLE public.jumia_orders(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),merchant_id uuid NOT NULL,
  jumia_order_id text UNIQUE NOT NULL,jumia_order_number text,jumia_shop_id text NOT NULL,marketplace_key text NOT NULL,
  status text NOT NULL,customer_name text,customer_phone text,shipping_address jsonb,items jsonb NOT NULL,
  total_amount numeric(12,2),currency text NOT NULL,created_at_jumia timestamptz,baci_order_id uuid,notification_sent boolean NOT NULL DEFAULT false);
ALTER DEFAULT PRIVILEGES GRANT ALL ON TABLES TO anon,authenticated,service_role;
ALTER DEFAULT PRIVILEGES GRANT ALL ON FUNCTIONS TO anon,authenticated,service_role;
