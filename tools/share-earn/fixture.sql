create schema private;
create schema auth;
create role anon;
create role authenticated;
create function auth.uid() returns uuid language sql as $$select current_setting('request.jwt.claim.sub',true)::uuid$$;
create table merchants(id uuid primary key,slug text);
create table customers(id uuid primary key,merchant_id uuid,user_id uuid,email text,phone text,deleted_at timestamptz);
create table products(id uuid primary key,merchant_id uuid,name text,price numeric,cost_price numeric,status text,manage_stock boolean,has_variants boolean);
create table product_variants(id uuid primary key,product_id uuid,merchant_id uuid,cost_price numeric);
create table orders(id uuid primary key, merchant_id uuid, customer_id uuid,customer_email text,customer_phone text,notes text,source text,discount_amount numeric,discount_code_id uuid,payment_status text,shipping_status text,delivered_at timestamptz,subtotal numeric,order_number text,cancelled_at timestamptz);
create table order_items(id uuid default gen_random_uuid(),order_id uuid,product_id uuid,variant_id uuid,name text,price numeric,cost_price numeric,quantity int,quiz_award_id uuid);
create table return_requests(order_id uuid, status text,refund_amount numeric,merchant_id uuid,reason text);
-- Disposable POD policy lets smoke tests distinguish a device-only check
-- from the complete cart, without importing the full checkout schema.
create function private.evaluate_pay_on_delivery_catalog_v1(uuid,uuid[],numeric,text)
returns jsonb language sql as $$
 select jsonb_build_object('eligible',not (current_setting('test.blocked_product',true)::uuid=any($2)))
$$;
