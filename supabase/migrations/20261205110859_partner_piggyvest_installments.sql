-- Ogabassey partner invoices reserve a disposable account for each exact
-- installment. Legacy PiggyVest invoice requests remain full-balance only.
ALTER TABLE public.piggyvest_order_account_requests
  ADD COLUMN partner_installment_key text;

CREATE FUNCTION private.keep_partner_piggyvest_requests_scoped()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.merchant_id = '6b5cb8a4-5575-456c-b936-8cdfae30db74'
     AND NEW.partner_installment_key IS NULL
     AND private.is_accepted_partner_credit_order(NEW.order_id) THEN
    RAISE EXCEPTION 'partner_invoice_requires_installment_request' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.keep_partner_piggyvest_requests_scoped()
  FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER keep_partner_piggyvest_requests_scoped
  BEFORE INSERT ON public.piggyvest_order_account_requests
  FOR EACH ROW EXECUTE FUNCTION private.keep_partner_piggyvest_requests_scoped();

CREATE FUNCTION public.request_partner_piggyvest_installment(
  p_merchant_id uuid, p_order_id uuid, p_connection_id text,
  p_amount_minor bigint, p_idempotency_hash text, p_route_proof jsonb
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  -- Same Ogabassey invoice wallet and expiry as the merchant invoice route.
  wallet constant text := '01KANDA7A3TBX63MW1HXH7CPRF';
  expiry_minutes constant integer := 4320;
  invoice public.orders%ROWTYPE;
  attempt public.piggyvest_order_account_requests%ROWTYPE;
  balance numeric;
BEGIN
  IF p_merchant_id IS DISTINCT FROM '6b5cb8a4-5575-456c-b936-8cdfae30db74'::uuid
     OR p_amount_minor IS NULL OR p_amount_minor <= 0
     OR p_idempotency_hash IS NULL OR p_idempotency_hash !~ '^[a-f0-9]{64}$'
     OR p_connection_id IS NULL OR p_connection_id !~ '^[a-z0-9][a-z0-9_-]{0,79}$'
     OR pg_column_size(p_route_proof) > 4096
     OR private.verify_shipping_quote_route_proof(
       p_route_proof, 'request_partner_piggyvest_installment', p_order_id, p_merchant_id
     ) IS DISTINCT FROM true
     OR (p_route_proof->>'payload_text')::jsonb IS DISTINCT FROM jsonb_build_object(
       'connection_id', p_connection_id, 'amount_minor', p_amount_minor,
       'idempotency_hash', p_idempotency_hash
     ) THEN
    RAISE EXCEPTION 'invalid_partner_piggyvest_installment_proof' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('baci_order_payment:' || p_order_id::text, 0));
  SELECT o.* INTO invoice
  FROM public.orders o
  JOIN private.accepted_partner_orders a ON a.order_id = o.id AND a.on_credit
  JOIN private.partner_order_submissions s ON s.id = a.submission_id AND s.merchant_id = o.merchant_id
  WHERE o.id = p_order_id AND o.merchant_id = p_merchant_id AND s.connection_id = p_connection_id
  FOR UPDATE OF o;
  IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;

  SELECT * INTO attempt FROM public.piggyvest_order_account_requests
  WHERE order_id = p_order_id AND partner_installment_key = p_idempotency_hash;
  IF FOUND THEN
    IF attempt.expected_amount_kobo <> p_amount_minor THEN
      RETURN jsonb_build_object('outcome', 'conflict');
    END IF;
    IF attempt.status = 'paid' THEN
      RETURN jsonb_build_object('outcome', 'paid');
    END IF;
  END IF;

  IF invoice.cancelled_at IS NOT NULL
     OR invoice.shipping_status IN ('cancelled', 'canceled')
     OR invoice.payment_status NOT IN ('unpaid', 'pending', 'partially_paid')
     OR invoice.currency IS DISTINCT FROM 'NGN'
     OR invoice.payment_method IS DISTINCT FROM 'invoice'
     OR (upper(btrim(coalesce(invoice.shipping_provider, ''))) = 'GIGL'
       AND invoice.shipping_funding_source = 'customer_checkout'
       AND invoice.shipping_platform_retained_amount > 0) THEN
    RETURN jsonb_build_object('outcome', 'closed');
  END IF;

  balance := private.credit_direct_net_payable(
    invoice.id, invoice.merchant_id, invoice.total, invoice.amount_paid,
    invoice.wallet_amount_used, invoice.payment_status);
  IF p_amount_minor > round(balance * 100) THEN
    RETURN jsonb_build_object('outcome', 'amount_exceeds_balance');
  END IF;

  IF attempt.id IS NOT NULL THEN
    IF attempt.status IN ('received', 'review') THEN
      RETURN jsonb_build_object('outcome', attempt.status);
    END IF;
    IF attempt.expires_at <= now() OR attempt.status IN ('failed', 'superseded') THEN
      RETURN jsonb_build_object('outcome', 'expired');
    END IF;
    IF attempt.status = 'active' THEN
      RETURN jsonb_build_object('outcome', 'active', 'account', jsonb_build_object(
        'account_number', attempt.account_number, 'bank_name', attempt.bank_name,
        'account_name', attempt.account_name, 'expires_at', attempt.expires_at));
    END IF;
    RETURN jsonb_build_object('outcome', 'pending');
  END IF;

  IF EXISTS (SELECT 1 FROM public.piggyvest_order_account_requests
    WHERE order_id = p_order_id AND (
      status IN ('received', 'review')
      OR (status IN ('requested', 'active') AND expires_at > now())
    )) THEN
    RETURN jsonb_build_object('outcome', 'in_progress');
  END IF;

  INSERT INTO public.piggyvest_order_account_requests (
    order_id, merchant_id, reference, wallet_id, expected_amount_kobo,
    expires_at, partner_installment_key
  ) VALUES (
    p_order_id, p_merchant_id,
    'BACI-PVINV-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 20)),
    wallet, p_amount_minor, now() + make_interval(mins => expiry_minutes), p_idempotency_hash
  ) RETURNING * INTO attempt;
  RETURN jsonb_build_object('outcome', 'created', 'reference', attempt.reference,
    'wallet_id', wallet, 'expiry_minutes', expiry_minutes);
END;
$$;
REVOKE ALL ON FUNCTION public.request_partner_piggyvest_installment(uuid, uuid, text, bigint, text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.request_partner_piggyvest_installment(uuid, uuid, text, bigint, text, jsonb)
  TO anon, authenticated;

-- Partial installments commit the payment, order balance and direct settlement
-- together. The last installment still uses standard order finalization.
CREATE FUNCTION public.apply_partner_piggyvest_installment(p_request_id uuid)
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
  IF invoice.payment_status = 'paid' AND EXISTS (
    SELECT 1 FROM public.transactions t WHERE t.order_id = attempt.order_id
      AND t.merchant_id = attempt.merchant_id AND t.gateway = 'piggyvest'
      AND t.gateway_reference = attempt.received_reference AND t.status = 'completed'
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

CREATE FUNCTION public.fail_partner_piggyvest_installment(
  p_merchant_id uuid, p_order_id uuid, p_connection_id text,
  p_reference text, p_route_proof jsonb
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_merchant_id IS DISTINCT FROM '6b5cb8a4-5575-456c-b936-8cdfae30db74'::uuid
     OR p_reference IS NULL OR p_reference !~ '^BACI-PVINV-[A-F0-9]{20}$'
     OR p_connection_id IS NULL OR p_connection_id !~ '^[a-z0-9][a-z0-9_-]{0,79}$'
     OR pg_column_size(p_route_proof) > 4096
     OR private.verify_shipping_quote_route_proof(
       p_route_proof, 'fail_partner_piggyvest_installment', p_order_id, p_merchant_id
     ) IS DISTINCT FROM true
     OR (p_route_proof->>'payload_text')::jsonb IS DISTINCT FROM jsonb_build_object(
       'connection_id', p_connection_id, 'reference', p_reference
     ) THEN RAISE EXCEPTION 'invalid_partner_piggyvest_failure_proof' USING ERRCODE = '42501'; END IF;
  UPDATE public.piggyvest_order_account_requests r SET status = 'failed', updated_at = now()
  WHERE r.order_id = p_order_id AND r.merchant_id = p_merchant_id
    AND r.reference = p_reference AND r.partner_installment_key IS NOT NULL AND r.status = 'requested'
    AND EXISTS (
      SELECT 1 FROM private.accepted_partner_orders a JOIN private.partner_order_submissions s
        ON s.id = a.submission_id
      WHERE a.order_id = r.order_id AND a.on_credit
        AND s.merchant_id = p_merchant_id AND s.connection_id = p_connection_id
    );
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.fail_partner_piggyvest_installment(uuid, uuid, text, text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fail_partner_piggyvest_installment(uuid, uuid, text, text, jsonb)
  TO anon, authenticated;
