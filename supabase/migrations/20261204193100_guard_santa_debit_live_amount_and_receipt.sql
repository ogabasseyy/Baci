CREATE FUNCTION public.transition_santa_savings_auto_debit(
  p_merchant_id uuid, p_goal_id uuid, p_idempotency_key text, p_gateway_reference text,
  p_action text, p_transaction_id uuid, p_contribution_id uuid,
  p_saved_payment_method_id uuid, p_dispatch_receipt uuid
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path TO '' AS $$
DECLARE
  v_transaction_id uuid;
  v_contribution_id uuid;
  v_customer_id uuid;
  v_transaction_amount numeric;
  v_contribution_amount numeric;
  v_live_amount numeric;
  v_maturity date;
  v_prepare_until timestamptz;
  v_authorized_at timestamptz;
  v_period text;
  v_cutoff timestamptz;
  v_observed_at timestamptz;
  v_lagos_day date;
  v_receipt uuid;
  v_release boolean := p_action IN ('release', 'recover');
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('dispatch', 'cancel', 'release', 'recover', 'cancel_authorized')
    OR (p_action = 'recover' AND (p_transaction_id IS NOT NULL OR p_contribution_id IS NOT NULL))
    OR (p_action <> 'recover' AND (p_transaction_id IS NULL OR p_contribution_id IS NULL))
    OR (p_action = 'dispatch') <> (p_saved_payment_method_id IS NOT NULL)
    OR (p_action = 'cancel_authorized') <> (p_dispatch_receipt IS NOT NULL)
  THEN RAISE EXCEPTION 'Invalid Santa debit transition'; END IF;

  SELECT t.id, c.id, c.customer_id, t.amount, c.amount,
    (t.metadata->>'santa_prepare_until')::timestamptz,
    (t.metadata->>'santa_dispatch_authorized_at')::timestamptz, t.metadata->>'period_key'
  INTO v_transaction_id, v_contribution_id, v_customer_id, v_transaction_amount, v_contribution_amount,
    v_prepare_until, v_authorized_at, v_period
  FROM public.transactions AS t
  JOIN public.customer_savings_contributions AS c ON c.transaction_id = t.id
  JOIN public.santa_savings_entries AS e
    ON e.goal_id = c.goal_id AND e.merchant_id = c.merchant_id AND e.customer_id = c.customer_id
  WHERE t.merchant_id = p_merchant_id AND c.merchant_id = p_merchant_id AND c.goal_id = p_goal_id
    AND (p_action = 'recover' OR (t.id = p_transaction_id AND c.id = p_contribution_id))
    AND t.order_id IS NULL AND t.gateway = 'paystack' AND t.transaction_type = 'payment'
    AND t.status = 'pending' AND t.gateway_response IS NULL
    AND c.source_type = 'paystack_authorization' AND c.status = 'processing'
    AND c.wallet_transaction_id IS NULL AND c.processed_at IS NULL AND c.failed_at IS NULL
    AND t.metadata->>'transaction_type' = 'savings_auto_debit'
    AND (CASE WHEN p_action = 'cancel_authorized' THEN
      t.metadata->>'santa_dispatch_state' = 'dispatch_authorized'
      AND t.metadata->>'santa_dispatch_receipt_digest' = encode(sha256(convert_to(p_dispatch_receipt::text, 'UTF8')), 'hex')
      ELSE t.metadata->>'santa_dispatch_state' = 'prepared' END)
    AND t.metadata->>'goal_id' = c.goal_id::text AND t.metadata->>'customer_id' = c.customer_id::text
    AND c.metadata #>> '{request_fingerprint,sourceId}' = t.id::text
    AND t.metadata->>'idempotency_key' = p_idempotency_key AND c.idempotency_key = p_idempotency_key
    AND t.gateway_reference = p_gateway_reference
  FOR UPDATE OF t, c;
  IF NOT FOUND OR v_prepare_until IS NULL OR NOT isfinite(v_prepare_until)
    OR (p_action = 'recover' AND clock_timestamp() < v_prepare_until)
    OR (p_action = 'cancel_authorized' AND
      (v_authorized_at IS NULL OR NOT isfinite(v_authorized_at) OR clock_timestamp() >= v_authorized_at + interval '1 minute'))
  THEN RETURN jsonb_build_object('outcome', 'unchanged'); END IF;

  IF p_action = 'dispatch' THEN
    -- Match allocation's contribution-then-goal lock order. If a goal write
    -- already owns the lock, defer rather than authorizing against stale data.
    BEGIN
      SELECT least(g.contribution_amount, g.target_amount - g.current_amount), g.maturity_date
      INTO v_live_amount, v_maturity
      FROM public.customer_savings_goals AS g
      JOIN public.customer_saved_payment_methods AS method
        ON method.id = g.saved_payment_method_id AND method.merchant_id = g.merchant_id AND method.customer_id = g.customer_id
      WHERE g.id = p_goal_id AND g.merchant_id = p_merchant_id AND g.customer_id = v_customer_id
        AND g.status = 'active' AND g.source_mode = 'auto_debit' AND g.auto_debit_authorized_at IS NOT NULL
        AND g.terms_accepted_at IS NOT NULL AND g.non_withdrawable_accepted_at IS NOT NULL
        AND g.contribution_amount > 0 AND g.target_amount > g.current_amount
        AND method.id = p_saved_payment_method_id AND method.provider = 'paystack'
        AND method.is_active IS TRUE AND method.reusable IS TRUE
      FOR NO KEY UPDATE OF g NOWAIT;
    EXCEPTION WHEN lock_not_available THEN
      RETURN jsonb_build_object('outcome', 'unchanged');
    END;
    IF v_live_amount IS NULL OR v_transaction_amount IS DISTINCT FROM v_live_amount
      OR v_contribution_amount IS DISTINCT FROM v_live_amount THEN
      RETURN jsonb_build_object('outcome', 'unchanged');
    END IF;

    v_cutoff := public.get_santa_savings_auto_debit_cutoff(p_goal_id, p_merchant_id);
    v_observed_at := clock_timestamp();
    v_lagos_day := (v_observed_at AT TIME ZONE 'Africa/Lagos')::date;
    IF v_cutoff IS NULL OR v_observed_at >= v_cutoff OR v_observed_at >= v_prepare_until
      OR v_lagos_day::text IS DISTINCT FROM v_period OR v_maturity IS NULL OR v_maturity < v_lagos_day THEN
      RETURN jsonb_build_object('outcome', 'unchanged');
    END IF;
    -- A late response may be retired by the worker holding this receipt. It
    -- can never reopen the canonical debit or be used by automatic recovery.
    v_receipt := gen_random_uuid();
    UPDATE public.transactions AS t
      SET metadata = t.metadata || jsonb_build_object('santa_dispatch_state', 'dispatch_authorized',
        'santa_dispatch_authorized_at', v_observed_at,
        'santa_dispatch_receipt_digest', encode(sha256(convert_to(v_receipt::text, 'UTF8')), 'hex')),
        updated_at = v_observed_at
      WHERE t.id = v_transaction_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Santa debit dispatch was not authorized'; END IF;
    RETURN jsonb_build_object('outcome', 'dispatch_authorized', 'cutoff', v_cutoff, 'dispatchReceipt', v_receipt);
  END IF;

  v_observed_at := clock_timestamp();
  UPDATE public.transactions AS t
  SET status = 'cancelled', updated_at = v_observed_at,
    gateway_reference = CASE WHEN v_release THEN 'unsent-santa-' || t.id::text ELSE t.gateway_reference END,
    metadata = (t.metadata - 'santa_dispatch_receipt_digest') || jsonb_build_object('santa_dispatch_state', 'cancelled') ||
      CASE WHEN v_release THEN jsonb_build_object('undispatched_gateway_reference', p_gateway_reference) ELSE '{}'::jsonb END
  WHERE t.id = v_transaction_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unsent Santa debit transaction could not be cancelled'; END IF;

  UPDATE public.customer_savings_contributions AS c
  SET status = 'cancelled', updated_at = v_observed_at,
    idempotency_key = CASE WHEN v_release THEN 'unsent-santa-' || c.id::text ELSE c.idempotency_key END,
    metadata = CASE WHEN v_release THEN c.metadata || jsonb_build_object(
      'undispatched_idempotency_key', p_idempotency_key) ELSE c.metadata END
  WHERE c.id = v_contribution_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unsent Santa debit contribution could not be cancelled'; END IF;
  RETURN jsonb_build_object('outcome', 'cancelled');
END;
$$;

REVOKE ALL ON FUNCTION public.transition_santa_savings_auto_debit(uuid, uuid, text, text, text, uuid, uuid),
  public.transition_santa_savings_auto_debit(uuid, uuid, text, text, text, uuid, uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.transition_santa_savings_auto_debit(uuid, uuid, text, text, text, uuid, uuid, uuid, uuid)
  TO service_role;
