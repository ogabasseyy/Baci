CREATE OR REPLACE FUNCTION private.apply_paid_order_top_up(a private.paid_order_amendments, p_evidence_id uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  entry private.paid_order_bank_evidence%ROWTYPE;
  payment_id uuid := gen_random_uuid();
BEGIN
  SELECT e.* INTO entry FROM private.paid_order_bank_evidence e
  JOIN private.paid_order_amendment_config c ON c.merchant_id = e.merchant_id
    AND ((e.collection_method = 'bank_transfer' AND c.bank_account_id = e.account_id)
      OR (e.collection_method IN ('cash','pos') AND (
        c.verified_cash_pos_enabled OR (
          c.staff_tender_enabled AND e.bound_order_id = a.order_id
          AND a.request_payload->'staffTopUp'->>'method' = e.collection_method
        )
      )))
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
