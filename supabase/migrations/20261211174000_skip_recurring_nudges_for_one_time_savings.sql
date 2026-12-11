BEGIN;
CREATE OR REPLACE FUNCTION savings_notifications.emit(p_goal uuid, p_key text, p_type text, p_title text, p_body text,
  p_due_period_start timestamptz DEFAULT NULL) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO savings_notifications.events(merchant_id, customer_id, goal_id, event_key, type, title, body, due_period_start)
  SELECT goal.merchant_id, goal.customer_id, goal.id, p_key, p_type, p_title, p_body, p_due_period_start
  FROM public.customer_savings_goals goal JOIN public.customers customer
    ON customer.id = goal.customer_id AND customer.merchant_id = goal.merchant_id
  WHERE goal.id = p_goal AND customer.deleted_at IS NULL
    AND NOT (
      p_type = 'missed_contribution'
      AND goal.source_mode IS NOT DISTINCT FROM 'manual'
      AND (goal.metadata -> 'oneTimeDeposit') IS NOT DISTINCT FROM 'true'::jsonb
    )
  ON CONFLICT (merchant_id, customer_id, goal_id, event_key) DO NOTHING;
$$;
COMMIT;
