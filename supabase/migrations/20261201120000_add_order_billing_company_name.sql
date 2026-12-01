-- Add optional billing_company_name on orders so invoices and receipts can render
-- "{Company / Bank Name} for {Customer Name}" without mutating customer_name.

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS billing_company_name TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'orders_billing_company_name_length_check'
      AND conrelid = 'public.orders'::regclass
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_billing_company_name_length_check
      CHECK (
        billing_company_name IS NULL
        OR (
          length(btrim(billing_company_name)) > 0
          AND length(btrim(billing_company_name)) <= 200
        )
      );
  END IF;
END
$$;

COMMENT ON COLUMN public.orders.billing_company_name IS
  'Optional financing bank or corporate entity name billed on behalf of the customer (rendered as "{billing_company_name} for {customer_name}" on invoices and receipts).';
