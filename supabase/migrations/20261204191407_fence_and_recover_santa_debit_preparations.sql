-- A Santa preparation has a short database-clock lease. Old rows did not
-- record authorization to dispatch and cannot be reclaimed by this protocol.
CREATE FUNCTION public.prepare_santa_savings_auto_debit(
  p_merchant_id uuid, p_goal_id uuid, p_customer_id uuid, p_amount numeric,
  p_idempotency_key text, p_gateway_reference text, p_scheduled_at timestamptz
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path TO '' AS $$
DECLARE
  v_period text := ((p_scheduled_at AT TIME ZONE 'Africa/Lagos')::date)::text;
  v_transaction_id uuid;
  v_contribution_id uuid;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 OR p_amount IN ('NaN'::numeric, 'Infinity'::numeric)
    OR p_scheduled_at IS NULL OR NOT isfinite(p_scheduled_at)
    OR p_idempotency_key IS DISTINCT FROM ('savings:' || p_goal_id::text || ':' || v_period)
    OR p_gateway_reference IS DISTINCT FROM ('SVG-' || left(replace(p_goal_id::text, '-', ''), 12) || '-' || v_period)
    OR NOT EXISTS (SELECT 1 FROM public.santa_savings_entries AS e
      WHERE e.goal_id = p_goal_id AND e.merchant_id = p_merchant_id AND e.customer_id = p_customer_id)
  THEN RAISE EXCEPTION 'Invalid Santa debit preparation'; END IF;

  INSERT INTO public.transactions (
    merchant_id, order_id, transaction_type, amount, currency, status, gateway,
    gateway_reference, description, metadata, platform_fee, merchant_amount, updated_at
  ) VALUES (
    p_merchant_id, NULL, 'payment', p_amount, 'NGN', 'pending', 'paystack',
    p_gateway_reference, 'Customer savings auto-debit contribution', jsonb_build_object(
      'customer_id', p_customer_id, 'goal_id', p_goal_id, 'idempotency_key', p_idempotency_key,
      'period_key', v_period, 'transaction_type', 'savings_auto_debit',
      'santa_dispatch_state', 'prepared', 'santa_prepare_until', clock_timestamp() + interval '2 minutes'
    ), 0, 0, p_scheduled_at
  ) ON CONFLICT DO NOTHING RETURNING id INTO v_transaction_id;
  IF NOT FOUND THEN RETURN NULL; END IF;

  INSERT INTO public.customer_savings_contributions (
    amount, customer_id, goal_id, idempotency_key, merchant_id, metadata,
    scheduled_for, source_type, status, transaction_id
  ) VALUES (
    p_amount, p_customer_id, p_goal_id, p_idempotency_key, p_merchant_id, jsonb_build_object(
      'request_fingerprint', jsonb_build_object('amount', p_amount, 'customerId', p_customer_id,
        'goalId', p_goal_id, 'merchantId', p_merchant_id, 'sourceId', v_transaction_id,
        'sourceType', 'paystack_authorization')
    ), p_scheduled_at, 'paystack_authorization', 'processing', v_transaction_id
  ) RETURNING id INTO v_contribution_id;
  RETURN jsonb_build_object('transactionId', v_transaction_id, 'contributionId', v_contribution_id);
END;
$$;

CREATE FUNCTION public.transition_santa_savings_auto_debit(
  p_merchant_id uuid, p_goal_id uuid, p_idempotency_key text, p_gateway_reference text,
  p_action text, p_transaction_id uuid, p_contribution_id uuid
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path TO '' AS $$
DECLARE
  v_transaction_id uuid;
  v_contribution_id uuid;
  v_prepare_until timestamptz;
  v_period text;
  v_cutoff timestamptz;
  v_observed_at timestamptz;
  v_lagos_day date;
  v_release boolean := p_action IN ('release', 'recover');
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('dispatch', 'cancel', 'release', 'recover')
    OR (p_action = 'recover' AND (p_transaction_id IS NOT NULL OR p_contribution_id IS NOT NULL))
    OR (p_action <> 'recover' AND (p_transaction_id IS NULL OR p_contribution_id IS NULL))
  THEN RAISE EXCEPTION 'Invalid Santa debit transition'; END IF;

  SELECT t.id, c.id, (t.metadata->>'santa_prepare_until')::timestamptz, t.metadata->>'period_key'
    INTO v_transaction_id, v_contribution_id, v_prepare_until, v_period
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
    AND t.metadata->>'santa_dispatch_state' = 'prepared'
    AND t.metadata->>'goal_id' = c.goal_id::text AND t.metadata->>'customer_id' = c.customer_id::text
    AND c.metadata #>> '{request_fingerprint,sourceId}' = t.id::text
    AND t.metadata->>'idempotency_key' = p_idempotency_key AND c.idempotency_key = p_idempotency_key
    AND t.gateway_reference = p_gateway_reference
  FOR UPDATE OF t, c;
  IF NOT FOUND OR v_prepare_until IS NULL OR NOT isfinite(v_prepare_until)
    OR (p_action = 'recover' AND clock_timestamp() < v_prepare_until)
  THEN RETURN jsonb_build_object('outcome', 'unchanged'); END IF;

  IF p_action = 'dispatch' THEN
    -- The database rechecks campaign dates, merchant/feature flags and the
    -- active goal after locking the preparation and before recording intent.
    v_cutoff := public.get_santa_savings_auto_debit_cutoff(p_goal_id, p_merchant_id);
    v_observed_at := clock_timestamp();
    v_lagos_day := (v_observed_at AT TIME ZONE 'Africa/Lagos')::date;
    IF v_cutoff IS NULL OR v_observed_at >= v_cutoff OR v_observed_at >= v_prepare_until
      OR v_lagos_day::text IS DISTINCT FROM v_period
      OR NOT EXISTS (SELECT 1 FROM public.customer_savings_goals AS g
        WHERE g.id = p_goal_id AND g.merchant_id = p_merchant_id AND g.maturity_date >= v_lagos_day) THEN
      RETURN jsonb_build_object('outcome', 'unchanged');
    END IF;
    UPDATE public.transactions AS t
      SET metadata = t.metadata || jsonb_build_object('santa_dispatch_state', 'dispatch_authorized',
        'santa_dispatch_authorized_at', v_observed_at), updated_at = v_observed_at
      WHERE t.id = v_transaction_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Santa debit dispatch was not authorized'; END IF;
    RETURN jsonb_build_object('outcome', 'dispatch_authorized', 'cutoff', v_cutoff);
  END IF;

  v_observed_at := clock_timestamp();
  UPDATE public.transactions AS t
  SET status = 'cancelled', updated_at = v_observed_at,
    gateway_reference = CASE WHEN v_release THEN 'unsent-santa-' || t.id::text ELSE t.gateway_reference END,
    metadata = t.metadata || jsonb_build_object('santa_dispatch_state', 'cancelled') ||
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

-- The prior operation accepted markerless pairs and cannot authorize recovery.
REVOKE ALL ON FUNCTION public.cancel_unsent_santa_savings_auto_debit(uuid, uuid, uuid, uuid, text, text, boolean)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.prepare_santa_savings_auto_debit(uuid, uuid, uuid, numeric, text, text, timestamptz),
  public.transition_santa_savings_auto_debit(uuid, uuid, text, text, text, uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prepare_santa_savings_auto_debit(uuid, uuid, uuid, numeric, text, text, timestamptz),
  public.transition_santa_savings_auto_debit(uuid, uuid, text, text, text, uuid, uuid) TO service_role;
