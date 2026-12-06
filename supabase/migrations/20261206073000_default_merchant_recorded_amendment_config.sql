-- Enable merchant-recorded paid-order item changes by default for all merchants
-- unless an explicit private.paid_order_amendment_config override row exists
-- (such as an enabled = false kill switch or a legacy settlement config).
-- To disable a merchant that has no explicit override row yet, upsert:
--   INSERT INTO private.paid_order_amendment_config (merchant_id, version, enabled, scenarios)
--   VALUES (<merchant_id>, 1, false, '{}')
--   ON CONFLICT (merchant_id) DO UPDATE
--     SET enabled = false, version = private.paid_order_amendment_config.version + 1;

CREATE FUNCTION private.default_merchant_recorded_amendment_scenarios()
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT ARRAY[
    'merchant_recorded:product_scalar:equal',
    'merchant_recorded:product_scalar:upgrade',
    'merchant_recorded:product_scalar:downgrade',
    'merchant_recorded:serialized_variant:equal',
    'merchant_recorded:serialized_variant:upgrade',
    'merchant_recorded:serialized_variant:downgrade',
    'merchant_recorded:condition_offer:equal',
    'merchant_recorded:condition_offer:upgrade',
    'merchant_recorded:condition_offer:downgrade'
  ];
$$;
REVOKE ALL ON FUNCTION private.default_merchant_recorded_amendment_scenarios()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION private.effective_paid_order_amendment_config(p_merchant_id uuid)
RETURNS private.paid_order_amendment_config
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  config private.paid_order_amendment_config%ROWTYPE;
BEGIN
  SELECT * INTO config
  FROM private.paid_order_amendment_config c
  WHERE c.merchant_id = p_merchant_id;
  IF FOUND THEN
    RETURN config;
  END IF;
  config.merchant_id := p_merchant_id;
  config.version := 1;
  config.enabled := true;
  config.scenarios := private.default_merchant_recorded_amendment_scenarios();
  config.checkout_capture_enabled := false;
  config.integration_wallet_checkout := false;
  config.automated_paystack_refunds := false;
  config.verified_cash_pos_enabled := false;
  config.staff_tender_enabled := false;
  config.verified_credit_direct_refunds_enabled := false;
  RETURN config;
END;
$$;
REVOKE ALL ON FUNCTION private.effective_paid_order_amendment_config(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- Upgrade any existing active legacy-pilot merchant config row that has no
-- open legacy amendment, checkout claim, capture exception, unallocated bank
-- evidence, or pending offline disbursement. Explicit enabled = false kill-switch
-- overrides and empty-scenario capture-only rows are preserved untouched.
CREATE FUNCTION private.upgrade_active_legacy_paid_order_amendment_configs()
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- Lock candidate legacy config rows in deterministic merchant_id order first
  -- so any concurrent FOR SHARE confirm/checkout transaction commits before the
  -- follow-up UPDATE takes a fresh READ COMMITTED snapshot for activity checks.
  PERFORM 1
  FROM private.paid_order_amendment_config c
  WHERE c.enabled
    AND cardinality(c.scenarios) > 0
    AND NOT private.merchant_recorded_amendments_enabled(c.scenarios)
  ORDER BY c.merchant_id
  FOR UPDATE;

  UPDATE private.paid_order_amendment_config c
  SET enabled = true,
      version = c.version + 1,
      scenarios = private.default_merchant_recorded_amendment_scenarios(),
      checkout_capture_enabled = false,
      integration_wallet_checkout = false
  WHERE c.enabled
    AND cardinality(c.scenarios) > 0
    AND NOT private.merchant_recorded_amendments_enabled(c.scenarios)
    AND NOT EXISTS (
      SELECT 1 FROM private.paid_order_amendments a
      WHERE a.merchant_id = c.merchant_id
        AND a.settlement_route <> 'merchant_recorded'
        AND (a.state IN ('awaiting_payment', 'awaiting_refund') OR a.hold_fulfillment)
    )
    AND NOT EXISTS (
      SELECT 1 FROM private.paid_order_checkout_claims cl
      JOIN public.orders o ON o.id = cl.order_id
      WHERE o.merchant_id = c.merchant_id
    )
    AND NOT EXISTS (
      SELECT 1 FROM private.paid_order_checkout_capture_exceptions ex
      JOIN public.orders o ON o.id = ex.order_id
      WHERE o.merchant_id = c.merchant_id AND ex.returned_at IS NULL
    )
    AND NOT EXISTS (
      SELECT 1 FROM private.paid_order_bank_evidence e
      WHERE e.merchant_id = c.merchant_id
        AND (e.allocation IS NULL OR e.allocation = 'unapplied')
    )
    AND NOT EXISTS (
      SELECT 1 FROM private.paid_order_offline_disbursements d
      JOIN public.orders o ON o.id = d.order_id
      WHERE o.merchant_id = c.merchant_id AND d.evidence_id IS NULL
    );
END;
$$;
REVOKE ALL ON FUNCTION private.upgrade_active_legacy_paid_order_amendment_configs()
  FROM PUBLIC, anon, authenticated, service_role;

SELECT private.upgrade_active_legacy_paid_order_amendment_configs();

CREATE OR REPLACE FUNCTION private.guard_verified_funding_amendment_transactions()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  prior_order uuid;
  next_order uuid;
BEGIN
  -- A timestamp-only refresh cannot change the pinned funding digest. Its
  -- row lock is already held, so avoid acquiring the order lock in reverse.
  IF TG_OP = 'UPDATE' AND
    (to_jsonb(NEW) - 'updated_at') = (to_jsonb(OLD) - 'updated_at') THEN RETURN NEW; END IF;
  IF TG_OP <> 'INSERT' THEN prior_order := OLD.order_id; END IF;
  IF TG_OP <> 'DELETE' THEN next_order := NEW.order_id; END IF;
  -- Serialize amendable paid-order ledger writes with confirmation (acyclic
  -- lock order: confirm takes config FOR SHARE -> advisory -> orders FOR UPDATE;
  -- this trigger takes orders FOR UPDATE only and reads config without locking).
  PERFORM 1 FROM public.orders o WHERE o.id IN (prior_order,next_order) AND (
    EXISTS (SELECT 1 FROM private.paid_order_verified_funding f WHERE f.order_id = o.id)
    OR (
      o.payment_status = 'paid'
      AND o.cancelled_at IS NULL
      AND o.shipping_status IN ('pending', 'processing')
      AND EXISTS (
        SELECT 1
        FROM (SELECT (private.effective_paid_order_amendment_config(o.merchant_id)).*) c
        WHERE c.enabled AND private.merchant_recorded_amendments_enabled(c.scenarios)
      )
    )
    OR EXISTS (SELECT 1 FROM private.paid_order_amendments a
      WHERE a.order_id = o.id AND a.settlement_route = 'merchant_recorded')
  ) ORDER BY o.id FOR UPDATE OF o;
  IF TG_OP = 'INSERT' AND private.matches_paid_order_merchant_delta(NEW) THEN RETURN NEW; END IF;
  IF (TG_OP <> 'DELETE' AND NEW.gateway_reference LIKE 'amendment-delta:%')
    OR (TG_OP <> 'INSERT' AND OLD.gateway_reference LIKE 'amendment-delta:%')
    OR EXISTS (SELECT 1 FROM private.paid_order_amendments a
      JOIN public.orders o ON o.id = a.order_id
      WHERE a.order_id IN (prior_order,next_order) AND a.settlement_route = 'merchant_recorded'
        AND o.cancelled_at IS NULL) THEN
    RAISE EXCEPTION 'amendment_hold';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM private.paid_order_amendments
    WHERE order_id IN (prior_order,next_order) AND settlement_route = 'verified_funds') THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  -- The existing evidence allocator pins the top-up transaction before insertion.
  -- No other transaction mutation can silently change the verified funding set.
  IF TG_OP = 'INSERT' AND EXISTS (
    SELECT 1 FROM private.paid_order_bank_evidence e
    WHERE e.order_id = NEW.order_id AND e.transaction_id = NEW.id AND e.allocation = 'top_up'
  ) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' AND NEW.transaction_type = 'refund' AND EXISTS (
    SELECT 1 FROM private.paid_order_verified_refund_evidence r
    JOIN public.transactions p ON p.id = r.payment_id AND p.order_id = r.order_id
    WHERE r.order_id = NEW.order_id AND r.transaction_id = NEW.id AND p.merchant_id = NEW.merchant_id
      AND p.gateway = NEW.gateway AND NEW.gateway_reference = 'verified-refund:' || r.id
      AND r.id::text = NEW.metadata->>'verified_refund_evidence_id'
      AND r.payment_id::text = NEW.metadata->>'payment_transaction_id'
      AND r.method = NEW.metadata->>'method' AND r.amount_minor = NEW.amount * 100
      AND NEW.currency = 'NGN' AND NEW.status = 'completed'
  ) THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'verified_funding_refund_review_required';
END;
$$;
REVOKE ALL ON FUNCTION private.guard_verified_funding_amendment_transactions()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.read_paid_order_amendment_document(p_order_id uuid,p_version text DEFAULT 'original')
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  o public.orders%ROWTYPE;
  a private.paid_order_amendments%ROWTYPE;
  d private.paid_order_amendment_documents%ROWTYPE;
  effective_config private.paid_order_amendment_config%ROWTYPE;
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
    effective_config := private.effective_paid_order_amendment_config(o.merchant_id);
    IF effective_config.enabled
      AND private.merchant_recorded_amendments_enabled(effective_config.scenarios)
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
