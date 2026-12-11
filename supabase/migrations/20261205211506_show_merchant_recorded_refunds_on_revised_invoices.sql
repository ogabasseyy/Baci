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
    -- Return a coherent pre-amendment view even if confirmation races this read.
    IF EXISTS (SELECT 1 FROM private.paid_order_amendment_config c
      WHERE c.merchant_id = o.merchant_id AND c.enabled AND private.merchant_recorded_amendments_enabled(c.scenarios))
      AND private.merchant_recorded_order_funding(o) IS NOT NULL THEN
      RETURN jsonb_build_object('inputs',private.pin_merchant_recorded_amendment_document(
        private.paid_order_invoice_snapshot(p_order_id,true)), 'amendment',NULL,'documentNumber',NULL);
    ELSIF o.source = 'online_store' THEN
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
    snapshot := private.pin_merchant_recorded_amendment_document(snapshot);
  ELSIF p_version <> 'original' AND snapshot->>'revisedTaxPinned' IS DISTINCT FROM 'true' THEN
    SELECT r.original_document_inputs->'invoice' INTO original_invoice
    FROM private.paid_order_amendment_revisions r WHERE r.amendment_id = a.id AND r.revision = 1;
    snapshot := private.pin_paid_order_revised_tax(snapshot,original_invoice);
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
