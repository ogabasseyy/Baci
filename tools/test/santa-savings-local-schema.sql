-- Minimal dependency tables for the real goal-creation RPC and the Santa migration.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
  'SELECT nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid';
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS
  'SELECT nullif(current_setting(''request.jwt.claim.role'', true), '''')';
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE TABLE public.merchants (id uuid PRIMARY KEY, slug text, business_name text, is_published boolean NOT NULL DEFAULT true);
CREATE TABLE public.customers (id uuid PRIMARY KEY, merchant_id uuid, user_id uuid);
CREATE TABLE public.products (id uuid PRIMARY KEY, merchant_id uuid, name text, status text, price numeric);
CREATE TABLE public.product_variants (
  id uuid PRIMARY KEY, merchant_id uuid, product_id uuid, price_override numeric,
  is_inventory_anchor boolean, attributes jsonb, sku text
);
-- Mimic the public variant lookup's exclusion of internal inventory anchors.
CREATE FUNCTION public.get_storefront_product_variants(uuid[])
RETURNS TABLE(id uuid, price_override numeric, attributes jsonb, sku text) LANGUAGE sql STABLE AS
  'SELECT v.id, v.price_override, v.attributes, v.sku FROM public.product_variants v WHERE v.product_id=ANY($1) AND v.is_inventory_anchor IS NOT TRUE';
CREATE TABLE public.merchant_feature_settings (
  merchant_id uuid PRIMARY KEY, customer_device_savings_enabled boolean,
  customer_device_savings_auto_debit_enabled boolean
);
CREATE TABLE public.customer_savings_goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  product_id uuid NOT NULL, variant_id uuid, title text, product_snapshot jsonb, target_amount numeric(12,2) NOT NULL,
  current_amount numeric(12,2) NOT NULL DEFAULT 0, initial_contribution_amount numeric(12,2) NOT NULL DEFAULT 0,
  contribution_amount numeric(12,2), contribution_frequency text NOT NULL, preferred_debit_time time,
  start_date date NOT NULL, maturity_date date NOT NULL, source_mode text NOT NULL, saved_payment_method_id uuid,
  status text NOT NULL DEFAULT 'active', terms_accepted_at timestamptz, non_withdrawable_accepted_at timestamptz,
  completed_at timestamptz, updated_at timestamptz,
  auto_debit_authorized_at timestamptz, early_end_fee_accepted_at timestamptz, break_fee_percent numeric,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb, created_at timestamptz NOT NULL DEFAULT now(),
  goal_idempotency_key text, goal_request_fingerprint text,
  UNIQUE(merchant_id, customer_id, goal_idempotency_key)
);
CREATE TABLE public.customer_saved_payment_methods (
  id uuid PRIMARY KEY, merchant_id uuid, customer_id uuid, provider text, is_active boolean, reusable boolean
);
CREATE TABLE public.customer_wallets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), merchant_id uuid, customer_id uuid,
  available_balance numeric, updated_at timestamptz
);
CREATE TABLE public.customer_wallet_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), wallet_id uuid, customer_id uuid, merchant_id uuid,
  type text, amount numeric, balance_after numeric, source_type text, source_id uuid, status text, description text, metadata jsonb
);
CREATE TABLE public.transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), merchant_id uuid, order_id uuid, gateway text, transaction_type text,
  amount numeric, currency text, description text, platform_fee numeric, merchant_amount numeric,
  status text, gateway_reference text, gateway_response jsonb, metadata jsonb, updated_at timestamptz,
  UNIQUE (gateway, gateway_reference)
);
CREATE TABLE public.customer_savings_contributions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), goal_id uuid, merchant_id uuid, customer_id uuid, wallet_transaction_id uuid,
  transaction_id uuid, amount numeric, source_type text, status text, processed_at timestamptz,
  failed_at timestamptz, failure_reason text, idempotency_key text, metadata jsonb, updated_at timestamptz, scheduled_for timestamptz,
  UNIQUE (merchant_id, idempotency_key)
);
GRANT ALL ON public.transactions, public.customer_savings_contributions, public.customer_savings_goals TO service_role;
GRANT SELECT ON public.customer_saved_payment_methods TO service_role;
GRANT ALL ON public.customer_wallet_transactions TO service_role;
CREATE TABLE public.reconciliation_review (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), issue_type text, merchant_id uuid, txn_id uuid,
  paystack_ref text, reason text, metadata jsonb, resolved_at timestamptz, resolution_notes text
);
CREATE UNIQUE INDEX reconciliation_review_open_test_idx
  ON public.reconciliation_review (issue_type, txn_id) WHERE resolved_at IS NULL;
GRANT ALL ON public.reconciliation_review TO service_role;
CREATE TABLE public.customer_savings_events (goal_id uuid, merchant_id uuid, customer_id uuid, event_type text, actor_type text, metadata jsonb);
