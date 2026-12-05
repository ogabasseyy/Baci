-- Reject impossible original or revised tax totals before recording a difference.
CREATE OR REPLACE FUNCTION private.merchant_recorded_amendment_totals(
  p_order_id uuid,
  p_line_id uuid,
  p_price numeric,
  p_replacement_product_id uuid
) RETURNS jsonb
  LANGUAGE plpgsql STABLE SET search_path = ''
AS $$
DECLARE
  original_order public.orders%ROWTYPE;
  old_line public.order_items%ROWTYPE;
  replacement public.products%ROWTYPE;
  vat_registered boolean;
  source_lines numeric;
  source_assurance numeric;
  source_tax numeric;
  invalid_lines boolean;
  standard_rate_count bigint;
  standard_rate numeric;
  fixed_amount numeric;
  source_pretax numeric;
  is_exclusive boolean;
  is_inclusive boolean;
  is_line_tax_header boolean;
  is_payable_tax_header boolean;
  replacement_category text;
  replacement_rate numeric := 0;
  replacement_extension numeric;
  replacement_vat numeric := 0;
  next_subtotal numeric;
  next_total numeric;
  next_tax numeric;
  next_tax_exclusive numeric;
BEGIN
  IF p_price IS NULL OR p_price NOT BETWEEN 0 AND 99999999.99
    OR p_price <> round(p_price, 2) THEN
    RETURN NULL;
  END IF;

  SELECT * INTO original_order FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO old_line FROM public.order_items
  WHERE id = p_line_id AND order_id = p_order_id;
  IF NOT FOUND OR old_line.product_id IS NULL OR old_line.has_assurance IS TRUE
    OR COALESCE(old_line.assurance_fee, 0) <> 0 THEN
    RETURN NULL;
  END IF;
  SELECT * INTO replacement FROM public.products
  WHERE id = p_replacement_product_id AND merchant_id = original_order.merchant_id
    AND status = 'active';
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT m.vat_registration_status IS NOT DISTINCT FROM 'registered' INTO vat_registered
  FROM public.merchants m WHERE m.id = original_order.merchant_id;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT sum(i.line_extension_amount), COALESCE(sum(i.assurance_fee), 0),
    sum(COALESCE(i.vat_amount, 0)),
    bool_or(i.quantity <= 0 OR i.price NOT BETWEEN 0 AND 99999999.99
      OR i.line_extension_amount IS DISTINCT FROM round(i.price * i.quantity, 2)
      OR COALESCE(i.assurance_fee, 0) NOT BETWEEN 0 AND 99999999.99
      OR COALESCE(i.vat_amount, 0) NOT BETWEEN 0 AND 99999999.99
      OR (COALESCE(i.vat_amount, 0) > 0 AND (
        i.vat_category_code IS DISTINCT FROM 'S'
        OR COALESCE(i.vat_rate, 0) NOT BETWEEN 0.01 AND 100
      ))),
    count(DISTINCT i.vat_rate) FILTER (WHERE i.vat_category_code = 'S' AND i.vat_amount > 0),
    min(i.vat_rate) FILTER (WHERE i.vat_category_code = 'S' AND i.vat_amount > 0)
  INTO source_lines, source_assurance, source_tax, invalid_lines, standard_rate_count, standard_rate
  FROM public.order_items i WHERE i.order_id = p_order_id;

  IF invalid_lines OR original_order.subtotal IS DISTINCT FROM source_lines + source_assurance
    OR COALESCE(original_order.tax_amount, 0) IS DISTINCT FROM source_tax
    OR (NOT vat_registered AND source_tax > 0)
    OR source_tax > original_order.total
    OR original_order.total NOT BETWEEN 0.01 AND 99999999.99
    OR COALESCE(original_order.shipping_fee, 0) NOT BETWEEN 0 AND 99999999.99
    OR COALESCE(original_order.gift_wrapping_fee, 0) NOT BETWEEN 0 AND 99999999.99
    OR COALESCE(original_order.discount_amount, 0) NOT BETWEEN 0 AND 99999999.99 THEN
    RETURN NULL;
  END IF;

  fixed_amount := COALESCE(original_order.shipping_fee, 0)
    + COALESCE(original_order.gift_wrapping_fee, 0) - COALESCE(original_order.discount_amount, 0);
  source_pretax := source_lines + source_assurance + fixed_amount;
  is_exclusive := original_order.tax_basis IS DISTINCT FROM 'inclusive'
    AND original_order.total = round(source_pretax + source_tax, 2);
  is_inclusive := original_order.tax_basis IS DISTINCT FROM 'exclusive'
    AND original_order.total = round(source_pretax, 2);
  IF NOT (is_exclusive OR is_inclusive) THEN RETURN NULL; END IF;

  -- Checkout stores merchandise tax aggregates. Some admin orders store the
  -- document amounts after shipping and discounts. Keep the recorded shape.
  is_line_tax_header := (
    original_order.tax_exclusive_amount IS NULL OR original_order.tax_exclusive_amount = source_lines
  ) AND (
    original_order.tax_inclusive_amount IS NULL OR original_order.tax_inclusive_amount = source_lines + source_tax
  );
  is_payable_tax_header := original_order.tax_exclusive_amount = original_order.total - source_tax
    AND original_order.tax_inclusive_amount = original_order.total;
  IF NOT is_line_tax_header AND is_payable_tax_header IS DISTINCT FROM true THEN
    RETURN NULL;
  END IF;

  replacement_category := COALESCE(NULLIF(btrim(replacement.vat_category_code), ''), 'S');
  IF replacement_category NOT IN ('S', 'Z', 'E', 'AE', 'K', 'G', 'O') THEN
    RETURN NULL;
  END IF;
  IF replacement_category = 'S' AND (NOT vat_registered OR replacement.taxable IS FALSE) THEN
    replacement_category := 'O';
  END IF;

  replacement_extension := round(p_price * old_line.quantity, 2);
  IF replacement_category = 'S' THEN
    IF old_line.vat_category_code = 'S' AND old_line.vat_amount > 0 THEN
      replacement_rate := old_line.vat_rate;
    ELSIF standard_rate_count = 1 THEN
      replacement_rate := standard_rate;
    ELSIF standard_rate_count = 0 THEN
      replacement_rate := replacement.vat_rate;
    ELSE
      RETURN NULL;
    END IF;
    IF replacement_rate IS NULL OR replacement_rate NOT BETWEEN 0.01 AND 100 THEN
      RETURN NULL;
    END IF;
    replacement_vat := round(replacement_extension * replacement_rate /
      CASE WHEN is_inclusive THEN 100 + replacement_rate ELSE 100 END, 2);
  END IF;

  next_subtotal := original_order.subtotal - old_line.line_extension_amount + replacement_extension;
  next_tax := source_tax - COALESCE(old_line.vat_amount, 0) + replacement_vat;
  IF is_exclusive AND is_inclusive AND next_tax <> 0 THEN RETURN NULL; END IF;
  next_total := round(next_subtotal + fixed_amount + CASE WHEN is_exclusive THEN next_tax ELSE 0 END, 2);
  IF next_total NOT BETWEEN 0.01 AND 99999999.99
    OR next_subtotal NOT BETWEEN 0 AND 9999999999.99
    OR next_tax NOT BETWEEN 0 AND next_total THEN
    RETURN NULL;
  END IF;

  next_tax_exclusive := CASE WHEN is_line_tax_header
    THEN next_subtotal - source_assurance
    ELSE next_total - next_tax
  END;
  IF next_tax_exclusive < 0 OR next_tax_exclusive + next_tax > 9999999999.99
    OR (is_line_tax_header AND is_payable_tax_header AND next_tax_exclusive <> next_total - next_tax) THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'subtotal', next_subtotal,
    'total', next_total,
    'taxAmount', next_tax,
    'taxExclusiveAmount', next_tax_exclusive,
    'taxInclusiveAmount', next_tax_exclusive + next_tax,
    'lineExtensionAmount', replacement_extension,
    'vatRate', replacement_rate,
    'vatAmount', replacement_vat,
    'vatCategoryCode', replacement_category
  );
END;
$$;

REVOKE ALL ON FUNCTION private.merchant_recorded_amendment_totals(uuid, uuid, numeric, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
