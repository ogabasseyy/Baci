-- Preserve original tax exemption reasons when pinning merchant-recorded
-- amendment documents, including after order_items triggers rebuild live
-- order_tax_subtotals without exemption metadata.
CREATE OR REPLACE FUNCTION private.pin_merchant_recorded_amendment_document(
  p_inputs jsonb,
  p_original jsonb
)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH amounts AS (
    SELECT (p_inputs#>>'{order,subtotal}')::numeric AS subtotal,
      (p_inputs#>>'{order,total}')::numeric AS total,
      COALESCE((p_inputs#>>'{order,shipping_fee}')::numeric,0)
        + COALESCE((p_inputs#>>'{order,gift_wrapping_fee}')::numeric,0)
        - COALESCE((p_inputs#>>'{order,discount_amount}')::numeric,0) AS fixed_amount,
      p_inputs#>>'{order,tax_basis}' AS tax_basis
  ), stored AS (
    SELECT btrim(t.vat_category_code) AS vat_category_code,
      COALESCE(t.vat_rate,0) AS vat_rate,
      NULLIF(btrim(t.exemption_reason),'') AS exemption_reason,
      1 AS priority
    FROM jsonb_to_recordset(
      CASE WHEN jsonb_typeof(p_original->'taxSubtotals') = 'array'
        THEN p_original->'taxSubtotals' ELSE '[]'::jsonb END
    ) AS t(vat_category_code text,vat_rate numeric,exemption_reason text)
    WHERE NULLIF(btrim(t.exemption_reason),'') IS NOT NULL
    UNION ALL
    SELECT btrim(t.vat_category_code) AS vat_category_code,
      COALESCE(t.vat_rate,0) AS vat_rate,
      NULLIF(btrim(t.exemption_reason),'') AS exemption_reason,
      2 AS priority
    FROM jsonb_to_recordset(
      CASE WHEN jsonb_typeof(p_inputs->'taxSubtotals') = 'array'
        THEN p_inputs->'taxSubtotals' ELSE '[]'::jsonb END
    ) AS t(vat_category_code text,vat_rate numeric,exemption_reason text)
    WHERE NULLIF(btrim(t.exemption_reason),'') IS NOT NULL
  ), lines AS (
    SELECT NULLIF(btrim(line->>'vat_category_code'),'') AS vat_category_code,
      COALESCE((line->>'vat_rate')::numeric,0) AS vat_rate,
      (line->>'line_extension_amount')::numeric AS extended_amount,
      COALESCE((line->>'vat_amount')::numeric,0) AS tax_amount
    FROM jsonb_array_elements(p_inputs->'items') line
  ), subtotals AS (
    SELECT lines.vat_category_code,lines.vat_rate,
      sum(lines.extended_amount - CASE WHEN amounts.tax_basis = 'inclusive'
        OR (amounts.tax_basis IS NULL AND amounts.total = round(amounts.subtotal + amounts.fixed_amount,2))
        THEN lines.tax_amount ELSE 0 END)
        -- Only an entirely outside-VAT document unambiguously assigns all
        -- fixed amounts to this category. Keep other breakdowns at line level.
        + CASE WHEN lines.vat_category_code = 'O' AND NOT EXISTS (
            SELECT 1 FROM lines other WHERE other.vat_category_code IS DISTINCT FROM 'O'
          ) THEN amounts.fixed_amount ELSE 0 END AS taxable_amount,
      sum(lines.tax_amount) AS tax_amount,
      COALESCE(
        (SELECT s.exemption_reason FROM stored s
          WHERE s.vat_category_code = lines.vat_category_code
            AND s.vat_rate = lines.vat_rate
          ORDER BY s.priority, s.exemption_reason
          LIMIT 1),
        CASE WHEN lines.vat_category_code = 'O' THEN 'Outside scope of VAT' END
      ) AS exemption_reason
    FROM lines CROSS JOIN amounts
    WHERE lines.vat_category_code IS NOT NULL
    GROUP BY lines.vat_category_code,lines.vat_rate,amounts.fixed_amount
  )
  SELECT p_inputs || jsonb_build_object('merchantRecordedPricing',true,'revisedTaxPinned',true,
    'taxSubtotals',COALESCE(
      (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.vat_category_code,t.vat_rate) FROM subtotals t),
      '[]'::jsonb));
$$;

CREATE OR REPLACE FUNCTION private.pin_merchant_recorded_amendment_document(p_inputs jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT private.pin_merchant_recorded_amendment_document(p_inputs, NULL::jsonb);
$$;

REVOKE ALL ON FUNCTION private.pin_merchant_recorded_amendment_document(jsonb, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.pin_merchant_recorded_amendment_document(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.enqueue_paid_order_amendment_update()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  a private.paid_order_amendments%ROWTYPE;
  active_revision uuid;
  document uuid;
  snapshot_inputs jsonb;
  original_invoice jsonb;
  net_refunded numeric;
BEGIN
  IF NEW.event_type NOT IN ('confirmed','top_up_recorded','customer_refund_verified',
    'merchant_adjustment_applied','merchant_refund_recorded','reversed','cancelled_for_recovery') THEN RETURN NEW; END IF;
  SELECT * INTO STRICT a FROM private.paid_order_amendments WHERE id = NEW.amendment_id;
  -- Verified-funds upgrades consume their bank evidence in the same command.
  -- Only the settled event publishes a revised invoice and customer update.
  IF a.settlement_route = 'verified_funds' AND a.state = 'awaiting_payment'
    AND NEW.event_type = 'confirmed' THEN RETURN NEW; END IF;
  IF a.settlement_route = 'merchant_recorded' AND NEW.event_type = 'confirmed'
    AND EXISTS (SELECT 1 FROM private.paid_order_merchant_deltas d WHERE d.amendment_id = a.id)
    THEN RETURN NEW; END IF;
  SELECT id INTO STRICT active_revision FROM private.paid_order_amendment_revisions
    WHERE amendment_id = a.id ORDER BY revision DESC LIMIT 1;
  snapshot_inputs := private.paid_order_invoice_snapshot(a.order_id);
  SELECT r.original_document_inputs->'invoice' INTO STRICT original_invoice
    FROM private.paid_order_amendment_revisions r WHERE r.amendment_id = a.id AND r.revision = 1;
  IF a.settlement_route = 'merchant_recorded' THEN
    snapshot_inputs := private.pin_merchant_recorded_amendment_document(snapshot_inputs, original_invoice);
  ELSE
    snapshot_inputs := private.pin_paid_order_revised_tax(snapshot_inputs, original_invoice);
  END IF;
  SELECT COALESCE(sum(amount_minor),0)/100 INTO net_refunded FROM private.paid_order_amendment_refunds
    WHERE amendment_id = a.id AND state = 'processed';
  IF a.settlement_route = 'verified_funds' THEN
    SELECT COALESCE(sum(amount_minor),0)/100 INTO net_refunded FROM private.paid_order_verified_refund_evidence
    WHERE order_id = a.order_id AND transaction_id IS NOT NULL;
  ELSIF a.settlement_route = 'merchant_recorded' THEN
    SELECT COALESCE(sum(-amount_minor),0)/100 INTO net_refunded FROM private.paid_order_merchant_deltas
    WHERE amendment_id = a.id AND amount_minor < 0;
  END IF;
  -- The document shows customer net paid. The compatibility ledger retains gross.
  snapshot_inputs := jsonb_set(snapshot_inputs,'{order,amount_paid}',to_jsonb((snapshot_inputs#>>'{order,amount_paid}')::numeric - net_refunded));
  INSERT INTO private.paid_order_amendment_documents(amendment_id,event_id,revision_id,document_number,inputs)
  SELECT a.id,NEW.id,active_revision,COALESCE(max(d.document_number),0)+1,snapshot_inputs
  FROM private.paid_order_amendment_documents d WHERE d.amendment_id = a.id RETURNING id INTO document;
  INSERT INTO private.paid_order_amendment_updates(event_id,document_id) VALUES (NEW.id,document);
  RETURN NEW;
END;
$$;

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
