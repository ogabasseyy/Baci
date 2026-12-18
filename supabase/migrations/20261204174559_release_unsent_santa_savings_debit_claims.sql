-- The worker calls this only before invoking the payment provider. Keep the
-- cancelled rows for audit and free both unique keys together on a cutoff error.
CREATE FUNCTION public.cancel_unsent_santa_savings_auto_debit(
  p_merchant_id uuid,
  p_goal_id uuid,
  p_transaction_id uuid,
  p_contribution_id uuid,
  p_idempotency_key text,
  p_gateway_reference text,
  p_retryable boolean
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path TO '' AS $$
DECLARE
  v_cancelled_at timestamptz;
BEGIN
  IF p_retryable IS NULL THEN RETURN false; END IF;
  PERFORM 1
  FROM public.transactions AS t
  JOIN public.customer_savings_contributions AS c ON c.transaction_id = t.id
  JOIN public.santa_savings_entries AS e
    ON e.goal_id = c.goal_id AND e.merchant_id = c.merchant_id AND e.customer_id = c.customer_id
  WHERE t.id = p_transaction_id AND c.id = p_contribution_id
    AND t.merchant_id = p_merchant_id AND c.merchant_id = p_merchant_id AND c.goal_id = p_goal_id
    AND t.order_id IS NULL AND t.gateway = 'paystack' AND t.transaction_type = 'payment'
    AND t.status = 'pending' AND t.gateway_response IS NULL
    AND c.source_type = 'paystack_authorization' AND c.status = 'processing'
    AND c.wallet_transaction_id IS NULL AND c.processed_at IS NULL AND c.failed_at IS NULL
    AND t.metadata->>'transaction_type' = 'savings_auto_debit'
    AND t.metadata->>'goal_id' = c.goal_id::text AND t.metadata->>'customer_id' = c.customer_id::text
    AND c.metadata #>> '{request_fingerprint,sourceId}' = t.id::text
    AND t.metadata->>'idempotency_key' = p_idempotency_key AND c.idempotency_key = p_idempotency_key
    AND t.gateway_reference = p_gateway_reference
  FOR UPDATE OF t, c;
  IF NOT FOUND THEN RETURN false; END IF;

  v_cancelled_at := clock_timestamp();
  UPDATE public.transactions AS t
  SET status = 'cancelled', updated_at = v_cancelled_at,
    gateway_reference = CASE WHEN p_retryable THEN 'unsent-santa-' || t.id::text ELSE t.gateway_reference END,
    metadata = CASE WHEN p_retryable THEN t.metadata || jsonb_build_object(
      'undispatched_gateway_reference', p_gateway_reference
    ) ELSE t.metadata END
  WHERE t.id = p_transaction_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unsent Santa debit transaction could not be cancelled'; END IF;

  UPDATE public.customer_savings_contributions AS c
  SET status = 'cancelled', updated_at = v_cancelled_at,
    idempotency_key = CASE WHEN p_retryable THEN 'unsent-santa-' || c.id::text ELSE c.idempotency_key END,
    metadata = CASE WHEN p_retryable THEN c.metadata || jsonb_build_object(
      'undispatched_idempotency_key', p_idempotency_key
    ) ELSE c.metadata END
  WHERE c.id = p_contribution_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unsent Santa debit contribution could not be cancelled'; END IF;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_unsent_santa_savings_auto_debit(uuid, uuid, uuid, uuid, text, text, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cancel_unsent_santa_savings_auto_debit(uuid, uuid, uuid, uuid, text, text, boolean)
  TO service_role;
