CREATE OR REPLACE FUNCTION public.apply_partner_piggyvest_installment(p_request_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  attempt public.piggyvest_order_account_requests%ROWTYPE;
  invoice public.orders%ROWTYPE;
  balance numeric;
  payment numeric;
  payment_id uuid;
BEGIN
  IF (SELECT auth.role()) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'service_role_required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO attempt FROM public.piggyvest_order_account_requests
  WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND OR attempt.partner_installment_key IS NULL
     OR attempt.merchant_id <> '6b5cb8a4-5575-456c-b936-8cdfae30db74'::uuid THEN
    RETURN 'review';
  END IF;
  IF attempt.status = 'paid' AND attempt.transaction_id IS NOT NULL THEN RETURN 'applied'; END IF;
  IF attempt.status <> 'received' OR nullif(btrim(attempt.received_reference), '') IS NULL
     OR attempt.received_amount_kobo IS DISTINCT FROM attempt.expected_amount_kobo THEN
    RETURN 'review';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('baci_order_payment:' || attempt.order_id::text, 0));
  SELECT * INTO invoice FROM public.orders
  WHERE id = attempt.order_id AND merchant_id = attempt.merchant_id FOR UPDATE;
  IF NOT FOUND OR NOT private.is_accepted_partner_credit_order(attempt.order_id)
     OR invoice.cancelled_at IS NOT NULL OR invoice.shipping_status IN ('cancelled', 'canceled')
     OR invoice.payment_method IS DISTINCT FROM 'invoice' OR invoice.currency IS DISTINCT FROM 'NGN' THEN
    RETURN 'review';
  END IF;
  -- Standard completion can have committed on a previous worker attempt
  -- with side effects still pending. Reuse that exact transaction for replay.
  -- Inventory rollback restores the previous statuses but leaves amount_paid
  -- and the final transaction committed. Never replay a partial settlement.
  IF invoice.payment_status IN ('paid', 'pending', 'unpaid', 'partially_paid')
     AND invoice.amount_paid = invoice.total AND EXISTS (
    SELECT 1 FROM public.transactions t WHERE t.order_id = attempt.order_id
      AND t.merchant_id = attempt.merchant_id AND t.gateway = 'piggyvest'
      AND t.gateway_reference = attempt.received_reference AND t.status = 'completed'
      AND t.transaction_type = 'payment' AND t.currency = 'NGN'
      AND t.amount * 100 = attempt.received_amount_kobo
      AND t.metadata->>'piggyvest_invoice_installment' IS DISTINCT FROM 'true'
      AND t.metadata->>'piggyvest_account_number' = attempt.account_number
      AND t.metadata->>'piggyvest_order_account_request_id' = attempt.id::text
  ) THEN RETURN 'final'; END IF;
  IF invoice.payment_status NOT IN ('pending', 'unpaid', 'partially_paid') THEN RETURN 'review'; END IF;

  balance := private.credit_direct_net_payable(invoice.id, invoice.merchant_id, invoice.total,
    invoice.amount_paid, invoice.wallet_amount_used, invoice.payment_status);
  payment := attempt.received_amount_kobo::numeric / 100;
  IF payment > balance THEN RETURN 'review'; END IF;
  IF payment = balance THEN RETURN 'final'; END IF;

  SELECT public.create_payment_transaction(
    p_order_id => invoice.id, p_merchant_id => invoice.merchant_id, p_amount => payment,
    p_currency => 'NGN', p_gateway => 'piggyvest', p_reference => attempt.received_reference,
    p_platform_fee => 0, p_merchant_amount => payment, p_session_id => NULL,
    p_customer_email => invoice.customer_email, p_customer_name => invoice.customer_name,
    p_metadata => jsonb_build_object('piggyvest_order_account_request_id', attempt.id,
      'piggyvest_account_number', attempt.account_number, 'piggyvest_invoice_installment', true)
  ) INTO payment_id;
  UPDATE public.transactions
  SET status = 'completed', updated_at = now(),
      gateway_response = jsonb_build_object('provider', 'piggyvest',
        'reference', attempt.received_reference, 'amount_kobo', attempt.received_amount_kobo)
  WHERE id = payment_id AND gateway = 'piggyvest' AND amount = payment AND status = 'pending'
    AND metadata->>'piggyvest_order_account_request_id' = attempt.id::text;
  IF NOT FOUND THEN RAISE EXCEPTION 'piggyvest_installment_transaction_mismatch'; END IF;

  UPDATE public.orders SET payment_status = 'partially_paid',
    amount_paid = invoice.total - balance + payment, updated_at = now()
  WHERE id = invoice.id;
  PERFORM public.record_merchant_settlement_v2(
    invoice.merchant_id, 'order', invoice.id, 'piggyvest', attempt.received_reference,
    payment, 0, 0, 'Invoice installment via PiggyVest (direct to merchant)',
    jsonb_build_object('piggyvest_order_account_request_id', attempt.id, 'transaction_id', payment_id),
    'direct_to_merchant'
  );
  UPDATE public.piggyvest_order_account_requests
  SET status = 'paid', transaction_id = payment_id, updated_at = now()
  WHERE id = attempt.id;
  RETURN 'applied';
END;
$$;
REVOKE ALL ON FUNCTION public.apply_partner_piggyvest_installment(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.apply_partner_piggyvest_installment(uuid) TO service_role;
