CREATE INDEX transactions_santa_authorized_review_idx ON public.transactions (updated_at, id)
  WHERE order_id IS NULL AND gateway = 'paystack' AND transaction_type = 'payment'
    AND status IN ('pending', 'completed') AND metadata->>'transaction_type' = 'savings_auto_debit'
    AND metadata->>'santa_dispatch_state' = 'dispatch_authorized';

-- File the operator review before any network lookup. A short lease bounds
-- concurrent verification, and unknown evidence keeps the review open.
CREATE FUNCTION public.claim_stale_santa_debit_reviews() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path TO '' AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_row record;
  v_review uuid;
  v_claims jsonb := '[]'::jsonb;
BEGIN
  FOR v_row IN
    SELECT t.id, t.merchant_id, t.gateway_reference, t.amount, c.goal_id, c.customer_id,
      c.idempotency_key, COALESCE((t.metadata->>'santa_reconciliation_checks')::integer, 0) AS checks
    FROM public.transactions t
    JOIN public.customer_savings_contributions c ON c.transaction_id = t.id AND c.merchant_id = t.merchant_id
    JOIN public.santa_savings_entries e ON e.goal_id = c.goal_id AND e.merchant_id = c.merchant_id AND e.customer_id = c.customer_id
    WHERE t.order_id IS NULL AND t.gateway = 'paystack' AND t.transaction_type = 'payment'
      AND t.status IN ('pending', 'completed') AND t.metadata->>'transaction_type' = 'savings_auto_debit'
      AND t.metadata->>'santa_dispatch_state' = 'dispatch_authorized'
      AND t.metadata->>'santa_dispatch_receipt_digest' IS NOT NULL
      AND t.updated_at <= v_now - interval '5 minutes'
      AND COALESCE((t.metadata->>'santa_reconciliation_checks')::integer, 0) < 3
      AND (c.status = 'processing' OR (c.status = 'completed' AND t.status = 'pending'))
      AND c.source_type = 'paystack_authorization' AND t.currency = 'NGN' AND t.amount = c.amount AND c.amount > 0
      AND t.metadata->>'goal_id' = c.goal_id::text AND t.metadata->>'customer_id' = c.customer_id::text
      AND c.metadata #>> '{request_fingerprint,sourceId}' = t.id::text
      AND t.metadata->>'idempotency_key' = c.idempotency_key
      AND c.idempotency_key = 'savings:' || c.goal_id::text || ':' || (t.metadata->>'period_key')
      AND t.gateway_reference = 'SVG-' || left(replace(c.goal_id::text, '-', ''), 12) || '-' || (t.metadata->>'period_key')
    ORDER BY t.updated_at, t.id LIMIT 4 FOR UPDATE OF t, c SKIP LOCKED
  LOOP
    INSERT INTO public.reconciliation_review (issue_type, merchant_id, txn_id, paystack_ref, reason, metadata)
    VALUES ('abandoned_attempt_evidence_mismatch', v_row.merchant_id, v_row.id, v_row.gateway_reference,
      'Verify the outcome of a stale authorized Santa Savings debit before taking action.',
      '{"operation":"santa_savings_auto_debit"}'::jsonb)
    ON CONFLICT DO NOTHING;
    SELECT r.id INTO v_review FROM public.reconciliation_review r
    WHERE r.issue_type = 'abandoned_attempt_evidence_mismatch' AND r.resolved_at IS NULL
      AND r.txn_id = v_row.id AND r.merchant_id = v_row.merchant_id AND r.paystack_ref = v_row.gateway_reference
      AND r.metadata->>'operation' = 'santa_savings_auto_debit';
    IF NOT FOUND THEN RAISE EXCEPTION 'Could not file the scoped Santa Savings debit review'; END IF;

    UPDATE public.transactions t SET updated_at = v_now,
      metadata = t.metadata || jsonb_build_object('santa_reconciliation_checks', v_row.checks + 1)
    WHERE t.id = v_row.id;
    v_claims := v_claims || jsonb_build_array(jsonb_build_object(
      'reviewId', v_review, 'transactionId', v_row.id, 'merchantId', v_row.merchant_id,
      'customerId', v_row.customer_id, 'goalId', v_row.goal_id, 'reference', v_row.gateway_reference,
      'idempotencyKey', v_row.idempotency_key, 'amountKobo', v_row.amount * 100
    ));
  END LOOP;
  RETURN v_claims;
END;
$$;

CREATE FUNCTION public.finish_santa_debit_review(p_review_id uuid, p_outcome text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path TO '' AS $$
DECLARE
  v_row record;
  v_now timestamptz := clock_timestamp();
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('settled', 'failed') THEN RETURN false; END IF;
  SELECT t.id AS transaction_id, t.merchant_id, c.customer_id, t.status AS payment_status, t.gateway_response, t.gateway_reference,
    c.status AS contribution_status, c.wallet_transaction_id, c.processed_at, c.id AS contribution_id
  INTO v_row
  FROM public.reconciliation_review r
  JOIN public.transactions t ON t.id = r.txn_id AND t.merchant_id = r.merchant_id AND t.gateway_reference = r.paystack_ref
  JOIN public.customer_savings_contributions c ON c.transaction_id = t.id AND c.merchant_id = t.merchant_id
  JOIN public.santa_savings_entries e ON e.goal_id = c.goal_id AND e.merchant_id = c.merchant_id AND e.customer_id = c.customer_id
  WHERE r.id = p_review_id AND r.resolved_at IS NULL AND r.issue_type = 'abandoned_attempt_evidence_mismatch'
    AND r.metadata->>'operation' = 'santa_savings_auto_debit'
    AND t.order_id IS NULL AND t.gateway = 'paystack' AND t.transaction_type = 'payment'
    AND t.status IN ('pending', 'completed') AND t.metadata->>'transaction_type' = 'savings_auto_debit'
    AND t.metadata->>'santa_dispatch_state' = 'dispatch_authorized'
    AND t.metadata->>'goal_id' = c.goal_id::text AND t.metadata->>'customer_id' = c.customer_id::text
    AND c.source_type = 'paystack_authorization' AND t.amount = c.amount AND c.amount > 0
    AND c.metadata #>> '{request_fingerprint,sourceId}' = t.id::text
    AND t.metadata->>'idempotency_key' = c.idempotency_key
  FOR UPDATE OF t, c, r;
  IF NOT FOUND THEN RETURN false; END IF;

  IF p_outcome = 'settled' THEN
    -- The shared savings settlement is idempotent. Require its ledger marker
    -- before recording provider success as reconciled.
    IF v_row.contribution_status <> 'completed' OR v_row.wallet_transaction_id IS NULL THEN RETURN false; END IF;
    UPDATE public.transactions t SET status = 'completed', updated_at = v_now,
      gateway_response = COALESCE(t.gateway_response, jsonb_build_object('status', 'success', 'reference', v_row.gateway_reference))
    WHERE t.id = v_row.transaction_id;
  ELSE
    IF v_row.payment_status <> 'pending' OR v_row.gateway_response IS NOT NULL
      OR v_row.contribution_status <> 'processing' OR v_row.wallet_transaction_id IS NOT NULL OR v_row.processed_at IS NOT NULL
      OR EXISTS (SELECT 1 FROM public.customer_wallet_transactions w
        WHERE w.merchant_id = v_row.merchant_id AND w.customer_id = v_row.customer_id
          AND w.source_id = v_row.transaction_id AND w.source_type = 'wallet_topup' AND w.type = 'credit')
    THEN RETURN false; END IF;
    UPDATE public.transactions t SET status = 'failed', updated_at = v_now,
      gateway_response = jsonb_build_object('status', 'failed', 'reference', v_row.gateway_reference)
    WHERE t.id = v_row.transaction_id;
    UPDATE public.customer_savings_contributions c SET status = 'failed', updated_at = v_now,
      failed_at = v_now, failure_reason = 'Paystack verified the debit failed'
    WHERE c.id = v_row.contribution_id;
  END IF;
  UPDATE public.reconciliation_review SET resolved_at = v_now,
    resolution_notes = CASE WHEN p_outcome = 'settled' THEN 'Paystack success verified and the savings contribution settled.'
      ELSE 'Paystack verified that the debit failed.' END
  WHERE id = p_review_id;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_stale_santa_debit_reviews(), public.finish_santa_debit_review(uuid, text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_stale_santa_debit_reviews(), public.finish_santa_debit_review(uuid, text) TO service_role;
