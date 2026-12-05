-- Only loaded in the disposable partner API database.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS billing_company_name text,
  ADD COLUMN IF NOT EXISTS purchase_order_reference text,
  ADD COLUMN IF NOT EXISTS payment_due_date date,
  ADD COLUMN IF NOT EXISTS is_credit_order boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS credit_notes text,
  ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS paid_at timestamptz,
  ADD COLUMN IF NOT EXISTS wallet_amount_used numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS recorded_by_user_id uuid;

ALTER TABLE public.transactions
  ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS platform_fee numeric,
  ADD COLUMN IF NOT EXISTS merchant_amount numeric,
  ADD COLUMN IF NOT EXISTS gateway_response jsonb,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz;

CREATE TABLE public.payment_side_effects (
  order_id uuid, transaction_id uuid, step text, status text, claimed_by text,
  error text, result jsonb, PRIMARY KEY (order_id, step)
);
CREATE TABLE public.customer_savings_redemptions (
  order_id uuid, merchant_id uuid, amount numeric, metadata jsonb
);
CREATE TABLE public.reconciliation_review (
  issue_type text, txn_id uuid, paystack_ref text, order_id uuid, reason text,
  candidates jsonb, metadata jsonb, resolved_at timestamptz, resolution_notes text
);
CREATE TABLE public.oxygen_workflows (order_id uuid PRIMARY KEY);
CREATE TABLE public.customer_wallet_payment_accounts (
  id uuid, merchant_id uuid, customer_id uuid, provider text,
  provider_customer_code text, provider_subaccount_code text, provider_account_id text,
  account_number text, account_name text, bank_name text, bank_slug text,
  currency text, status text, metadata jsonb, consented_at timestamptz
);
CREATE TABLE public.customer_wallet_transactions (
  source_id uuid, merchant_id uuid, source_type text, type text, status text, amount numeric
);
CREATE TABLE private.paid_order_amendments (order_id uuid);
CREATE TABLE private.paid_order_amendment_config (merchant_id uuid);
CREATE TABLE public.order_payment_accounts (
  order_id uuid REFERENCES public.orders(id), provider text, account_number text,
  payable_amount numeric, assignment_customer_email text,
  assignment_customer_email_source text, created_at timestamptz DEFAULT now(),
  assigned_at timestamptz DEFAULT now(), expires_at timestamptz,
  account_name text, bank_name text, UNIQUE (order_id, provider, account_number)
);
-- The provider settlement ledger is outside the disposable checkout fixture.
CREATE TABLE public.fixture_invoice_settlements (reference text PRIMARY KEY);
CREATE FUNCTION public.record_merchant_settlement_gigl_v1(
  p_merchant_id uuid, p_source_type text, p_source_id uuid, p_gateway text,
  p_gateway_reference text, p_gross_amount numeric, p_gateway_fee numeric,
  p_platform_fee numeric, p_description text, p_metadata jsonb
) RETURNS uuid LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.fixture_invoice_settlements VALUES (p_gateway_reference);
  RETURN p_source_id;
END $$;

GRANT SELECT ON public.merchants, public.orders TO authenticated;
GRANT UPDATE (is_credit_order, credit_notes, shipping_status, updated_at)
  ON public.orders TO authenticated;
GRANT INSERT, SELECT, UPDATE ON public.order_payment_accounts TO authenticated;
GRANT SELECT ON public.customer_wallet_payment_accounts TO service_role;
GRANT SELECT ON public.order_payment_accounts, public.orders, public.transactions TO service_role;
GRANT UPDATE ON public.orders TO service_role;
GRANT SELECT, UPDATE ON public.reconciliation_review TO service_role;
GRANT SELECT ON public.oxygen_workflows TO service_role;
GRANT USAGE ON SCHEMA private TO service_role;

INSERT INTO public.merchants (
  id, email, business_name, slug, is_published, payout_currency, vat_registration_status
) VALUES (
  '6b5cb8a4-5575-456c-b936-8cdfae30db74', 'merchant@example.invalid',
  'CrossRem QA Merchant', 'partner-credit-fixture', true, 'NGN', 'registered'
);
INSERT INTO public.products (
  id, merchant_id, name, price, stock_quantity, manage_stock, status,
  condition, has_condition_offers, has_variants, vat_category_code, vat_rate
) VALUES (
  '7a100000-0000-4000-8000-000000000061', '6b5cb8a4-5575-456c-b936-8cdfae30db74',
  'Fixture credit phone', 100, 10, true, 'active', 'new', false, false, 'S', 7.5
);
INSERT INTO public.merchant_wallets VALUES ('6b5cb8a4-5575-456c-b936-8cdfae30db74', 3000);
