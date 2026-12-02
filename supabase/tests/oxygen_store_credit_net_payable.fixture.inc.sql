-- The reversal fixture runs with an authenticated JWT subject. Its date
-- must satisfy the Lagos cutoff even when the replay session uses UTC.
CREATE FUNCTION pg_temp.seed_oxygen_reversal_savings_goal()
RETURNS void
LANGUAGE sql
AS $seed$
  INSERT INTO public.customer_savings_goals (
    id, merchant_id, customer_id, product_id, title, target_amount,
    current_amount, contribution_amount, contribution_frequency, start_date,
    maturity_date, source_mode, status, completed_at, terms_accepted_at,
    non_withdrawable_accepted_at
  )
  SELECT
    'ec310000-0000-4000-8000-000000000034',
    'ec310000-0000-4000-8000-000000000003',
    'ec310000-0000-4000-8000-000000000004',
    'ec310000-0000-4000-8000-000000000031',
    'Goal Reversed', 50000, 50000, 1000, 'daily', today, today,
    'manual', 'completed', now(), now(), now()
  FROM (SELECT (statement_timestamp() AT TIME ZONE 'Africa/Lagos')::date AS today) AS fixture;
$seed$;
