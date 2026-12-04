-- Extra tables/columns for the existing disposable scheduler fixture only.
ALTER TABLE public.orders
  ADD COLUMN customer_name text, ADD COLUMN customer_email text, ADD COLUMN customer_phone text,
  ADD COLUMN shipping_status text, ADD COLUMN payment_status text,
  ADD COLUMN subtotal numeric, ADD COLUMN shipping_fee numeric, ADD COLUMN tax_amount numeric,
  ADD COLUMN discount_amount numeric, ADD COLUMN currency text, ADD COLUMN original_currency text,
  ADD COLUMN original_total numeric, ADD COLUMN source text, ADD COLUMN payment_method text,
  ADD COLUMN notes text, ADD COLUMN shipping_address jsonb, ADD COLUMN tracking_token text,
  ADD COLUMN created_at timestamptz, ADD COLUMN updated_at timestamptz, ADD COLUMN imported_at timestamptz,
  ADD COLUMN fulfillment_details jsonb, ADD COLUMN import_job_id uuid;
CREATE UNIQUE INDEX fixture_order_identity ON public.orders(merchant_id,external_source,external_id)
  WHERE external_source IS NOT NULL AND external_id IS NOT NULL;
CREATE TABLE public.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id uuid, name text NOT NULL, condition text, variant_name text, price numeric NOT NULL,
  quantity integer NOT NULL, fulfillment_data jsonb, created_at timestamptz, line_id integer,
  line_extension_amount numeric, item_description text, sellers_item_id text, image_url text
);
CREATE INDEX fixture_order_items_order_id ON public.order_items(order_id);
