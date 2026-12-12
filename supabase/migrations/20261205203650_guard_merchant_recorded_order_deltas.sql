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
  -- Serialize opted-in ledger writes with confirmation, including direct writers.
  PERFORM 1 FROM public.orders o WHERE o.id IN (prior_order,next_order) AND (
    EXISTS (SELECT 1 FROM private.paid_order_verified_funding f WHERE f.order_id = o.id)
    OR EXISTS (SELECT 1 FROM private.paid_order_amendment_config c
      WHERE c.merchant_id = o.merchant_id AND c.enabled AND private.merchant_recorded_amendments_enabled(c.scenarios))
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

CREATE OR REPLACE FUNCTION private.guard_paid_order_bank_allocation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  entry private.paid_order_bank_evidence%ROWTYPE;
  account uuid;
  method text;
BEGIN
  IF TG_OP = 'INSERT' AND private.matches_paid_order_merchant_delta(NEW) THEN RETURN NEW; END IF;
  IF TG_OP <> 'INSERT' AND EXISTS (
    SELECT 1 FROM private.paid_order_bank_evidence WHERE transaction_id = OLD.id
  ) THEN
    IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'bank_evidence_conflict'; END IF;
    IF ROW(NEW.id,NEW.order_id,NEW.merchant_id,NEW.gateway_reference,NEW.amount,NEW.currency,NEW.gateway,NEW.transaction_type)
       IS DISTINCT FROM ROW(OLD.id,OLD.order_id,OLD.merchant_id,OLD.gateway_reference,OLD.amount,OLD.currency,OLD.gateway,OLD.transaction_type)
       OR (OLD.transaction_type = 'refund' AND ROW(NEW.metadata->>'payment_transaction_id',NEW.metadata->>'method')
         IS DISTINCT FROM ROW(OLD.metadata->>'payment_transaction_id',OLD.metadata->>'method'))
       OR (NEW.status IS DISTINCT FROM OLD.status AND NOT (
         OLD.transaction_type = 'payment' AND OLD.status IN ('completed','refund_pending')
         AND NEW.status IN ('refund_pending','refunded')
       )) THEN
      RAISE EXCEPTION 'bank_evidence_conflict';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NEW.order_id IS NULL OR NEW.gateway IS DISTINCT FROM 'manual' THEN RETURN NEW; END IF;
  IF NEW.transaction_type = 'refund' THEN
    IF EXISTS (SELECT 1 FROM private.paid_order_verified_refund_evidence r
      WHERE transaction_id = NEW.id AND order_id = NEW.order_id
        AND payment_id::text = NEW.metadata->>'payment_transaction_id'
        AND purpose = 'cancellation' AND r.method = NEW.metadata->>'method'
        AND amount_minor = NEW.amount * 100 AND NEW.status = 'completed' AND NEW.currency = 'NGN'
        AND NEW.gateway_reference = 'verified-refund:' || id) THEN RETURN NEW; END IF;
    IF EXISTS (SELECT 1 FROM private.paid_order_bank_evidence
      WHERE transaction_id::text = NEW.metadata->>'payment_transaction_id' AND allocation = 'top_up')
      AND NOT EXISTS (SELECT 1 FROM private.paid_order_bank_evidence
        WHERE transaction_id = NEW.id AND allocation = 'cancellation_refund' AND order_id = NEW.order_id) THEN
      RAISE EXCEPTION 'bank_disbursement_evidence_required';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.transaction_type <> 'payment' OR NEW.status <> 'completed' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND ROW(NEW.id,NEW.order_id,NEW.merchant_id,NEW.gateway,NEW.gateway_reference,
      NEW.transaction_type,NEW.status,NEW.amount,NEW.currency,NEW.metadata->>'payment_method')
    IS NOT DISTINCT FROM ROW(OLD.id,OLD.order_id,OLD.merchant_id,OLD.gateway,OLD.gateway_reference,
      OLD.transaction_type,OLD.status,OLD.amount,OLD.currency,OLD.metadata->>'payment_method') THEN RETURN NEW; END IF;
  SELECT bank_account_id INTO account FROM private.paid_order_amendment_config WHERE merchant_id = NEW.merchant_id;
  IF account IS NULL THEN RETURN NEW; END IF;
  method := lower(COALESCE(NEW.metadata->>'payment_method',''));
  IF method IN ('cash','pos') AND NOT EXISTS (
    SELECT 1 FROM private.paid_order_amendments WHERE order_id = NEW.order_id
  ) THEN RETURN NEW; END IF;
  IF COALESCE(NEW.gateway_reference,'') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'bank_evidence_required';
  END IF;
  PERFORM 1 FROM public.orders WHERE id = NEW.order_id FOR UPDATE;
  SELECT * INTO entry FROM private.paid_order_bank_evidence
  WHERE id = NEW.gateway_reference::uuid AND merchant_id = NEW.merchant_id
    AND (account_id = account OR (collection_method IN ('cash','pos') AND EXISTS (
      SELECT 1 FROM private.paid_order_amendment_config c
      WHERE c.merchant_id = NEW.merchant_id AND c.verified_cash_pos_enabled)))
    AND (bound_order_id IS NULL OR bound_order_id = NEW.order_id)
    AND direction = 'incoming' AND currency = NEW.currency AND amount_minor = NEW.amount * 100 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'bank_evidence_required'; END IF;
  IF entry.allocation = 'top_up' AND entry.order_id = NEW.order_id AND entry.transaction_id = NEW.id
    AND entry.collection_method = method THEN
    RETURN NEW;
  END IF;
  IF entry.collection_method <> 'bank_transfer' OR entry.allocation IS NOT NULL OR EXISTS (
    SELECT 1 FROM private.paid_order_amendments WHERE order_id = NEW.order_id
  ) THEN RAISE EXCEPTION 'bank_evidence_conflict'; END IF;
  UPDATE private.paid_order_bank_evidence SET allocation = 'ordinary', order_id = NEW.order_id,
    transaction_id = NEW.id WHERE id = entry.id;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.guard_verified_funding_amendment_cancellation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF ((NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at AND NEW.cancelled_at IS NOT NULL)
       OR (NEW.shipping_status IS DISTINCT FROM OLD.shipping_status
         AND NEW.shipping_status IN ('cancelled','canceled')))
    AND EXISTS (SELECT 1 FROM private.paid_order_amendments a
      WHERE a.order_id = OLD.id AND (
        (a.settlement_route = 'verified_funds'
          AND (a.state <> 'cancelled_for_recovery' OR NEW.cancellation_refund_mode IS DISTINCT FROM 'manual'))
        OR (a.settlement_route = 'merchant_recorded' AND EXISTS (
          SELECT 1 FROM private.paid_order_merchant_deltas d WHERE d.amendment_id = a.id
        ))
      )) THEN
    RAISE EXCEPTION 'verified_funding_refund_review_required';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.run_paid_order_amendment_action(p_order_id uuid,p_amendment_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  a private.paid_order_amendments%ROWTYPE;
  prior private.paid_order_amendment_operations%ROWTYPE;
  action text := p_payload->>'action';
  key text := p_payload->>'idempotencyKey';
  reason text := btrim(p_payload->>'reason');
  result jsonb;
  fields text[];
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'amendment_forbidden' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR key IS NULL OR key <> btrim(key)
    OR length(key) NOT BETWEEN 8 AND 128 THEN
    RAISE EXCEPTION 'invalid_amendment_action' USING ERRCODE = '22023';
  END IF;
  fields := CASE action
    WHEN 'record_top_up' THEN ARRAY['evidenceId']
    WHEN 'claim_offline_disbursement' THEN ARRAY['sourceKind','sourceId']
    WHEN 'record_offline_refund' THEN ARRAY['claimId','evidenceId']
    WHEN 'retry_merchant_adjustment' THEN ARRAY['operationId']
    WHEN 'refresh_refund_status' THEN ARRAY['operationId']
    WHEN 'retry_failed_refund' THEN ARRAY['operationId']
    WHEN 'record_verified_lender_refund' THEN ARRAY[]::text[]
    WHEN 'open_verified_cancellation' THEN ARRAY['reason']
    WHEN 'cancel_with_verified_refunds' THEN ARRAY['reason']
    WHEN 'reverse' THEN ARRAY['reason']
    WHEN 'cancel_for_recovery' THEN ARRAY['reason']
  END;
  IF fields IS NULL OR NOT (p_payload ?& fields) OR
    (p_payload - (fields || ARRAY['action','idempotencyKey'])) <> '{}'::jsonb
    OR EXISTS (SELECT 1 FROM jsonb_each(p_payload) f WHERE jsonb_typeof(f.value) <> 'string') THEN
    RAISE EXCEPTION 'invalid_amendment_action' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO a FROM private.paid_order_amendments WHERE id = p_amendment_id AND order_id = p_order_id;
  IF NOT FOUND OR NOT private.can_access_paid_order_amendment(a.merchant_id,'edit') THEN
    RAISE EXCEPTION 'amendment_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF action = 'open_verified_cancellation' THEN
    PERFORM 1 FROM private.paid_order_amendment_config WHERE merchant_id = a.merchant_id FOR SHARE;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('baci_order_payment:' || p_order_id,0));
  PERFORM 1 FROM public.orders WHERE id = p_order_id AND merchant_id = a.merchant_id FOR UPDATE;
  SELECT * INTO a FROM private.paid_order_amendments WHERE id = p_amendment_id;
  IF NOT private.can_access_paid_order_amendment(a.merchant_id,'edit')
    OR (action IN ('claim_offline_disbursement','record_offline_refund','retry_merchant_adjustment',
          'refresh_refund_status','retry_failed_refund','reverse','cancel_for_recovery','record_verified_lender_refund',
          'open_verified_cancellation','cancel_with_verified_refunds')
      AND NOT private.can_access_paid_order_amendment(a.merchant_id,'refund')) THEN
    RAISE EXCEPTION 'amendment_forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO prior FROM private.paid_order_amendment_operations
    WHERE amendment_id = a.id AND idempotency_key = key;
  IF FOUND THEN
    IF prior.request IS DISTINCT FROM p_payload THEN RAISE EXCEPTION 'idempotency_conflict'; END IF;
    RETURN prior.result;
  END IF;
  IF a.settlement_route = 'merchant_recorded' THEN RAISE EXCEPTION 'amendment_ineligible'; END IF;
  IF a.settlement_route = 'verified_funds' AND action NOT IN
    ('record_verified_lender_refund','open_verified_cancellation','cancel_with_verified_refunds',
      'claim_offline_disbursement','record_offline_refund')
  THEN RAISE EXCEPTION 'verified_funding_refund_review_required'; END IF;
  IF a.settlement_route <> 'verified_funds' AND action IN
    ('record_verified_lender_refund','open_verified_cancellation','cancel_with_verified_refunds')
  THEN RAISE EXCEPTION 'amendment_ineligible'; END IF;
  CASE action
    WHEN 'open_verified_cancellation' THEN result := private.open_paid_order_verified_cancellation(a,reason);
    WHEN 'record_verified_lender_refund' THEN result := private.apply_paid_order_verified_refund(a,'downgrade',NULL);
    WHEN 'cancel_with_verified_refunds' THEN result := private.apply_paid_order_verified_refund(a,'cancellation',reason);
    WHEN 'record_top_up' THEN result := private.apply_paid_order_top_up(a,(p_payload->>'evidenceId')::uuid);
    WHEN 'claim_offline_disbursement','record_offline_refund' THEN
      IF a.settlement_route = 'verified_funds' THEN
        result := private.apply_paid_order_verified_bank_return(a,p_payload);
      ELSE
        result := private.apply_paid_order_disbursement(a,p_payload);
      END IF;
    WHEN 'refresh_refund_status','retry_failed_refund','retry_merchant_adjustment' THEN
      result := private.apply_paid_order_refund_operator_action(a,p_payload);
    WHEN 'reverse','cancel_for_recovery' THEN
      IF reason IS NULL OR length(reason) NOT BETWEEN 1 AND 500 THEN
        RAISE EXCEPTION 'invalid_amendment_action' USING ERRCODE = '22023';
      END IF;
      IF a.state NOT IN ('awaiting_payment','awaiting_refund') THEN RAISE EXCEPTION 'amendment_ineligible'; END IF;
      IF EXISTS (SELECT 1 FROM private.paid_order_amendment_refunds
        WHERE amendment_id = a.id AND state NOT IN ('queued','failed','void'))
        OR EXISTS (SELECT 1 FROM private.paid_order_bank_evidence WHERE
          (order_id = a.order_id AND allocation = 'unapplied') OR (bound_order_id = a.order_id AND allocation IS NULL))
        OR EXISTS (SELECT 1 FROM private.paid_order_offline_disbursements WHERE order_id = a.order_id AND evidence_id IS NULL)
        OR EXISTS (SELECT 1 FROM private.paid_order_checkout_capture_exceptions WHERE order_id = a.order_id AND returned_at IS NULL) THEN
        RAISE EXCEPTION 'amendment_payment_open';
      END IF;
      UPDATE private.paid_order_amendment_refunds SET state = 'void' WHERE amendment_id = a.id AND state = 'queued';
      IF action = 'reverse' THEN
        PERFORM private.reverse_paid_order_amendment(a,reason);
      ELSE
        UPDATE private.paid_order_amendments SET state = 'cancelled_for_recovery',hold_fulfillment = false,
          refund_owed_minor = 0,balance_due_minor = 0 WHERE id = a.id;
        IF NOT public.cancel_order_as_merchant(a.order_id,reason,'automatic') THEN
          RAISE EXCEPTION 'amendment_ineligible';
        END IF;
        INSERT INTO private.paid_order_amendment_events(amendment_id,actor_id,event_type,details)
        VALUES (a.id,auth.uid(),'cancelled_for_recovery',jsonb_build_object('reason',reason));
      END IF;
      result := private.paid_order_amendment_summary(a.order_id);
  END CASE;
  INSERT INTO private.paid_order_amendment_operations(amendment_id,idempotency_key,request,result)
  VALUES (a.id,key,p_payload,result);
  RETURN result;
END;
$$;
