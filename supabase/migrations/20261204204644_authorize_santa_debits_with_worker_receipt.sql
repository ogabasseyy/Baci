-- Bind a receipt the worker already knows before the authorization can commit.
CREATE FUNCTION public.authorize_santa_savings_auto_debit(
  p_merchant_id uuid, p_goal_id uuid, p_idempotency_key text, p_gateway_reference text,
  p_transaction_id uuid, p_contribution_id uuid,
  p_saved_payment_method_id uuid, p_dispatch_receipt uuid
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path TO '' AS $$
DECLARE
  v_acknowledgment jsonb;
BEGIN
  IF p_dispatch_receipt IS NULL THEN RAISE EXCEPTION 'Santa debit dispatch receipt is required'; END IF;
  v_acknowledgment := public.transition_santa_savings_auto_debit(
    p_merchant_id, p_goal_id, p_idempotency_key, p_gateway_reference, 'dispatch',
    p_transaction_id, p_contribution_id, p_saved_payment_method_id, NULL
  );
  IF v_acknowledgment->>'outcome' IS DISTINCT FROM 'dispatch_authorized' THEN
    RETURN v_acknowledgment;
  END IF;
  -- The transition still holds both exact row locks. Both digest writes and
  -- the dispatch state commit together or roll back together.
  UPDATE public.transactions AS t
  SET metadata = t.metadata || jsonb_build_object(
    'santa_dispatch_receipt_digest', encode(sha256(convert_to(p_dispatch_receipt::text, 'UTF8')), 'hex')
  )
  WHERE t.id = p_transaction_id AND t.merchant_id = p_merchant_id
    AND t.gateway_reference = p_gateway_reference
    AND t.metadata->>'goal_id' = p_goal_id::text AND t.metadata->>'idempotency_key' = p_idempotency_key
    AND t.metadata->>'santa_dispatch_state' = 'dispatch_authorized'
    AND t.metadata->>'santa_dispatch_receipt_digest' = encode(
      sha256(convert_to(v_acknowledgment->>'dispatchReceipt', 'UTF8')), 'hex'
    );
  IF NOT FOUND THEN RAISE EXCEPTION 'Santa debit dispatch receipt could not be bound'; END IF;
  RETURN v_acknowledgment || jsonb_build_object('dispatchReceipt', p_dispatch_receipt);
END;
$$;

REVOKE ALL ON FUNCTION public.authorize_santa_savings_auto_debit(uuid, uuid, text, text, uuid, uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.authorize_santa_savings_auto_debit(uuid, uuid, text, text, uuid, uuid, uuid, uuid)
  TO service_role;
