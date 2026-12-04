-- Credit handoffs share the existing order binding and GIG guards. Preserve
-- the settlement foreign key for every legacy/prepaid acceptance.
ALTER TABLE private.accepted_partner_orders
  DROP CONSTRAINT accepted_partner_orders_submission_id_fkey,
  ADD COLUMN on_credit boolean NOT NULL DEFAULT false,
  ADD COLUMN prepaid_submission_id uuid GENERATED ALWAYS AS (
    CASE WHEN NOT on_credit THEN submission_id END
  ) STORED,
  ADD FOREIGN KEY (submission_id) REFERENCES private.partner_order_submissions (id),
  ADD FOREIGN KEY (prepaid_submission_id) REFERENCES private.partner_order_settlements (submission_id);

CREATE UNIQUE INDEX partner_credit_square_reference_uidx
ON private.partner_order_submissions (
  merchant_id, connection_id, (submission->>'square_payment_reference')
)
WHERE submission->>'settlement_method' = 'ship_on_credit';

-- The partner reference is informational. This RPC cannot record a capture,
-- create a settled transaction, dispatch stock, or expose bank credentials.
CREATE FUNCTION public.submit_partner_credit_order(
  p_quote_id uuid,
  p_merchant_id uuid,
  p_connection_id text,
  p_partner_order_id text,
  p_idempotency_hash text,
  p_submission jsonb,
  p_route_proof jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_submission private.partner_order_submissions%ROWTYPE;
  v_quote jsonb;
  v_expires_at timestamptz;
  v_recipient jsonb;
  v_address jsonb;
  v_lines jsonb;
  v_order_id uuid;
  v_delivery numeric;
  v_payable numeric;
  v_buyer_total numeric;
  v_tax_minor numeric;
  v_live_tax_minor numeric;
  v_vat_registered boolean;
BEGIN
  IF p_connection_id IS DISTINCT FROM 'crossrem-ogabassey'
     OR p_merchant_id IS DISTINCT FROM '6b5cb8a4-5575-456c-b936-8cdfae30db74'::uuid
     OR p_quote_id IS NULL
     OR p_partner_order_id IS NULL OR length(p_partner_order_id) NOT BETWEEN 1 AND 128
     OR p_idempotency_hash IS NULL OR p_idempotency_hash !~ '^[0-9a-f]{64}$'
     OR jsonb_typeof(p_submission) IS DISTINCT FROM 'object'
     OR p_submission->>'settlement_method' IS DISTINCT FROM 'ship_on_credit'
     OR p_submission->>'square_payment_reference' IS NULL
     OR p_submission->>'square_payment_reference' !~ '^[A-Za-z0-9_-]{1,128}$'
     OR p_submission ? 'payment'
     OR pg_column_size(p_submission) > 8192
     OR pg_column_size(p_route_proof) > 16384 THEN
    RAISE EXCEPTION 'invalid_partner_credit_order' USING ERRCODE = '22023';
  END IF;
  IF private.verify_shipping_quote_route_proof(
       p_route_proof, 'submit_partner_credit_order', p_quote_id, p_merchant_id
     ) IS DISTINCT FROM true
     OR (p_route_proof->>'payload_text')::jsonb IS DISTINCT FROM jsonb_build_object(
       'connection_id', p_connection_id,
       'partner_order_id', p_partner_order_id,
       'idempotency_hash', p_idempotency_hash,
       'submission', p_submission
     ) THEN
    RAISE EXCEPTION 'invalid_partner_credit_order_proof' USING ERRCODE = '42501';
  END IF;

  SELECT q.snapshot, q.expires_at INTO v_quote, v_expires_at
  FROM private.partner_delivery_quotes AS q
  WHERE q.id = p_quote_id AND q.merchant_id = p_merchant_id
    AND q.connection_id = p_connection_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'partner_quote_not_found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO private.partner_order_submissions (
    merchant_id, connection_id, quote_id, partner_order_id, idempotency_hash, submission
  ) VALUES (
    p_merchant_id, p_connection_id, p_quote_id, p_partner_order_id, p_idempotency_hash, p_submission
  )
  ON CONFLICT DO NOTHING
  RETURNING * INTO v_submission;
  IF NOT FOUND THEN
    SELECT s.* INTO v_submission
    FROM private.partner_order_submissions AS s
    JOIN private.accepted_partner_orders AS a ON a.submission_id = s.id AND a.on_credit
    WHERE s.merchant_id = p_merchant_id AND s.connection_id = p_connection_id
      AND s.quote_id = p_quote_id AND s.partner_order_id = p_partner_order_id
      AND s.idempotency_hash = p_idempotency_hash AND s.submission = p_submission;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'partner_order_conflict' USING ERRCODE = '23505';
    END IF;
    RETURN private.partner_order_receipt(v_submission);
  END IF;

  IF v_expires_at <= clock_timestamp() THEN
    RAISE EXCEPTION 'partner_credit_quote_expired' USING ERRCODE = '22023';
  END IF;

  IF v_quote->>'currency' IS DISTINCT FROM 'NGN'
     OR v_quote->>'settlement_basis' IS DISTINCT FROM 'base_plus_delivery'
     OR jsonb_typeof(v_quote->'merchant_payable_minor') IS DISTINCT FROM 'number'
     OR jsonb_typeof(v_quote->'delivery_minor') IS DISTINCT FROM 'number'
     OR jsonb_typeof(v_quote->'tax_minor') IS DISTINCT FROM 'number'
     OR jsonb_typeof(v_quote->'total_minor') IS DISTINCT FROM 'number'
     OR jsonb_typeof(v_quote->'items') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'partner_quote_economics_invalid' USING ERRCODE = 'PBC01';
  END IF;

  v_delivery := (v_quote->>'delivery_minor')::numeric;
  v_tax_minor := (v_quote->>'tax_minor')::numeric;
  v_payable := (v_quote->>'merchant_payable_minor')::numeric;
  v_buyer_total := (v_quote->>'total_minor')::numeric;
  IF v_delivery <= 0 OR v_delivery <> trunc(v_delivery)
     OR v_tax_minor < 0 OR v_tax_minor <> trunc(v_tax_minor)
     OR v_payable <> trunc(v_payable)
     OR v_payable <= v_delivery + v_tax_minor
     OR v_payable > v_buyer_total THEN
    RAISE EXCEPTION 'partner_quote_economics_mismatch' USING ERRCODE = 'PBC01';
  END IF;

  v_recipient := p_submission->'recipient';
  v_address := v_quote #> '{carrier_quote,quote_request,receiver}';
  IF nullif(btrim(v_recipient->>'email'), '') IS NULL
     OR nullif(btrim(v_recipient->>'name'), '') IS NULL
     OR nullif(btrim(v_recipient->>'phone'), '') IS NULL
     OR v_address->>'countryCode' IS DISTINCT FROM 'NG'
     OR nullif(btrim(v_address->>'address'), '') IS NULL
     OR nullif(btrim(v_address->>'city'), '') IS NULL
     OR nullif(btrim(v_address->>'state'), '') IS NULL THEN
    RAISE EXCEPTION 'partner_recipient_incomplete' USING ERRCODE = 'PBC01';
  END IF;

  v_address := v_address || jsonb_build_object(
    'name', v_recipient->>'name', 'phone', v_recipient->>'phone', 'email', v_recipient->>'email'
  );

  SELECT jsonb_agg(jsonb_build_object(
    'product_id', item.product_id,
    'variant_id', item.variant_id,
    'offer_id', item.offer_id,
    'condition', item.condition,
    'quantity', item.quantity,
    'price', item.base_unit_price_minor / 100
  )) INTO v_lines
  FROM jsonb_to_recordset(v_quote->'items') AS item(
    product_id uuid, variant_id uuid, offer_id uuid, condition text,
    quantity integer, base_unit_price_minor numeric
  );

  SELECT COALESCE(m.vat_registration_status = 'registered', false)
  INTO STRICT v_vat_registered FROM public.merchants AS m
  WHERE m.id = p_merchant_id
  FOR SHARE;

  -- Use Baci's inventory-aware writer and leave the carrier quote unbound.
  -- The existing storefront quote funding path would incorrectly treat the
  -- third-party delivery payment as platform-held shipping funds.
  BEGIN
    SELECT created.id INTO STRICT v_order_id
    FROM private.create_storefront_order(
      p_merchant_id => p_merchant_id,
      p_customer_email => v_recipient->>'email',
      p_customer_name => v_recipient->>'name',
      p_items => v_lines,
      p_customer_phone => v_recipient->>'phone',
      p_shipping_fee => v_delivery / 100,
      p_tax_amount => v_tax_minor / 100,
      p_payment_method => 'invoice',
      p_payment_status => 'unpaid',
      p_shipping_address => v_address,
      p_source => 'partner',
      p_expected_total => v_payable / 100
    ) AS created;
  EXCEPTION WHEN invalid_parameter_value OR raise_exception THEN
    IF SQLERRM NOT IN (
      'insufficient_stock', 'insufficient_variant_stock', 'insufficient_condition_offer_stock',
      'invalid_condition_offer', 'invalid_variant', 'product_not_found',
      'condition_offer_price_changed', 'order_total_mismatch', 'tax_amount_mismatch',
      'invalid_items', 'invalid_offer', 'tax_amount_must_be_zero_for_non_vat_merchant'
    ) THEN RAISE; END IF;
    RAISE EXCEPTION 'partner_credit_order_changed' USING ERRCODE = 'PBC01';
  END;

  -- Recheck Baci's exact tax formula after the writer locks the product rows.
  -- The storefront writer itself accepts up to one naira of tax drift.
  SELECT CASE WHEN v_vat_registered THEN COALESCE(SUM(
    CASE WHEN COALESCE(p.vat_category_code, 'S') = 'S'
      THEN round(round(oi.quantity * oi.price, 2) * COALESCE(p.vat_rate, 7.5) / 100, 2)
      ELSE 0 END
  ), 0) * 100 ELSE 0 END INTO v_live_tax_minor
  FROM public.order_items AS oi
  JOIN public.products AS p ON p.id = oi.product_id AND p.merchant_id = p_merchant_id
  WHERE oi.order_id = v_order_id;
  IF v_live_tax_minor IS DISTINCT FROM v_tax_minor THEN
    RAISE EXCEPTION 'partner_order_tax_changed' USING ERRCODE = 'PBC01';
  END IF;

  -- The storefront writer tolerates small total drift. The invoice
  -- requires the exact subtotal, delivery, and sellable item price snapshots.
  IF NOT EXISTS (
    SELECT 1 FROM public.orders AS o
    WHERE o.id = v_order_id AND o.merchant_id = p_merchant_id
      AND o.currency = 'NGN' AND o.source = 'partner'
      AND o.payment_status = 'unpaid' AND o.shipping_status = 'pending'
      AND COALESCE(o.amount_paid, 0) = 0
      AND o.total = v_payable / 100 AND o.shipping_fee = v_delivery / 100
      AND o.tax_amount = v_tax_minor / 100
      AND o.subtotal = (v_payable - v_delivery - v_tax_minor) / 100
      AND o.selected_quote_id IS NULL AND o.shipping_funding_source IS NULL
  ) OR EXISTS (
    SELECT item.product_id, item.variant_id, item.offer_id, item.quantity, item.price
    FROM jsonb_to_recordset(v_lines) AS item(
      product_id uuid, variant_id uuid, offer_id uuid, quantity integer, price numeric
    )
    EXCEPT ALL
    SELECT oi.product_id, oi.variant_id, oi.product_offer_id, oi.quantity, oi.price
    FROM public.order_items AS oi WHERE oi.order_id = v_order_id
  ) OR (
    SELECT count(*) FROM public.order_items AS oi WHERE oi.order_id = v_order_id
  ) <> jsonb_array_length(v_lines) THEN
    RAISE EXCEPTION 'partner_order_price_or_items_changed' USING ERRCODE = 'PBC01';
  END IF;


  UPDATE public.orders
  SET billing_company_name = 'CrossRem LLC',
      purchase_order_reference = p_partner_order_id
  WHERE id = v_order_id AND merchant_id = p_merchant_id;

  INSERT INTO private.accepted_partner_orders (submission_id, order_id, on_credit)
  VALUES (v_submission.id, v_order_id, true);

  RETURN private.partner_order_receipt(v_submission);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_partner_credit_order(uuid, uuid, text, text, text, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.submit_partner_credit_order(uuid, uuid, text, text, text, jsonb, jsonb)
  TO authenticated;

-- Accepted credit orders have no capture row and must survive claim cleanup.
CREATE OR REPLACE FUNCTION private.expire_unverified_partner_submissions()
RETURNS bigint
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_ids uuid[];
  v_quotes uuid[];
  v_deleted bigint;
BEGIN
  SELECT array_agg(candidate.id) INTO v_ids
  FROM (
    SELECT s.id
    FROM private.partner_delivery_quotes AS q
    JOIN private.partner_order_submissions AS s ON s.quote_id = q.id
    WHERE q.expires_at < now() - interval '7 days'
      AND s.received_at < now() - interval '7 days'
      AND NOT EXISTS (
        SELECT 1 FROM private.partner_payment_captures AS c WHERE c.submission_id = s.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM private.accepted_partner_orders AS a WHERE a.submission_id = s.id
      )
    ORDER BY q.expires_at, q.id
    LIMIT 1000
    FOR UPDATE OF q, s SKIP LOCKED
  ) AS candidate;

  -- The fresh snapshot sees a capture that committed before the lock.
  WITH removed AS (
    DELETE FROM private.partner_order_submissions AS s
    WHERE s.id = ANY(v_ids)
      AND NOT EXISTS (
        SELECT 1 FROM private.partner_payment_captures AS c WHERE c.submission_id = s.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM private.accepted_partner_orders AS a WHERE a.submission_id = s.id
      )
    RETURNING s.quote_id
  )
  SELECT array_agg(quote_id), count(*) INTO v_quotes, v_deleted FROM removed;

  -- The quote locks also block late intake until these quotes are gone.
  DELETE FROM private.partner_delivery_quotes WHERE id = ANY(v_quotes);
  RAISE LOG 'partner_unverified_submission_expiry deleted=% batch_full=%',
    v_deleted, COALESCE(cardinality(v_ids), 0) = 1000;
  RETURN v_deleted;
END;
$$;
