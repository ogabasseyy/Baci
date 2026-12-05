-- Only current Santa preparations enter this partial index. Keeping the period
-- first lets the sweep avoid scanning regular or historical payment traffic.
CREATE INDEX transactions_santa_prepared_period_idx
  ON public.transactions ((metadata->>'period_key') COLLATE "C", id)
  WHERE status = 'pending' AND gateway = 'paystack' AND transaction_type = 'payment'
    AND order_id IS NULL AND gateway_response IS NULL
    AND metadata->>'transaction_type' = 'savings_auto_debit'
    AND metadata->>'santa_dispatch_state' = 'prepared';

CREATE FUNCTION public.retire_expired_prior_day_santa_debits() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path TO '' AS $$
DECLARE
  v_observed_at timestamptz := clock_timestamp();
  v_today date := (v_observed_at AT TIME ZONE 'Africa/Lagos')::date;
  v_midnight timestamptz := v_today::timestamp AT TIME ZONE 'Africa/Lagos';
  v_candidate record;
  v_retired integer := 0;
BEGIN
  FOR v_candidate IN
    SELECT t.id AS transaction_id, c.id AS contribution_id, c.merchant_id,
      c.goal_id, c.idempotency_key, t.gateway_reference
    FROM public.transactions AS t
    JOIN public.customer_savings_contributions AS c ON c.transaction_id = t.id AND c.merchant_id = t.merchant_id
    JOIN public.santa_savings_entries AS e
      ON e.goal_id = c.goal_id AND e.merchant_id = c.merchant_id AND e.customer_id = c.customer_id
    CROSS JOIN LATERAL (SELECT CASE
      WHEN pg_input_is_valid(t.metadata->>'santa_prepare_until', 'timestamp with time zone')
      THEN (t.metadata->>'santa_prepare_until')::timestamptz END AS expires_at
    ) AS lease
    WHERE t.status = 'pending' AND t.gateway = 'paystack' AND t.transaction_type = 'payment'
      AND t.order_id IS NULL AND t.gateway_response IS NULL
      AND t.metadata->>'transaction_type' = 'savings_auto_debit'
      AND t.metadata->>'santa_dispatch_state' = 'prepared'
      AND (t.metadata->>'period_key') COLLATE "C" < v_today::text COLLATE "C"
      AND isfinite(lease.expires_at) AND lease.expires_at <= v_observed_at
      AND c.source_type = 'paystack_authorization' AND c.status = 'processing'
      AND c.wallet_transaction_id IS NULL AND c.processed_at IS NULL AND c.failed_at IS NULL
      AND c.scheduled_for < v_midnight
      AND t.metadata->>'period_key' = ((c.scheduled_for AT TIME ZONE 'Africa/Lagos')::date)::text
      AND t.metadata->>'goal_id' = c.goal_id::text AND t.metadata->>'customer_id' = c.customer_id::text
      AND c.metadata #>> '{request_fingerprint,sourceId}' = t.id::text
      AND t.metadata->>'idempotency_key' = c.idempotency_key
      AND c.idempotency_key = 'savings:' || c.goal_id::text || ':' || (t.metadata->>'period_key')
      AND t.gateway_reference = 'SVG-' || left(replace(c.goal_id::text, '-', ''), 12) || '-' || (t.metadata->>'period_key')
    ORDER BY (t.metadata->>'period_key') COLLATE "C", t.id
    LIMIT 32 FOR UPDATE OF t, c SKIP LOCKED
  LOOP
    -- This succeeded only while the exact pair is still prepared. `cancel`
    -- retains both canonical keys, so no later run can retry that debit.
    IF public.transition_santa_savings_auto_debit(
      v_candidate.merchant_id, v_candidate.goal_id, v_candidate.idempotency_key,
      v_candidate.gateway_reference, 'cancel', v_candidate.transaction_id,
      v_candidate.contribution_id, NULL, NULL
    )->>'outcome' = 'cancelled' THEN
      v_retired := v_retired + 1;
    END IF;
  END LOOP;
  RETURN v_retired;
END;
$$;

REVOKE ALL ON FUNCTION public.retire_expired_prior_day_santa_debits()
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.retire_expired_prior_day_santa_debits() TO service_role;
