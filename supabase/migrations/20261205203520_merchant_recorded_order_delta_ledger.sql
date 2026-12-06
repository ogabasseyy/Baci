-- Merchant-recorded amendments attest only the difference. The journal binds
-- that attestation to the one ledger entry the confirmation may insert.
CREATE TABLE private.paid_order_merchant_deltas (
  amendment_id uuid PRIMARY KEY REFERENCES private.paid_order_amendments(id),
  merchant_id uuid NOT NULL REFERENCES public.merchants(id),
  transaction_id uuid NOT NULL UNIQUE
    REFERENCES public.transactions(id) DEFERRABLE INITIALLY DEFERRED,
  amount_minor bigint NOT NULL CHECK (amount_minor <> 0),
  method text NOT NULL CHECK (method IN ('cash','bank_transfer','pos')),
  receipt_reference text,
  CHECK ((method = 'cash' AND receipt_reference IS NULL)
    OR (method <> 'cash' AND receipt_reference IS NOT NULL
      AND receipt_reference ~ '^[A-Z0-9][A-Z0-9_.:/-]{7,99}$')),
  UNIQUE (merchant_id, method, receipt_reference)
);
ALTER TABLE private.paid_order_merchant_deltas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.paid_order_merchant_deltas FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER paid_order_merchant_deltas_immutable
BEFORE UPDATE OR DELETE ON private.paid_order_merchant_deltas
FOR EACH ROW EXECUTE FUNCTION private.reject_paid_order_amendment_history_rewrite();

CREATE FUNCTION private.merchant_recorded_amendments_enabled(p_scenarios text[])
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM unnest(p_scenarios) s WHERE s LIKE 'merchant_recorded:%');
$$;

CREATE FUNCTION private.merchant_recorded_order_funding(o public.orders)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT CASE WHEN o.payment_status = 'paid'
      AND o.currency = 'NGN' AND o.total > 0
      AND o.amount_paid IS NOT DISTINCT FROM o.total
      AND NOT EXISTS (SELECT 1 FROM private.paid_order_checkout_claims WHERE order_id = o.id)
      AND NOT EXISTS (SELECT 1 FROM private.paid_order_checkout_capture_exceptions
        WHERE order_id = o.id AND returned_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM private.paid_order_bank_evidence e
        WHERE (e.order_id = o.id AND e.allocation = 'unapplied')
          OR (e.bound_order_id = o.id AND e.allocation IS NULL))
      AND NOT EXISTS (SELECT 1 FROM public.transactions t WHERE t.order_id = o.id
        AND (t.transaction_type = 'refund'
          OR (t.transaction_type = 'payment' AND t.status IN ('pending','processing'))))
    THEN private.paid_order_verified_capture_digest(o.id,o.merchant_id,
      ARRAY(SELECT t.id FROM public.transactions t WHERE t.order_id = o.id
        AND t.transaction_type = 'payment' AND t.status IN ('completed','success') ORDER BY t.id),
      o.total)
  END;
$$;

CREATE FUNCTION private.matches_paid_order_merchant_delta(t public.transactions)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM private.paid_order_merchant_deltas d
    JOIN private.paid_order_amendments a ON a.id = d.amendment_id
    WHERE d.transaction_id = t.id AND d.merchant_id = t.merchant_id
      AND a.merchant_id = t.merchant_id AND a.order_id = t.order_id
      AND a.settlement_route = 'merchant_recorded' AND a.state = 'settled'
      AND t.gateway = 'manual' AND t.currency = 'NGN' AND t.status = 'completed'
      AND t.gateway_reference = 'amendment-delta:' || a.id
      AND t.transaction_type = CASE WHEN d.amount_minor > 0 THEN 'payment' ELSE 'refund' END
      AND t.amount * 100 = abs(d.amount_minor)
      AND t.metadata->>'paid_order_amendment_id' = a.id::text
      AND t.metadata->>'payment_method' = d.method
  );
$$;

CREATE FUNCTION private.record_paid_order_merchant_delta(
  a private.paid_order_amendments, p_amount_minor bigint, p_delta jsonb
) RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_method text := p_delta->>'method';
  v_receipt text := upper(btrim(p_delta->>'receiptReference'));
  v_transaction_id uuid := gen_random_uuid();
BEGIN
  IF a.settlement_route <> 'merchant_recorded' OR a.state <> 'settled'
    OR a.actor_id IS DISTINCT FROM auth.uid() OR p_amount_minor = 0
    OR NOT private.can_access_paid_order_amendment(a.merchant_id,'edit')
    OR (p_amount_minor < 0 AND NOT private.can_access_paid_order_amendment(a.merchant_id,'refund')) THEN
    RAISE EXCEPTION 'amendment_forbidden' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_delta) IS DISTINCT FROM 'object' OR NOT COALESCE(
    p_delta = '{"method":"cash"}'::jsonb OR (
      v_method IN ('bank_transfer','pos')
      AND (p_delta - ARRAY['method','receiptReference']) = '{}'::jsonb
      AND jsonb_typeof(p_delta->'receiptReference') = 'string'
      AND btrim(p_delta->>'receiptReference') ~ '^[A-Za-z0-9][A-Za-z0-9_.:/-]{7,99}$'
    ),false) THEN
    RAISE EXCEPTION 'invalid_amendment_confirmation' USING ERRCODE = '22023';
  END IF;
  INSERT INTO private.paid_order_merchant_deltas(
    amendment_id,merchant_id,transaction_id,amount_minor,method,receipt_reference
  ) VALUES (a.id,a.merchant_id,v_transaction_id,p_amount_minor,v_method,v_receipt)
  ON CONFLICT (merchant_id,method,receipt_reference) DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'amendment_delta_receipt_used'; END IF;

  INSERT INTO public.transactions(
    id,merchant_id,order_id,transaction_type,status,amount,currency,gateway,gateway_reference,metadata
  ) VALUES (
    v_transaction_id,a.merchant_id,a.order_id,
    CASE WHEN p_amount_minor > 0 THEN 'payment' ELSE 'refund' END,'completed',
    abs(p_amount_minor)::numeric / 100,'NGN','manual','amendment-delta:' || a.id,
    jsonb_build_object('paid_order_amendment_id',a.id,'payment_method',v_method,'method',v_method)
  );
  RETURN jsonb_strip_nulls(jsonb_build_object('transactionId',v_transaction_id,
    'amountMinor',abs(p_amount_minor),'method',v_method,'receiptReference',v_receipt));
END;
$$;

REVOKE ALL ON FUNCTION private.merchant_recorded_amendments_enabled(text[]),
  private.merchant_recorded_order_funding(public.orders),
  private.matches_paid_order_merchant_delta(public.transactions),
  private.record_paid_order_merchant_delta(private.paid_order_amendments,bigint,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
