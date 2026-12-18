-- Reject standard-rated replacements under an ambiguous original tax basis
-- whenever inclusive and exclusive VAT rounding differ, and return an atomic
-- pre-amendment snapshot for all unamended paid orders regardless of config.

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
    count(DISTINCT i.vat_rate) FILTER (
      WHERE i.vat_category_code = 'S' AND COALESCE(i.vat_rate, 0) BETWEEN 0.01 AND 100
    ),
    min(i.vat_rate) FILTER (
      WHERE i.vat_category_code = 'S' AND COALESCE(i.vat_rate, 0) BETWEEN 0.01 AND 100
    )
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
    IF old_line.vat_category_code = 'S' AND COALESCE(old_line.vat_rate, 0) BETWEEN 0.01 AND 100 THEN
      replacement_rate := old_line.vat_rate;
    ELSIF old_line.vat_category_code = 'S' THEN
      RETURN NULL;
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
    -- When the original order matches both exclusive and inclusive bases
    -- (zero-VAT with tax_basis IS NULL), reject if the two rounded VAT
    -- calculations disagree (e.g. 0.05 at 10% rounds to 0.00 vs 0.01).
    IF is_exclusive AND is_inclusive
      AND round(replacement_extension * replacement_rate / (100 + replacement_rate), 2)
        IS DISTINCT FROM round(replacement_extension * replacement_rate / 100, 2) THEN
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

  next_tax_exclusive := CASE WHEN is_payable_tax_header IS TRUE
    THEN next_total - next_tax
    ELSE next_subtotal - source_assurance
  END;
  IF next_tax_exclusive < 0 OR next_tax_exclusive + next_tax > 9999999999.99 THEN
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
  FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.read_paid_order_amendment_document(p_order_id uuid,p_version text DEFAULT 'original')
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  o public.orders%ROWTYPE;
  a private.paid_order_amendments%ROWTYPE;
  d private.paid_order_amendment_documents%ROWTYPE;
  snapshot jsonb;
  original_header jsonb;
  original_invoice jsonb;
  recorded_refund jsonb;
BEGIN
  SELECT * INTO o FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND OR auth.uid() IS NULL OR NOT (
    private.can_access_paid_order_amendment(o.merchant_id,'view')
    OR private.can_access_paid_order_amendment(o.merchant_id,'edit')
    OR EXISTS (SELECT 1 FROM public.customers c
      WHERE c.id = o.customer_id AND c.merchant_id = o.merchant_id AND c.user_id = auth.uid() AND c.deleted_at IS NULL)
  ) THEN RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO a FROM private.paid_order_amendments WHERE order_id = p_order_id;
  IF NOT FOUND THEN
    IF p_version NOT IN ('current','original','live') THEN
      RAISE EXCEPTION 'document_not_found' USING ERRCODE = 'P0002';
    END IF;
    -- Return a coherent pre-amendment view even if config enablement and
    -- confirmation race this read.
    IF EXISTS (SELECT 1 FROM private.paid_order_amendment_config c
      WHERE c.merchant_id = o.merchant_id AND c.enabled AND private.merchant_recorded_amendments_enabled(c.scenarios))
      AND private.merchant_recorded_order_funding(o) IS NOT NULL THEN
      IF EXISTS (SELECT 1 FROM public.order_items i WHERE i.order_id = o.id)
        AND NOT EXISTS (
          SELECT 1 FROM public.order_items i
          WHERE i.order_id = o.id AND NULLIF(btrim(i.vat_category_code), '') IS NULL
        )
        AND (
          SELECT COALESCE(sum(COALESCE(i.vat_amount, 0)), 0)
          FROM public.order_items i WHERE i.order_id = o.id
        ) = COALESCE(o.tax_amount, 0) THEN
        RETURN jsonb_build_object('inputs',private.pin_merchant_recorded_amendment_document(
          private.paid_order_invoice_snapshot(p_order_id,true)), 'amendment',NULL,'documentNumber',NULL);
      END IF;
      RETURN jsonb_build_object('inputs',private.paid_order_invoice_snapshot(p_order_id,true),
        'amendment',NULL,'documentNumber',NULL);
    ELSIF o.source = 'online_store' OR o.payment_status = 'paid' THEN
      RETURN jsonb_build_object('inputs',private.paid_order_invoice_snapshot(p_order_id,true),'amendment',NULL,'documentNumber',NULL);
    END IF;
    RETURN NULL;
  END IF;
  IF p_version = 'live' THEN
    snapshot := private.paid_order_amendment_live_inputs(p_order_id,true);
  ELSIF p_version = 'current' THEN
    SELECT * INTO d FROM private.paid_order_amendment_documents
    WHERE amendment_id = a.id ORDER BY document_number DESC LIMIT 1;
    snapshot := COALESCE(d.inputs,private.paid_order_invoice_snapshot(p_order_id));
  ELSIF p_version = 'original' THEN
    SELECT original_document_inputs INTO STRICT snapshot FROM private.paid_order_amendment_revisions
    WHERE amendment_id = a.id AND revision = 1;
    original_header := snapshot->'order';
    snapshot := jsonb_build_object('order',COALESCE(snapshot#>'{invoice,order}',jsonb_build_object(
      'id',original_header->'id','order_number',original_header->'orderNumber','currency',original_header->'currency',
      'total',original_header->'total','subtotal',original_header->'subtotal','amount_paid',original_header->'amountPaid',
      'payment_status',original_header->'paymentStatus','created_at',original_header->'createdAt',
      'transaction_date',original_header->'transactionDate','invoice_issue_date',original_header->'invoiceIssueDate',
      'tax_point_date',original_header->'taxPointDate','invoice_type_code',original_header->'invoiceTypeCode',
      'customer_name',original_header->'customerName','customer_email',original_header->'customerEmail',
      'shipping_address',original_header->'shippingAddress','tax_amount',original_header->'taxAmount',
      'shipping_fee',original_header->'shippingFee','discount_amount',original_header->'discountAmount',
      'tax_exclusive_amount',original_header->'subtotal','tax_inclusive_amount',original_header->'total'
    )),'items',private.paid_order_invoice_items(snapshot->'items',true),
      'payments',COALESCE(snapshot#>'{invoice,payments}','[]'::jsonb),
      'taxSubtotals',snapshot#>'{invoice,taxSubtotals}',
      'sellerTax',snapshot#>'{invoice,sellerTax}');
  ELSE
    SELECT * INTO d FROM private.paid_order_amendment_documents
      WHERE amendment_id = a.id AND id::text = p_version;
    IF NOT FOUND THEN RAISE EXCEPTION 'document_not_found' USING ERRCODE = 'P0002'; END IF;
    snapshot := d.inputs;
  END IF;
  -- Preserve already-renderable snapshots. Older snapshots can be projected
  -- from their own frozen lines and the immutable initial tax metadata.
  IF a.settlement_route = 'merchant_recorded' AND p_version = 'original' THEN
    snapshot := snapshot || '{"merchantRecordedPricing":true}'::jsonb;
  ELSIF a.settlement_route = 'merchant_recorded' AND snapshot->>'revisedTaxPinned' IS DISTINCT FROM 'true' THEN
    SELECT r.original_document_inputs->'invoice' INTO original_invoice
    FROM private.paid_order_amendment_revisions r WHERE r.amendment_id = a.id AND r.revision = 1;
    snapshot := private.pin_merchant_recorded_amendment_document(snapshot, original_invoice);
  ELSIF p_version <> 'original' AND snapshot->>'revisedTaxPinned' IS DISTINCT FROM 'true' THEN
    SELECT r.original_document_inputs->'invoice' INTO original_invoice
    FROM private.paid_order_amendment_revisions r WHERE r.amendment_id = a.id AND r.revision = 1;
    snapshot := private.pin_paid_order_revised_tax(snapshot, original_invoice);
  END IF;
  IF a.settlement_route = 'merchant_recorded' AND p_version <> 'original' THEN
    SELECT jsonb_build_object('amount',t.amount,'created_at',t.created_at,
      'status',t.status,'transaction_type','refund','payment_method',entry.method)
    INTO recorded_refund
    FROM private.paid_order_merchant_deltas entry
    JOIN public.transactions t ON t.id = entry.transaction_id
    WHERE entry.amendment_id = a.id AND entry.amount_minor < 0
      AND private.matches_paid_order_merchant_delta(t);
    IF recorded_refund IS NOT NULL THEN
      snapshot := jsonb_set(snapshot,'{payments}',
        COALESCE(snapshot->'payments','[]'::jsonb) || jsonb_build_array(recorded_refund));
    END IF;
  END IF;
  RETURN jsonb_build_object('inputs',snapshot,'amendment',private.paid_order_amendment_customer_status(p_order_id),
    'documentNumber',COALESCE(d.document_number,CASE WHEN p_version = 'current' THEN 1 END));
END;
$$;
