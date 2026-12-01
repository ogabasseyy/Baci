-- =============================================
-- REGRESSION TEST: zero-initial customer savings goal creation
--   Ensures create_customer_savings_goal does not read an unassigned RECORD
--   when no initial contribution allocation is created.
--
-- USAGE:
--   psql $DATABASE_URL -f supabase/tests/customer_device_savings_zero_initial_rpc.sql
-- =============================================

BEGIN;

SET LOCAL ROLE service_role;
SELECT set_config('request.jwt.claim.role', 'service_role', true);

DO $$
DECLARE
  v_merchant_id uuid := '8f0ed783-0000-4000-8000-000000000701';
  v_customer_id uuid := '8f0ed783-0000-4000-8000-000000000702';
  v_product_id uuid := '8f0ed783-0000-4000-8000-000000000703';
  v_wallet_id uuid := '8f0ed783-0000-4000-8000-000000000704';
  v_saved_payment_method_id uuid := '8f0ed783-0000-4000-8000-000000000705';
  v_today date := (statement_timestamp() AT TIME ZONE 'Africa/Lagos')::date;
  v_historical_start_date date;
  v_goal_id uuid;
  v_auto_goal_id uuid;
  v_result record;
  v_auto_result record;
  v_wallet_balance numeric;
  v_goal_current_amount numeric;
  v_goal_status text;
  v_contribution_count integer;
  v_auto_event_count integer;
BEGIN
  INSERT INTO public.merchants (id, email, business_name, slug)
  VALUES (
    v_merchant_id,
    'savings-zero-initial-rpc@example.com',
    'Savings Zero Initial RPC Store',
    'savings-zero-initial-rpc-store'
  );

  INSERT INTO public.customers (id, merchant_id, email, first_name)
  VALUES (
    v_customer_id,
    v_merchant_id,
    'savings-zero-initial-customer@example.com',
    'Savings'
  );

  INSERT INTO public.products (id, merchant_id, name, price, status, stock_quantity)
  VALUES (v_product_id, v_merchant_id, 'Zero initial savings test', 800000, 'active', 3);

  INSERT INTO public.customer_wallets (
    id,
    customer_id,
    merchant_id,
    available_balance,
    total_earned,
    total_redeemed
  )
  VALUES (v_wallet_id, v_customer_id, v_merchant_id, 100000, 100000, 0);

  -- Keep privileged fixture access while exercising the customer-date guard.
  PERFORM set_config('request.jwt.claim.sub', v_customer_id::text, true);
  SELECT *
  INTO v_result
  FROM public.create_customer_savings_goal(
    v_customer_id,
    v_merchant_id,
    v_product_id,
    NULL,
    'Zero initial savings test',
    '{"name":"Zero initial savings test","price":800000}'::jsonb,
    800000,
    0,
    20000,
    'daily',
    '06:20'::time,
    v_today,
    v_today + 30,
    'manual',
    NULL,
    now(),
    now(),
    NULL,
    NULL,
    0,
    '{"test":"manual-zero-initial"}'::jsonb,
    'savings-rpc:create-zero-initial',
    'savings-rpc:manual-goal',
    'manual-goal-fingerprint'
  );

  IF v_result.success IS DISTINCT FROM true
    OR v_result.current_amount IS DISTINCT FROM 0::numeric
    OR v_result.wallet_balance IS DISTINCT FROM 100000::numeric
    OR v_result.contribution_id IS NOT NULL
    OR v_result.goal_status IS DISTINCT FROM 'active'
  THEN
    RAISE EXCEPTION 'manual zero-initial create returned unexpected result: %',
      row_to_json(v_result);
  END IF;

  v_goal_id := v_result.goal_id;

  -- A new customer submission cannot backdate the plan through the RPC.
  BEGIN
    PERFORM public.create_customer_savings_goal(
      v_customer_id,
      v_merchant_id,
      v_product_id,
      NULL,
      'Past start date test',
      '{"name":"Past start date test","price":800000}'::jsonb,
      800000,
      0,
      20000,
      'daily',
      '06:20'::time,
      v_today - 1,
      v_today + 30,
      'manual',
      NULL,
      now(),
      now(),
      NULL,
      NULL,
      0,
      '{}',
      'savings-rpc:past-start-date'
    );
    RAISE EXCEPTION 'backdated savings goal was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN
    IF SQLERRM <> 'savings_start_date_in_past' THEN
      RAISE;
    END IF;
  END;
  BEGIN
    UPDATE public.customer_savings_goals
    SET start_date = v_today - 1
    WHERE id = v_goal_id;
    RAISE EXCEPTION 'backdated savings goal update was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN
    IF SQLERRM <> 'savings_start_date_in_past' THEN
      RAISE;
    END IF;
  END;
  PERFORM set_config('request.jwt.claim.sub', '', true);

  -- Simulate a historical plan and prove an unchanged start date is accepted.
  UPDATE public.customer_savings_goals
  SET start_date = v_today - 1
  WHERE id = v_goal_id;

  PERFORM set_config('request.jwt.claim.sub', v_customer_id::text, true);
  UPDATE public.customer_savings_goals
  SET start_date = start_date
  WHERE id = v_goal_id
  RETURNING start_date INTO v_historical_start_date;

  IF v_historical_start_date IS DISTINCT FROM (v_today - 1) THEN
    RAISE EXCEPTION 'unchanged historical savings start date was not preserved';
  END IF;
  -- A concurrent RPC can reach INSERT after another request commits the
  -- same key. Its conflict no-op must remain possible after Lagos midnight.
  INSERT INTO public.customer_savings_goals (
    merchant_id, customer_id, product_id, title, product_snapshot,
    target_amount, current_amount, initial_contribution_amount, contribution_amount,
    contribution_frequency, preferred_debit_time, start_date, maturity_date,
    source_mode, status, break_fee_percent, terms_accepted_at,
    non_withdrawable_accepted_at, metadata, goal_idempotency_key,
    goal_request_fingerprint
  )
  SELECT
    merchant_id, customer_id, product_id, title, product_snapshot,
    target_amount, current_amount, initial_contribution_amount, contribution_amount,
    contribution_frequency, preferred_debit_time, start_date, maturity_date,
    source_mode, status, break_fee_percent, terms_accepted_at,
    non_withdrawable_accepted_at, metadata, goal_idempotency_key,
    goal_request_fingerprint
  FROM public.customer_savings_goals
  WHERE id = v_goal_id
  ON CONFLICT (merchant_id, customer_id, goal_idempotency_key)
    WHERE goal_idempotency_key IS NOT NULL
  DO NOTHING;

  IF FOUND THEN
    RAISE EXCEPTION 'conflicting savings retry created a second goal';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', '', true);

  SELECT available_balance
  INTO v_wallet_balance
  FROM public.customer_wallets
  WHERE id = v_wallet_id;

  IF v_wallet_balance IS DISTINCT FROM 100000::numeric THEN
    RAISE EXCEPTION 'zero initial contribution mutated wallet balance to %',
      v_wallet_balance;
  END IF;

  SELECT current_amount, status
  INTO v_goal_current_amount, v_goal_status
  FROM public.customer_savings_goals
  WHERE id = v_goal_id;

  IF v_goal_current_amount IS DISTINCT FROM 0::numeric
    OR v_goal_status IS DISTINCT FROM 'active'
  THEN
    RAISE EXCEPTION 'zero-initial goal state was unexpected: %, %',
      v_goal_current_amount,
      v_goal_status;
  END IF;

  SELECT count(*)::integer
  INTO v_contribution_count
  FROM public.customer_savings_contributions
  WHERE goal_id = v_goal_id;

  IF v_contribution_count <> 0 THEN
    RAISE EXCEPTION 'zero initial contribution created % contribution rows',
      v_contribution_count;
  END IF;


  INSERT INTO public.customer_saved_payment_methods (
    id,
    merchant_id,
    customer_id,
    provider,
    provider_customer_email,
    authorization_code,
    authorization_signature,
    authorization_data,
    reusable,
    is_default,
    is_active
  )
  VALUES (
    v_saved_payment_method_id,
    v_merchant_id,
    v_customer_id,
    'paystack',
    'savings-zero-initial-customer@example.com',
    'AUTH_AUTO_INITIAL',
    'sig-auto-initial',
    '{}'::jsonb,
    true,
    true,
    true
  );

  PERFORM set_config('request.jwt.claim.sub', v_customer_id::text, true);
  SELECT *
  INTO v_auto_result
  FROM public.create_customer_savings_goal(
    v_customer_id,
    v_merchant_id,
    v_product_id,
    NULL,
    'Auto debit initial savings test',
    '{"name":"Auto debit initial savings test","price":800000}'::jsonb,
    800000,
    50000,
    20000,
    'daily',
    '06:20'::time,
    v_today + 1,
    v_today + 31,
    'auto_debit',
    v_saved_payment_method_id,
    now(),
    now(),
    now(),
    NULL,
    0,
    '{"test":"auto-debit-initial-pending"}'::jsonb,
    'savings-rpc:create-auto-initial'
  );

  IF v_auto_result.success IS DISTINCT FROM true
    OR v_auto_result.current_amount IS DISTINCT FROM 0::numeric
    OR v_auto_result.wallet_balance IS DISTINCT FROM 100000::numeric
    OR v_auto_result.contribution_id IS NOT NULL
    OR v_auto_result.goal_status IS DISTINCT FROM 'paused'
  THEN
    RAISE EXCEPTION 'auto-debit initial create returned unexpected result: %',
      row_to_json(v_auto_result);
  END IF;

  PERFORM set_config('request.jwt.claim.sub', '', true);
  v_auto_goal_id := v_auto_result.goal_id;

  SELECT count(*)::integer
  INTO v_auto_event_count
  FROM public.customer_savings_events
  WHERE goal_id = v_auto_goal_id
    AND event_type = 'initial_auto_debit_pending';

  IF v_auto_event_count <> 1 THEN
    RAISE EXCEPTION 'auto-debit initial did not create exactly one pending event: %',
      v_auto_event_count;
  END IF;

  SELECT count(*)::integer
  INTO v_contribution_count
  FROM public.customer_savings_contributions
  WHERE goal_id = v_auto_goal_id;

  IF v_contribution_count <> 0 THEN
    RAISE EXCEPTION 'auto-debit pending initial created % contribution rows',
      v_contribution_count;
  END IF;
END;
$$;

ROLLBACK;
