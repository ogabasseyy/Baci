-- Owner-only, record-only provenance for an offline cash sale already
-- completed. Keep ordinary checkout/analytics date semantics unchanged.
CREATE FUNCTION public.record_historical_cash_sale(
  p_merchant_id uuid,
  p_customer_id uuid,
  p_record_id uuid,
  p_sale_date date,
  p_item_name text,
  p_cash_total numeric,
  p_vat_rate numeric
)
RETURNS TABLE (order_id uuid, order_number text)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_recorded_at timestamptz := pg_catalog.transaction_timestamp();
  v_timezone text;
  v_day date;
  v_sale_at timestamptz;
  v_registration text;
  v_customer_name text;
  v_customer_email text;
  v_item_name text := pg_catalog.btrim(p_item_name);
  v_net numeric;
  v_tax numeric;
  v_provenance jsonb;
  v_existing public.orders%ROWTYPE;
BEGIN
  SELECT m.vat_registration_status INTO v_registration
  FROM public.merchants m
  WHERE m.id = p_merchant_id AND m.user_id = v_actor;
  IF v_actor IS NULL OR NOT FOUND THEN
    RAISE EXCEPTION 'historical cash sale requires the merchant owner'
      USING ERRCODE = '42501';
  END IF;

  v_timezone := public.manual_order_timezone(p_merchant_id);
  v_day := (v_recorded_at AT TIME ZONE v_timezone)::date;
  IF v_timezone IS DISTINCT FROM 'Africa/Lagos' OR v_day IS NULL OR p_record_id IS NULL OR p_sale_date IS NULL
     OR NOT pg_catalog.isfinite(p_sale_date) OR p_sale_date < DATE '2000-01-01'
     OR p_sale_date >= v_day OR v_item_name IS NULL
     OR length(v_item_name) NOT BETWEEN 1 AND 200
     OR p_cash_total IS NULL OR p_cash_total NOT BETWEEN .01 AND 9999999999.99
     OR p_cash_total <> round(p_cash_total, 2)
     OR p_vat_rate IS NULL OR p_vat_rate NOT IN (0, 7.5)
     OR (p_vat_rate > 0 AND v_registration IS DISTINCT FROM 'registered') THEN
    RAISE EXCEPTION 'invalid historical cash sale details' USING ERRCODE = '22023';
  END IF;

  SELECT c.full_name, c.email INTO v_customer_name, v_customer_email
  FROM public.customers c
  WHERE c.id = p_customer_id AND c.merchant_id = p_merchant_id AND c.deleted_at IS NULL;
  IF NOT FOUND OR NOT COALESCE(length(btrim(v_customer_name)) > 0, false) THEN
    RAISE EXCEPTION 'customer not found for this merchant' USING ERRCODE = '22023';
  END IF;

  -- Noon is only a timestamp encoding for a date, not the asserted sale time.
  v_sale_at := (p_sale_date + TIME '12:00') AT TIME ZONE v_timezone;
  v_net := round(p_cash_total / (1 + p_vat_rate / 100), 2);
  v_tax := p_cash_total - v_net;
  IF round(v_net * p_vat_rate / 100, 2) <> v_tax THEN
    RAISE EXCEPTION 'cash total cannot be split at the selected VAT rate'
      USING ERRCODE = '22023';
  END IF;
  v_provenance := jsonb_build_object(
    'kind', 'merchant_attested_historical_cash',
    'sale_date', p_sale_date,
    'sale_time_precision', 'day',
    'timezone', v_timezone,
    'item', v_item_name,
    'cash_total', p_cash_total,
    'vat_rate', p_vat_rate
  );

  PERFORM pg_advisory_xact_lock(hashtextextended(p_record_id::text, 0));
  SELECT o.* INTO v_existing FROM public.orders o WHERE o.id = p_record_id;
  IF FOUND THEN
    IF v_existing.merchant_id IS DISTINCT FROM p_merchant_id
       OR v_existing.customer_id IS DISTINCT FROM p_customer_id
       OR v_existing.import_metadata - 'recorded_at' IS DISTINCT FROM v_provenance THEN
      RAISE EXCEPTION 'historical cash record key already used' USING ERRCODE = '23505';
    END IF;
    RETURN QUERY SELECT v_existing.id, v_existing.order_number;
    RETURN;
  END IF;

  -- Both dates intentionally report the historical sale; imported_at retains
  -- the true entry timestamp, separately from the tax point and sale day.
  INSERT INTO public.orders (
    id, merchant_id, customer_id, customer_name, customer_email,
    source, payment_method, payment_status, shipping_status, currency,
    subtotal, tax_amount, total, amount_paid, tax_basis, shipping_fee, discount_amount,
    created_at, transaction_date, imported_at, import_metadata, recorded_by_user_id,
    notes, manual_document_notification_eligible,
    invoice_issue_date, tax_point_date, invoice_issue_date_generated, tax_point_date_generated
  ) VALUES (
    p_record_id, p_merchant_id, p_customer_id, v_customer_name, v_customer_email,
    'physical', 'cash', 'paid', 'delivered', 'NGN',
    v_net, v_tax, p_cash_total, p_cash_total, 'inclusive', 0, 0,
    v_sale_at, v_sale_at, v_recorded_at,
    v_provenance || jsonb_build_object('recorded_at', v_recorded_at), v_actor,
    'Historical cash sale recorded after the fact. No original receipt issued by this entry.',
    false, v_day, p_sale_date, false, false
  );

  -- A custom line deliberately has no current stock or fulfillment target.
  INSERT INTO public.order_items (
    order_id, product_id, name, quantity, price, product_match_status,
    vat_rate, vat_category_code, created_at
  ) VALUES (
    p_record_id, NULL, v_item_name, 1, v_net, 'custom',
    p_vat_rate, CASE WHEN p_vat_rate = 0 THEN 'Z' ELSE 'S' END, v_sale_at
  );

  IF NOT EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.id = p_record_id AND o.total = p_cash_total
      AND o.amount_paid = p_cash_total AND o.tax_amount = v_tax
      AND NOT o.manual_document_notification_eligible
  ) THEN
    RAISE EXCEPTION 'historical cash sale did not reconcile';
  END IF;
  RETURN QUERY SELECT o.id, o.order_number FROM public.orders o WHERE o.id = p_record_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_historical_cash_sale(uuid, uuid, uuid, date, text, numeric, numeric)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.record_historical_cash_sale(uuid, uuid, uuid, date, text, numeric, numeric)
  TO authenticated;
