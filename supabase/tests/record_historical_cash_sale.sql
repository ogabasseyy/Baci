\set ON_ERROR_STOP on
-- Run only in a disposable database; validates the routine with minimal table fixtures.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS
  $$ SELECT nullif(current_setting('test.actor', true), '')::uuid $$;
CREATE TABLE public.merchants (id uuid PRIMARY KEY, user_id uuid, vat_registration_status text);
CREATE TABLE public.customers (id uuid PRIMARY KEY, merchant_id uuid, full_name text, email text, deleted_at timestamptz);
CREATE TABLE public.orders (
  id uuid PRIMARY KEY, merchant_id uuid, customer_id uuid, customer_name text, customer_email text,
  order_number text DEFAULT 'TEST-ORDER', source text, payment_method text, payment_status text, shipping_status text,
  currency text, subtotal numeric, tax_amount numeric, total numeric, amount_paid numeric,
  tax_basis text, shipping_fee numeric, discount_amount numeric, created_at timestamptz, transaction_date timestamptz,
  imported_at timestamptz, import_metadata jsonb, notes text, recorded_by_user_id uuid,
  manual_document_notification_eligible boolean, invoice_issue_date date, tax_point_date date,
  invoice_issue_date_generated boolean, tax_point_date_generated boolean
);
CREATE TABLE public.order_items (
  order_id uuid REFERENCES public.orders, product_id uuid, name text, quantity int,
  price numeric, product_match_status text, vat_rate numeric, vat_category_code text, created_at timestamptz
);
CREATE FUNCTION public.manual_order_timezone(uuid) RETURNS text LANGUAGE sql AS $$ SELECT 'Africa/Lagos' $$;
\ir ../migrations/20261218072859_record_historical_cash_sale.sql
INSERT INTO merchants VALUES ('11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','registered');
INSERT INTO customers VALUES ('33333333-3333-4333-8333-333333333333','11111111-1111-4111-8111-111111111111','Sample Buyer',NULL,NULL);
GRANT USAGE ON SCHEMA auth TO authenticated;
GRANT SELECT ON public.merchants, public.customers TO authenticated;
GRANT SELECT, INSERT ON public.orders, public.order_items TO authenticated;
SET ROLE authenticated;
DO $test$
DECLARE
  m uuid := '11111111-1111-4111-8111-111111111111';
  c uuid := '33333333-3333-4333-8333-333333333333';
  k uuid := '44444444-4444-4444-8444-444444444444';
  d date := '2026-07-26';
  mismatched_customer uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  o record;
  i record;
BEGIN
  BEGIN
    PERFORM public.record_historical_cash_sale(m,c,k,d,'Sample item',107.50,7.50);
    RAISE EXCEPTION 'missing authorization check';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('test.actor','22222222-2222-4222-8222-222222222222',true);
  BEGIN
    PERFORM public.record_historical_cash_sale(m,mismatched_customer,k,d,'Sample item',107.50,7.50);
    RAISE EXCEPTION 'unknown customer accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  PERFORM public.record_historical_cash_sale(m,c,k,d,'Sample item',107.50,7.50);
  PERFORM public.record_historical_cash_sale(m,c,k,d,'Sample item',107.50,7.50);
  BEGIN
    PERFORM public.record_historical_cash_sale(m,c,k,d,'Sample item',110,7.50);
    RAISE EXCEPTION 'changed replay accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM orders WHERE created_at::date = CURRENT_DATE)
     OR NOT EXISTS (SELECT 1 FROM orders WHERE created_at::date = d AND total = 107.50) THEN
    RAISE EXCEPTION 'sale attributed to the wrong report day';
  END IF;
  SELECT * INTO STRICT o FROM orders WHERE id=k;
  SELECT * INTO STRICT i FROM order_items WHERE order_id=k;
  IF o.created_at::date <> d OR (o.transaction_date AT TIME ZONE 'Africa/Lagos')::date <> d
     OR o.imported_at::date <> CURRENT_DATE OR o.total <> 107.50 OR o.amount_paid <> 107.50
     OR o.subtotal <> 100 OR o.tax_amount <> 7.50
     OR o.payment_status <> 'paid' OR o.payment_method <> 'cash'
     OR o.manual_document_notification_eligible
     OR i.product_id IS NOT NULL OR i.created_at::date <> d OR i.price <> 100 THEN
    RAISE EXCEPTION 'incorrect historical record';
  END IF;
END;
$test$;
