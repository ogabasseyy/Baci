CREATE OR REPLACE FUNCTION private.apply_paid_order_top_up(a private.paid_order_amendments, p_evidence_id uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  entry private.paid_order_bank_evidence%ROWTYPE;
  payment_id uuid := gen_random_uuid();
BEGIN
  SELECT e.* INTO entry FROM private.paid_order_bank_evidence e
  JOIN private.paid_order_amendment_config c ON c.merchant_id = e.merchant_id
    AND ((e.collection_method = 'bank_transfer' AND c.bank_account_id = e.account_id)
      OR (e.collection_method IN ('cash','pos') AND c.verified_cash_pos_enabled))
  WHERE e.id = p_evidence_id AND e.merchant_id = a.merchant_id AND e.direction = 'incoming'
    AND (e.bound_order_id IS NULL OR e.bound_order_id = a.order_id) FOR UPDATE OF e;
  IF NOT FOUND THEN RAISE EXCEPTION 'bank_evidence_required'; END IF;
  IF entry.allocation IS NOT NULL THEN RAISE EXCEPTION 'bank_evidence_conflict'; END IF;
  IF entry.collection_method <> 'bank_transfer' AND (
    a.settlement_route <> 'verified_funds' OR a.state <> 'awaiting_payment'
    OR a.balance_due_minor <> entry.amount_minor OR entry.bound_order_id IS DISTINCT FROM a.order_id
  ) THEN RAISE EXCEPTION 'tender_evidence_required'; END IF;
  IF a.state = 'awaiting_payment' AND a.balance_due_minor = entry.amount_minor AND (
    EXISTS (SELECT 1 FROM private.paid_order_bank_evidence e WHERE e.id <> entry.id AND (
      (e.order_id = a.order_id AND e.allocation = 'unapplied')
      OR (e.bound_order_id = a.order_id AND e.allocation IS NULL AND e.amount_minor <> a.balance_due_minor)
    ))
    OR EXISTS (SELECT 1 FROM private.paid_order_checkout_capture_exceptions
      WHERE order_id = a.order_id AND returned_at IS NULL)
  ) THEN RAISE EXCEPTION 'amendment_payment_open'; END IF;
  IF a.state <> 'awaiting_payment' OR a.balance_due_minor <> entry.amount_minor THEN
    UPDATE private.paid_order_bank_evidence SET order_id = a.order_id, allocation = 'unapplied' WHERE id = entry.id;
    INSERT INTO private.paid_order_amendment_events(amendment_id,actor_id,event_type,details)
    VALUES (a.id,auth.uid(),'bank_funds_unapplied',jsonb_build_object('evidenceId',entry.id,'amountMinor',entry.amount_minor));
    RETURN jsonb_build_object('outcome','unapplied','evidenceId',entry.id);
  END IF;

  UPDATE private.paid_order_bank_evidence SET order_id = a.order_id, allocation = 'top_up',
    transaction_id = payment_id WHERE id = entry.id;
  INSERT INTO public.transactions(id,merchant_id,order_id,transaction_type,amount,currency,status,gateway,gateway_reference,metadata)
  VALUES (payment_id,a.merchant_id,a.order_id,'payment',entry.amount_minor::numeric/100,'NGN','completed',
    'manual',entry.id::text,jsonb_build_object('payment_method',entry.collection_method,'paid_order_amendment_id',a.id));
  UPDATE private.paid_order_amendments SET state = 'settled', balance_due_minor = 0, hold_fulfillment = false WHERE id = a.id;
  UPDATE public.orders SET amount_paid = amount_paid + entry.amount_minor::numeric/100, payment_status = 'paid'
  WHERE id = a.order_id;
  INSERT INTO private.paid_order_amendment_events(amendment_id,actor_id,event_type,details)
  VALUES (a.id,auth.uid(),'top_up_recorded',jsonb_build_object('evidenceId',entry.id,'transactionId',payment_id,
    'amountMinor',entry.amount_minor,'method',entry.collection_method));
  RETURN private.paid_order_amendment_summary(a.order_id);
END;
$$;

CREATE OR REPLACE FUNCTION private.guard_paid_order_bank_allocation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  entry private.paid_order_bank_evidence%ROWTYPE;
  account uuid;
  method text;
BEGIN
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
