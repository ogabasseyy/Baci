-- Native PostgreSQL fixture for Merchant Agent Phase 1 security, atomicity,
-- and two-session concurrency tests. Loads minimal schema tables and helper
-- stubs so real origin/main RPC migrations and 20261130070000 load verbatim.

CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;

CREATE SCHEMA private;
CREATE SCHEMA auth;
CREATE SCHEMA extensions;

CREATE EXTENSION pgcrypto WITH SCHEMA extensions;

CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
$$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT auth.jwt()->>'role'
$$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(auth.jwt()->>'sub', '')::uuid
$$;

CREATE TABLE public.merchants (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  slug text NOT NULL,
  business_name text NOT NULL DEFAULT 'Pilot Store',
  is_published boolean NOT NULL DEFAULT false,
  country text DEFAULT 'NG'
);

CREATE TABLE public.merchant_slug_aliases (
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  old_slug text NOT NULL
);

CREATE TABLE public.domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  domain text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  verified_at timestamptz
);

CREATE TABLE public.staff_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  role text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  permissions jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE public.branches (
  id uuid PRIMARY KEY,
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  name text NOT NULL,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE public.customers (
  id uuid PRIMARY KEY,
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  full_name text,
  email text,
  phone text
);

CREATE TABLE public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text,
  price numeric(12,2) NOT NULL DEFAULT 0,
  compare_at_price numeric(12,2),
  cost_price numeric(12,2),
  stock integer DEFAULT 0,
  stock_quantity integer DEFAULT 0,
  sku text,
  slug text,
  images jsonb DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'active',
  category text,
  category_id uuid,
  brand text,
  brand_id uuid,
  fulfillment_details jsonb DEFAULT '[]'::jsonb,
  color text,
  condition text DEFAULT 'new',
  variant_attributes jsonb DEFAULT '{}'::jsonb,
  has_variants boolean DEFAULT false,
  manage_stock boolean DEFAULT true,
  low_stock_threshold integer DEFAULT 5,
  variant_model text DEFAULT 'legacy',
  migration_status text DEFAULT 'pending',
  default_variant_id uuid,
  available_conditions text[],
  min_variant_price numeric(12,2),
  max_variant_price numeric(12,2),
  inventory_tracking_policy text DEFAULT 'off',
  inventory_anchor_variant_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.product_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  attributes jsonb DEFAULT '{}'::jsonb,
  condition text,
  cost_price numeric(12,2),
  images jsonb DEFAULT '[]'::jsonb,
  price_override numeric(12,2),
  primary_image text,
  sku text,
  stock_quantity integer DEFAULT 0,
  is_inventory_anchor boolean NOT NULL DEFAULT false,
  inventory_tracking_policy text DEFAULT 'inherit',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.product_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE
);

CREATE TABLE public.variant_inventory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  variant_id uuid NOT NULL REFERENCES public.product_variants(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES public.branches(id),
  identifier_type text NOT NULL DEFAULT 'imei',
  identifier_value text NOT NULL,
  status text NOT NULL DEFAULT 'available',
  source text NOT NULL DEFAULT 'merchant_stock',
  notes text,
  order_id uuid,
  order_item_id uuid,
  sold_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (merchant_id, identifier_value)
);

CREATE TABLE public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  branch_id uuid REFERENCES public.branches(id),
  customer_id uuid REFERENCES public.customers(id),
  customer_name text,
  customer_email text,
  customer_phone text,
  order_number text NOT NULL,
  subtotal numeric(12,2) NOT NULL DEFAULT 0,
  discount_amount numeric(12,2) NOT NULL DEFAULT 0,
  shipping_fee numeric(12,2) NOT NULL DEFAULT 0,
  tax_amount numeric(12,2) NOT NULL DEFAULT 0,
  total numeric(12,2) NOT NULL DEFAULT 0,
  amount_paid numeric(12,2) NOT NULL DEFAULT 0,
  wallet_amount_used numeric(12,2) NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'NGN',
  payment_status text NOT NULL DEFAULT 'unpaid',
  payment_method text,
  shipping_status text NOT NULL DEFAULT 'pending',
  shipping_address jsonb DEFAULT '{}'::jsonb,
  shipping_provider text,
  tracking_number text,
  fulfillment_type text,
  self_fulfillment_data jsonb,
  selected_quote_id uuid,
  shipping_funding_source text,
  shipping_provider_cost numeric(12,2),
  shipping_platform_margin numeric(12,2),
  shipping_pricing_version text,
  shipping_platform_retained_amount numeric(12,2) DEFAULT 0,
  shipment_booking_lock_token uuid,
  shipment_booking_started_at timestamptz,
  is_credit_order boolean NOT NULL DEFAULT false,
  source text DEFAULT 'physical',
  notes text,
  recorded_by_user_id uuid,
  cancelled_at timestamptz,
  cancellation_reason text,
  cancelled_by text,
  cancellation_refund_mode text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id uuid REFERENCES public.products(id),
  variant_id uuid REFERENCES public.product_variants(id),
  variant_name text,
  variant_attributes jsonb DEFAULT '{}'::jsonb,
  name text NOT NULL,
  quantity integer NOT NULL,
  price numeric(12,2) NOT NULL,
  condition text,
  item_description text,
  product_match_status text NOT NULL DEFAULT 'unreviewed'
);

CREATE TABLE public.order_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email', 'sms', 'whatsapp')),
  payment_link text,
  sent_at timestamptz DEFAULT now()
);

CREATE TABLE public.order_payment_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  expires_at timestamptz
);

CREATE TABLE public.order_wallet_funding_intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending',
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE public.order_audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL,
  order_id uuid NOT NULL,
  actor_user_id uuid,
  action text NOT NULL,
  change_category text NOT NULL,
  changed_fields text[],
  before_snapshot jsonb,
  after_snapshot jsonb,
  metadata jsonb
);

CREATE TABLE public.order_cancellation_side_effects (
  order_id uuid NOT NULL,
  merchant_id uuid NOT NULL,
  step text NOT NULL,
  status text NOT NULL,
  claim_token uuid,
  attempts integer NOT NULL DEFAULT 0,
  PRIMARY KEY (order_id, step)
);

CREATE TABLE public.transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL,
  order_id uuid,
  transaction_type text NOT NULL,
  amount numeric(12,2) NOT NULL,
  currency text NOT NULL DEFAULT 'NGN',
  status text NOT NULL DEFAULT 'completed',
  gateway text,
  gateway_reference text,
  description text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.merchant_wallets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL UNIQUE REFERENCES public.merchants(id) ON DELETE CASCADE,
  available_balance numeric(12,2) NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.wallet_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id uuid NOT NULL REFERENCES public.merchant_wallets(id) ON DELETE CASCADE,
  merchant_id uuid NOT NULL,
  type text NOT NULL,
  amount numeric(12,2) NOT NULL,
  balance_after numeric(12,2) NOT NULL,
  source_type text,
  source_id uuid,
  description text,
  status text NOT NULL DEFAULT 'completed',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.merchant_shipping_charges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  shipment_id uuid,
  funding_source text NOT NULL DEFAULT 'merchant_wallet',
  charged_amount numeric(12,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'reserved',
  refund_transaction_id uuid REFERENCES public.wallet_transactions(id),
  failure_code text,
  refunded_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.cache_invalidation_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id) ON DELETE CASCADE,
  target_kind text NOT NULL,
  target_id text NOT NULL,
  related_identifiers text[] NOT NULL DEFAULT '{}',
  product_slugs text[] NOT NULL DEFAULT '{}',
  generation bigint NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (merchant_id, target_kind, target_id)
);

-- Minimal dependency helpers needed by real origin/main RPCs loaded by runner
CREATE FUNCTION public.get_staff_permissions(p_staff_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT sm.permissions FROM public.staff_members AS sm WHERE sm.id = p_staff_id
$$;

CREATE FUNCTION public.has_merchant_access(p_merchant_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.merchants AS m
    WHERE m.id = p_merchant_id AND m.user_id = (SELECT auth.uid())
  ) OR EXISTS (
    SELECT 1 FROM public.staff_members AS sm
    WHERE sm.merchant_id = p_merchant_id
      AND sm.user_id = (SELECT auth.uid())
      AND sm.status = 'active'
  )
$$;

CREATE FUNCTION private.order_settled_gigl_retained_amount(p_order_id uuid, p_merchant_id uuid)
RETURNS numeric LANGUAGE sql STABLE AS $$ SELECT 0::numeric $$;

CREATE FUNCTION private.merchant_cancel_payment_in_flight(p_order_id uuid, p_merchant_id uuid)
RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;

CREATE FUNCTION private.paid_order_amendment_cancel_funding_matches(p_order_id uuid, p_total numeric, p_paid numeric)
RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;

CREATE FUNCTION private.transition_verified_abandoned_captures_for_cancel(p_order_id uuid, p_merchant_id uuid)
RETURNS void LANGUAGE sql AS $$ SELECT NULL::void $$;

CREATE FUNCTION public.reverse_wallet_redemption(p_order_id uuid, p_reason text, p_merchant_id uuid)
RETURNS TABLE(reversed_amount numeric) LANGUAGE sql AS $$ SELECT 0::numeric $$;

CREATE FUNCTION public.reverse_savings_redemption_for_order(p_order_id uuid, p_merchant_id uuid, p_actor uuid, p_reason text)
RETURNS numeric LANGUAGE sql AS $$ SELECT 0::numeric $$;

CREATE FUNCTION private.restock_order_items(p_order_id uuid)
RETURNS void LANGUAGE sql AS $$ SELECT NULL::void $$;

CREATE FUNCTION private.release_order_inventory_units(p_merchant_id uuid, p_order_id uuid, p_target_status text)
RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_object('releasedCount', 0) $$;

CREATE FUNCTION public.normalized_gateway_name_v1(p_gateway text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT upper(COALESCE(p_gateway, '')) $$;

CREATE FUNCTION private.enforce_mobile_admin_product_limit(p_merchant_id uuid, p_product_id uuid)
RETURNS void LANGUAGE sql AS $$ SELECT NULL::void $$;

CREATE FUNCTION public.condition_rank(p_condition text)
RETURNS integer LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE COALESCE(lower(p_condition), 'new') WHEN 'new' THEN 0 ELSE 1 END
$$;

CREATE FUNCTION public.sync_product_variants_for_product(p_product_id uuid, p_merchant_id uuid, p_variants jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN COALESCE(pg_catalog.jsonb_array_length(p_variants), 0);
END;
$$;

CREATE FUNCTION private.ensure_product_inventory_anchor_variant(p_merchant_id uuid, p_product_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_anchor_id uuid;
BEGIN
  SELECT inventory_anchor_variant_id INTO v_anchor_id
  FROM public.products
  WHERE id = p_product_id AND merchant_id = p_merchant_id;

  IF v_anchor_id IS NULL THEN
    INSERT INTO public.product_variants (product_id, merchant_id, is_inventory_anchor, inventory_tracking_policy)
    VALUES (p_product_id, p_merchant_id, true, 'inherit')
    RETURNING id INTO v_anchor_id;

    UPDATE public.products
    SET inventory_anchor_variant_id = v_anchor_id, updated_at = pg_catalog.now()
    WHERE id = p_product_id AND merchant_id = p_merchant_id;
  END IF;
END;
$$;

CREATE FUNCTION private.sync_serialized_stock(p_merchant_id uuid, p_product_id uuid)
RETURNS void LANGUAGE sql AS $$ SELECT NULL::void $$;

CREATE FUNCTION private.record_variant_inventory_event(
  uuid, uuid, uuid, uuid, text, text, text, uuid, uuid, uuid, uuid, text, jsonb
) RETURNS void LANGUAGE sql AS $$ SELECT NULL::void $$;

-- Seed deterministic merchants, staff, branches, customers, products, inventory, orders
INSERT INTO public.merchants (id, user_id, slug, business_name, is_published) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 'pilot-store', 'Pilot Store (Unpublished)', false),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '11111111-1111-4111-8111-111111111111', 'non-pilot-store', 'Non-Pilot Store', true),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '99999999-9999-4999-8999-999999999999', 'foreign-store', 'Foreign Store', true);

INSERT INTO public.merchant_wallets (merchant_id, available_balance) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 10000.00);

INSERT INTO public.staff_members (id, merchant_id, user_id, role, status, permissions) VALUES
  ('55555555-5555-4555-8555-555555555551', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-2222-4222-8222-222222222222', 'blog_manager', 'active', '{"marketing":{"view":true}}'::jsonb),
  ('55555555-5555-4555-8555-555555555552', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '33333333-3333-4333-8333-333333333333', 'sales_rep', 'active', '{"orders":{"view":true,"edit":true,"create":true},"products":{"view":true,"manage_inventory":true}}'::jsonb);

INSERT INTO public.branches (id, merchant_id, name, active) VALUES
  ('d1111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Ikeja Branch A', true),
  ('d2222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Lekki Branch B', true),
  ('d9999999-9999-4999-8999-999999999999', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'Foreign Branch', true);

INSERT INTO public.customers (id, merchant_id, full_name, email, phone) VALUES
  ('e1111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Ada Obi', 'ada@example.test', '+2348011111111'),
  ('e9999999-9999-4999-8999-999999999999', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'Foreign Buyer', 'foreign@example.test', '+2348099999999');

INSERT INTO public.products (
  id, merchant_id, name, slug, status, price, stock, stock_quantity,
  manage_stock, has_variants, variant_model, inventory_tracking_policy, inventory_anchor_variant_id
) VALUES
  ('f1111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Simple Count Charger', 'simple-count-charger', 'draft', 25000.00, 12, 12, true, false, 'legacy', 'off', NULL),
  ('f2222222-2222-4222-8222-222222222222', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Unmanaged Service Fee', 'unmanaged-service-fee', 'active', 15000.00, 0, 0, false, false, 'legacy', 'off', NULL),
  ('f3333333-3333-4333-8333-333333333333', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Hidden Anchor Serialized Phone', 'hidden-anchor-serialized-phone', 'active', 450000.00, 10, 10, true, false, 'legacy', 'off', 'a3333333-3333-4333-8333-333333333333'),
  ('f4444444-4444-4444-8444-444444444444', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Legacy Variant Shirt', 'legacy-variant-shirt', 'active', 18000.00, 7, 7, true, true, 'legacy', 'off', NULL),
  ('f5555555-5555-4555-8555-555555555555', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'SKU Matrix Laptop', 'sku-matrix-laptop', 'active', 850000.00, 4, 4, true, true, 'sku_matrix', 'off', NULL),
  ('f9999999-9999-4999-8999-999999999999', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'Foreign Product', 'foreign-product', 'active', 5000.00, 5, 5, true, false, 'legacy', 'off', NULL);

INSERT INTO public.product_variants (
  id, product_id, merchant_id, price_override, stock_quantity, is_inventory_anchor, inventory_tracking_policy
) VALUES
  ('a3333333-3333-4333-8333-333333333333', 'f3333333-3333-4333-8333-333333333333', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', NULL, 0, true, 'serialized_strict'),
  ('a4444444-4444-4444-8444-444444444444', 'f4444444-4444-4444-8444-444444444444', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 18500.00, 7, false, 'inherit'),
  ('a5555555-5555-4555-8555-555555555555', 'f5555555-5555-4555-8555-555555555555', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 850000.00, 4, false, 'inherit');

-- 3 units in Branch A, 2 units in Branch B for hidden-anchor serialized simple product
INSERT INTO public.variant_inventory (merchant_id, variant_id, branch_id, identifier_type, identifier_value, status) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'a3333333-3333-4333-8333-333333333333', 'd1111111-1111-4111-8111-111111111111', 'imei', '111111111111111', 'available'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'a3333333-3333-4333-8333-333333333333', 'd1111111-1111-4111-8111-111111111111', 'imei', '111111111111112', 'available'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'a3333333-3333-4333-8333-333333333333', 'd1111111-1111-4111-8111-111111111111', 'imei', '111111111111113', 'available'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'a3333333-3333-4333-8333-333333333333', 'd2222222-2222-4222-8222-222222222222', 'imei', '222222222222221', 'available'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'a3333333-3333-4333-8333-333333333333', 'd2222222-2222-4222-8222-222222222222', 'imei', '222222222222222', 'available'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'a3333333-3333-4333-8333-333333333333', 'd1111111-1111-4111-8111-111111111111', 'imei', '333333333333333', 'sold');

INSERT INTO public.orders (
  id, merchant_id, branch_id, customer_id, customer_name, customer_email, customer_phone,
  order_number, subtotal, total, amount_paid, payment_status, shipping_status, cancelled_at
) VALUES
  ('10000001-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'd1111111-1111-4111-8111-111111111111', 'e1111111-1111-4111-8111-111111111111', 'Ada Obi', 'ada@example.test', '+2348011111111', 'ORD-PILOT-001', 50000, 50000, 50000, 'paid', 'pending', NULL),
  ('10000002-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'd1111111-1111-4111-8111-111111111111', 'e1111111-1111-4111-8111-111111111111', 'Ada Obi', 'ada@example.test', '+2348011111111', 'ORD-PILOT-002', 30000, 30000, 30000, 'paid', 'cancelled', now()),
  ('10000003-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'd1111111-1111-4111-8111-111111111111', 'e1111111-1111-4111-8111-111111111111', 'Ada Obi', 'buyer@example.test', '+2348011111111', 'ORD-PILOT-003', 80000, 80000, 0, 'unpaid', 'pending', NULL),
  ('10000004-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'd2222222-2222-4222-8222-222222222222', 'e1111111-1111-4111-8111-111111111111', 'Ada Obi', 'buyer2@example.test', '+2348011111111', 'ORD-PILOT-004', 95000, 95000, 0, 'unpaid', 'pending', NULL),
  ('10000005-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'd1111111-1111-4111-8111-111111111111', 'e1111111-1111-4111-8111-111111111111', 'Ada Obi', 'cancelrace@example.test', '+2348011111111', 'ORD-RACE-CANCEL', 40000, 40000, 40000, 'paid', 'pending', NULL),
  ('10000006-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'd1111111-1111-4111-8111-111111111111', 'e1111111-1111-4111-8111-111111111111', 'Ada Obi', 'fulfillrace@example.test', '+2348011111111', 'ORD-RACE-FULFILL', 40000, 40000, 40000, 'paid', 'pending', NULL),
  ('10000007-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'd1111111-1111-4111-8111-111111111111', 'e1111111-1111-4111-8111-111111111111', 'Ada Obi', 'payrace@example.test', '+2348011111111', 'ORD-RACE-PAY', 60000, 60000, 0, 'unpaid', 'pending', NULL);

INSERT INTO public.merchant_shipping_charges (merchant_id, order_id, funding_source, charged_amount, status) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '10000001-1111-4111-8111-111111111111', 'merchant_wallet', 4500.00, 'reserved'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '10000006-1111-4111-8111-111111111111', 'merchant_wallet', 2500.00, 'reserved');

GRANT USAGE ON SCHEMA public, auth TO authenticated, anon;
GRANT USAGE ON SCHEMA private TO authenticated, anon, service_role;
GRANT SELECT ON public.orders, public.products, public.product_variants TO authenticated;
