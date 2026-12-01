-- Verifies public.orders.billing_company_name exists and enforces the length/non-blank check.
DO $$
DECLARE
  v_col_type text;
  v_has_check boolean;
BEGIN
  SELECT data_type
  INTO v_col_type
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'orders'
    AND column_name = 'billing_company_name';

  IF v_col_type IS DISTINCT FROM 'text' THEN
    RAISE EXCEPTION 'Expected public.orders.billing_company_name to be text, got %', v_col_type;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'orders_billing_company_name_length_check'
      AND conrelid = 'public.orders'::regclass
  )
  INTO v_has_check;

  IF NOT v_has_check THEN
    RAISE EXCEPTION 'Expected orders_billing_company_name_length_check constraint on public.orders';
  END IF;
END
$$;
