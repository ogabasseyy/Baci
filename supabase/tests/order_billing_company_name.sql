-- Verifies public.orders.billing_company_name exists, enforces the length/non-blank check,
-- grants SELECT to authenticated and anon, and is projected by get_manual_order_document_snapshot.
DO $$
DECLARE
  v_col_type text;
  v_has_check boolean;
  v_fn_def text;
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

  IF NOT has_column_privilege('authenticated', 'public.orders', 'billing_company_name', 'SELECT') THEN
    RAISE EXCEPTION 'Expected authenticated role to have SELECT privilege on public.orders.billing_company_name';
  END IF;

  IF NOT has_column_privilege('anon', 'public.orders', 'billing_company_name', 'SELECT') THEN
    RAISE EXCEPTION 'Expected anon role to have SELECT privilege on public.orders.billing_company_name';
  END IF;

  SELECT pg_get_functiondef('public.get_manual_order_document_snapshot(uuid, text)'::regprocedure)
  INTO v_fn_def;

  IF position('billing_company_name' IN v_fn_def) = 0 THEN
    RAISE EXCEPTION 'Expected get_manual_order_document_snapshot to project billing_company_name';
  END IF;

  SELECT pg_get_functiondef('public.mark_manual_document_dispatch_started_v2'::regproc)
  INTO v_fn_def;

  IF position('p_billing_company_name' IN v_fn_def) = 0
     OR position('v_order.billing_company_name' IN v_fn_def) = 0 THEN
    RAISE EXCEPTION 'Expected mark_manual_document_dispatch_started_v2 to compare billing_company_name';
  END IF;

  SELECT pg_get_functiondef('private.enqueue_manual_document_after_order_update()'::regprocedure)
  INTO v_fn_def;

  IF position('billing_company_name' IN v_fn_def) = 0 THEN
    RAISE EXCEPTION 'Expected enqueue_manual_document_after_order_update to compare billing_company_name';
  END IF;

  SELECT pg_get_triggerdef(t.oid)
  INTO v_fn_def
  FROM pg_trigger AS t
  WHERE t.tgrelid = 'public.orders'::regclass
    AND t.tgname = 'enqueue_manual_document_after_order_update'
    AND NOT t.tgisinternal;

  IF position('billing_company_name' IN COALESCE(v_fn_def, '')) = 0 THEN
    RAISE EXCEPTION 'Expected enqueue_manual_document_after_order_update trigger to watch billing_company_name';
  END IF;
END
$$;
