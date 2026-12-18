-- Lock an existing merchant amendment config row FOR SHARE before taking the
-- payment advisory and order locks in resolve_paid_order_checkout_capture so
-- capture exception inserts serialize with legacy config upgrades under the
-- global lock order (config -> advisory -> transactions -> orders), then run
-- the one-time active legacy config upgrade after all updated functions exist.
CREATE OR REPLACE FUNCTION public.resolve_paid_order_checkout_capture(
  p_reference text, p_verified jsonb, p_platform_fee_minor bigint
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  b private.paid_order_checkout_capture_bindings%ROWTYPE;
  t public.transactions%ROWTYPE;
  o public.orders%ROWTYPE;
  v_order_id uuid;
  v_merchant_id uuid;
  v_conflict text;
  v_outcome text;
  v_retained_shipping_minor bigint;
  v_original_capture text;
  v_bound_fee bigint;
  v_integration text;
  v_principal numeric;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'verified_capture_worker_required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO b FROM private.paid_order_checkout_capture_bindings WHERE reference = p_reference;
  SELECT * INTO t FROM public.transactions WHERE gateway_reference = p_reference
    AND gateway = 'paystack' AND transaction_type = 'payment';
  v_order_id := COALESCE(b.order_id, t.order_id);
  IF v_order_id IS NULL OR (b.reference IS NULL AND NOT EXISTS (
    SELECT 1 FROM private.paid_order_amendments WHERE order_id = v_order_id
  )) THEN RETURN NULL; END IF;

  -- Serialize capture-exception writes with merchant config transitions when a
  -- config row exists, keeping config -> advisory -> transactions -> orders.
  SELECT merchant_id INTO v_merchant_id FROM public.orders WHERE id = v_order_id;
  IF v_merchant_id IS NOT NULL THEN
    PERFORM 1 FROM private.paid_order_amendment_config WHERE merchant_id = v_merchant_id FOR SHARE;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('baci_order_payment:' || v_order_id::text, 0));
  -- Match the existing completion lock order for an already-registered payment.
  SELECT * INTO t FROM public.transactions WHERE gateway_reference = p_reference
    AND gateway = 'paystack' AND transaction_type = 'payment' FOR UPDATE;
  SELECT * INTO o FROM public.orders WHERE id = v_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT e.details->>'captureId' INTO v_original_capture
  FROM private.paid_order_amendments a JOIN private.paid_order_amendment_events e
    ON e.amendment_id = a.id AND e.event_type = 'confirmed'
  WHERE a.order_id = o.id;
  IF b.reference IS NULL AND v_original_capture IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT outcome INTO v_outcome FROM private.paid_order_checkout_capture_exceptions WHERE reference = p_reference;
  IF FOUND THEN RETURN jsonb_build_object('outcome', v_outcome); END IF;
  v_integration := COALESCE(p_verified->>'integration',
    CASE WHEN b.integration_wallet_checkout THEN p_verified->>'configured_integration' END);
  IF b.integration_wallet_checkout THEN
    v_bound_fee := private.paystack_amendment_checkout_fee(p_verified,b.expected_amount_minor);
  END IF;
  IF COALESCE(p_verified->>'amount','') ~ '^[1-9][0-9]{0,14}$' THEN
    v_principal := (p_verified->>'amount')::numeric - COALESCE(v_bound_fee,0);
  END IF;
  IF b.reference IS NOT NULL AND v_integration IS NULL THEN
    -- The lookup response can lack this field. Wait for a signed event
    -- that identifies the integration instead of permanently tagging it.
    RETURN jsonb_build_object('outcome', 'awaiting_evidence');
  END IF;
  IF p_verified->>'status' IS DISTINCT FROM 'success' OR p_verified->>'reference' IS DISTINCT FROM p_reference
    OR COALESCE(p_verified->>'id','') !~ '^[1-9][0-9]{0,19}$'
    OR COALESCE(p_verified->>'amount','') !~ '^[1-9][0-9]{0,14}$' THEN
    v_conflict := 'invalid_verified_capture';
  ELSIF b.reference IS NOT NULL AND (
    v_integration IS DISTINCT FROM b.provider_integration_id::text
    OR p_verified->>'currency' IS DISTINCT FROM b.currency
    OR v_principal IS DISTINCT FROM b.expected_amount_minor::numeric
    OR (b.integration_wallet_checkout AND v_bound_fee IS NULL)
    OR p_verified->>'channel' IS DISTINCT FROM 'card'
  ) THEN
    v_conflict := 'claim_evidence_mismatch';
  ELSIF t.id IS NOT NULL AND (
    t.order_id IS DISTINCT FROM o.id OR t.merchant_id IS DISTINCT FROM o.merchant_id
    OR p_verified->>'currency' IS DISTINCT FROM t.currency
    OR v_principal <> t.amount * 100
  ) THEN
    v_conflict := 'transaction_evidence_mismatch';
  END IF;

  -- The original capture can be replayed without reclassifying it as
  -- unapplied after its order gets amended.
  IF v_conflict IS NULL AND v_original_capture = t.id::text THEN
    RETURN jsonb_build_object('outcome','original_replay');
  END IF;

  IF v_conflict IS NULL AND t.id IS NOT NULL AND t.status = 'completed'
    AND t.gateway_response->>'id' = p_verified->>'id'
    AND v_original_capture IS NULL THEN
    RETURN jsonb_strip_nulls(jsonb_build_object('outcome', 'ready','customerFeeMinor',v_bound_fee));
  END IF;

  IF v_conflict IS NOT NULL OR v_original_capture IS NOT NULL
     OR b.order_fingerprint IS DISTINCT FROM private.paid_order_checkout_fingerprint(o)
     OR o.payment_status NOT IN ('unpaid','pending') OR COALESCE(o.amount_paid,0) <> 0
     OR o.cancelled_at IS NOT NULL OR o.shipping_status NOT IN ('pending','processing')
     OR EXISTS (SELECT 1 FROM public.transactions x WHERE x.order_id = o.id
       AND x.transaction_type = 'payment' AND x.status IN ('success','completed','refund_pending','refunded')
       AND x.id IS DISTINCT FROM t.id) THEN
    v_outcome := CASE WHEN v_conflict IS NULL THEN 'unapplied' ELSE 'review' END;
    INSERT INTO private.paid_order_checkout_capture_exceptions(
      reference, order_id, outcome, reason, provider_transaction_id, provider_integration_id, amount_minor, currency
    ) VALUES (p_reference, o.id, v_outcome, COALESCE(v_conflict,'order_no_longer_payable'),
      left(p_verified->>'id',32), left(v_integration,32),
      left(p_verified->>'amount',32), left(p_verified->>'currency',12));
    RETURN jsonb_build_object('outcome',v_outcome);
  END IF;

  IF t.id IS NULL THEN
    IF p_platform_fee_minor IS NULL OR p_platform_fee_minor < 0
      OR p_platform_fee_minor > b.expected_amount_minor THEN
      RAISE EXCEPTION 'invalid_capture_platform_fee' USING ERRCODE = '22023';
    END IF;
    v_retained_shipping_minor := least(
      round(private.gigl_order_remaining_retained_shipping(o.id, o.merchant_id) * 100)::bigint,
      b.expected_amount_minor - p_platform_fee_minor
    );
    INSERT INTO public.transactions(
      merchant_id, order_id, transaction_type, amount, currency, status, gateway,
      gateway_reference, platform_fee, merchant_amount, metadata
    ) VALUES (
      o.merchant_id,o.id,'payment',b.expected_amount_minor::numeric / 100,b.currency,'pending','paystack',
      p_reference,p_platform_fee_minor::numeric / 100,
      (b.expected_amount_minor - p_platform_fee_minor - v_retained_shipping_minor)::numeric / 100,
      jsonb_build_object('order_checkout_capture_binding',true)
    );
  END IF;
  RETURN jsonb_strip_nulls(jsonb_build_object('outcome', 'ready','customerFeeMinor',v_bound_fee));
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_paid_order_checkout_capture(text,jsonb,bigint)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.resolve_paid_order_checkout_capture(text,jsonb,bigint)
  TO service_role;

-- Upgrade any existing active legacy-pilot merchant config row that has no
-- open legacy amendment, checkout claim, capture exception, unallocated bank
-- evidence, or pending offline disbursement. Explicit enabled = false kill-switch
-- overrides and empty-scenario capture-only rows are preserved untouched.
CREATE FUNCTION private.upgrade_active_legacy_paid_order_amendment_configs()
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_candidate_merchants uuid[] := ARRAY[]::uuid[];
  v_candidate_row record;
BEGIN
  -- Lock candidate legacy config rows in deterministic merchant_id order first
  -- and retain their exact IDs so any concurrent FOR SHARE confirm/checkout/
  -- capture-resolver transaction commits before the follow-up UPDATE takes a
  -- fresh READ COMMITTED snapshot, and configs enabled after this snapshot are
  -- not swept in without holding their row lock.
  FOR v_candidate_row IN
    SELECT c.merchant_id
    FROM private.paid_order_amendment_config c
    WHERE c.enabled
      AND cardinality(c.scenarios) > 0
      AND NOT private.merchant_recorded_amendments_enabled(c.scenarios)
    ORDER BY c.merchant_id
    FOR UPDATE
  LOOP
    v_candidate_merchants := array_append(v_candidate_merchants, v_candidate_row.merchant_id);
  END LOOP;

  IF cardinality(v_candidate_merchants) = 0 THEN
    RETURN;
  END IF;

  UPDATE private.paid_order_amendment_config c
  SET enabled = true,
      version = c.version + 1,
      scenarios = private.default_merchant_recorded_amendment_scenarios(),
      checkout_capture_enabled = false,
      integration_wallet_checkout = false
  WHERE c.merchant_id = ANY(v_candidate_merchants)
    AND c.enabled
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
      SELECT 1
      FROM private.paid_order_checkout_capture_bindings b
      JOIN public.transactions t
        ON t.order_id = b.order_id AND t.gateway_reference = b.reference
      WHERE t.merchant_id = c.merchant_id
        AND t.transaction_type = 'payment'
        AND t.gateway = 'paystack'
        AND t.status IN ('pending', 'processing')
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
