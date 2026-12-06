UPDATE public.santa_savings_campaigns SET opens_at=clock_timestamp()-interval '1 day',
  closes_at=clock_timestamp()+interval '1 day', auto_debit_enabled=true;
SET LOCAL ROLE service_role;
DO $$
DECLARE
  transition_fn regprocedure := 'public.transition_santa_savings_auto_debit(uuid,uuid,text,text,text,uuid,uuid,uuid,uuid)'::regprocedure;
  prepare_fn regprocedure := 'public.prepare_santa_savings_auto_debit(uuid,uuid,uuid,numeric,text,text,timestamptz)'::regprocedure;
  m uuid := '10000000-0000-4000-8000-000000000001';
  other_merchant uuid := '10000000-0000-4000-8000-000000000099';
  shopper uuid := '20000000-0000-4000-8000-000000000003';
  saved_method uuid := '50000000-0000-4000-8000-000000000003';
  dispatch_receipt uuid := gen_random_uuid();
  goal uuid;
  txn uuid;
  contribution uuid;
  previous_txn uuid;
  collision uuid := gen_random_uuid();
  scheduled timestamptz := clock_timestamp();
  day_key text := (scheduled AT TIME ZONE 'Africa/Lagos')::date::text;
  daily_key text;
  provider_reference text;
  prepared jsonb;
  dispatch_result jsonb;
  saved_metadata jsonb;
  previous_balance numeric;
BEGIN
  IF has_function_privilege('anon', transition_fn, 'EXECUTE')
    OR has_function_privilege('authenticated', transition_fn, 'EXECUTE')
    OR has_function_privilege('authenticated', prepare_fn, 'EXECUTE')
    OR NOT has_function_privilege('service_role', transition_fn, 'EXECUTE')
    OR NOT has_function_privilege('service_role', prepare_fn, 'EXECUTE')
    OR has_function_privilege('service_role', 'public.transition_santa_savings_auto_debit(uuid,uuid,text,text,text,uuid,uuid)', 'EXECUTE')
    OR has_function_privilege('service_role', 'public.cancel_unsent_santa_savings_auto_debit(uuid,uuid,uuid,uuid,text,text,boolean)', 'EXECUTE')
    OR EXISTS (SELECT 1 FROM pg_proc WHERE oid IN (transition_fn, prepare_fn) AND prosecdef)
  THEN RAISE EXCEPTION 'Debit transitions must be service-role only and use caller privileges'; END IF;

  SELECT e.goal_id INTO STRICT goal FROM public.santa_savings_entries e WHERE e.customer_id=shopper;
  daily_key := 'savings:' || goal::text || ':' || day_key;
  provider_reference := 'SVG-' || left(replace(goal::text, '-', ''), 12) || '-' || day_key;

  INSERT INTO public.customer_savings_contributions (id, merchant_id, idempotency_key) VALUES (collision, m, daily_key);
  BEGIN
    PERFORM public.prepare_santa_savings_auto_debit(m, goal, shopper, 100, daily_key, provider_reference, scheduled);
    RAISE EXCEPTION 'Expected the contribution key collision';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.transactions WHERE gateway_reference=provider_reference) THEN
    RAISE EXCEPTION 'A failed preparation must not strand the unique transaction reference';
  END IF;
  DELETE FROM public.customer_savings_contributions WHERE id=collision;

  prepared := public.prepare_santa_savings_auto_debit(m, goal, shopper, 100, daily_key, provider_reference, scheduled);
  txn := (prepared->>'transactionId')::uuid;
  contribution := (prepared->>'contributionId')::uuid;
  IF txn IS NULL OR contribution IS NULL
    OR public.prepare_santa_savings_auto_debit(m, goal, shopper, 100, daily_key, provider_reference, scheduled) IS NOT NULL THEN
    RAISE EXCEPTION 'The unique canonical reference must admit one atomic preparation';
  END IF;
  IF public.transition_santa_savings_auto_debit(m, goal, daily_key, provider_reference, 'recover', NULL, NULL, NULL, NULL)->>'outcome' <> 'unchanged' THEN
    RAISE EXCEPTION 'A second worker must not reclaim an active lease';
  END IF;
  UPDATE public.transactions SET metadata=metadata || jsonb_build_object('santa_prepare_until', clock_timestamp()-interval '1 second') WHERE id=txn;
  IF public.transition_santa_savings_auto_debit(m, goal, daily_key, provider_reference, 'dispatch', txn, contribution, saved_method, NULL)->>'outcome' <> 'unchanged'
    OR public.transition_santa_savings_auto_debit(other_merchant, goal, daily_key, provider_reference, 'recover', NULL, NULL, NULL, NULL)->>'outcome' <> 'unchanged' THEN
    RAISE EXCEPTION 'An expired owner cannot dispatch and another merchant cannot reclaim';
  END IF;

  SELECT metadata INTO saved_metadata FROM public.transactions WHERE id=txn;
  UPDATE public.transactions SET metadata=metadata-'santa_dispatch_state' WHERE id=txn;
  IF public.transition_santa_savings_auto_debit(m, goal, daily_key, provider_reference, 'recover', NULL, NULL, NULL, NULL)->>'outcome' <> 'unchanged' THEN
    RAISE EXCEPTION 'A legacy markerless transaction must remain fenced';
  END IF;
  UPDATE public.transactions SET metadata=saved_metadata, gateway_response='{}'::jsonb WHERE id=txn;
  IF public.transition_santa_savings_auto_debit(m, goal, daily_key, provider_reference, 'recover', NULL, NULL, NULL, NULL)->>'outcome' <> 'unchanged' THEN
    RAISE EXCEPTION 'Provider evidence must keep both original keys fenced';
  END IF;
  UPDATE public.transactions SET gateway_response=NULL WHERE id=txn;

  INSERT INTO public.customer_savings_contributions (id, merchant_id, idempotency_key)
    VALUES (collision, m, 'unsent-santa-' || contribution::text);
  BEGIN
    PERFORM public.transition_santa_savings_auto_debit(m, goal, daily_key, provider_reference, 'recover', NULL, NULL, NULL, NULL);
    RAISE EXCEPTION 'Expected a collision during the second update';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  IF NOT EXISTS (SELECT 1 FROM public.transactions WHERE id=txn AND status='pending' AND gateway_reference=provider_reference) THEN
    RAISE EXCEPTION 'A partial cancellation must roll back the transaction key';
  END IF;
  DELETE FROM public.customer_savings_contributions WHERE id=collision;
  IF public.transition_santa_savings_auto_debit(m, goal, daily_key, provider_reference, 'recover', NULL, NULL, NULL, NULL)->>'outcome' <> 'cancelled' THEN
    RAISE EXCEPTION 'An expired, proven-unsent preparation must release both keys';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.transactions WHERE id=txn AND status='cancelled' AND metadata->>'undispatched_gateway_reference'=provider_reference)
    OR NOT EXISTS (SELECT 1 FROM public.customer_savings_contributions WHERE id=contribution AND status='cancelled' AND metadata->>'undispatched_idempotency_key'=daily_key) THEN
    RAISE EXCEPTION 'The retired rows must retain their original references for audit';
  END IF;

  previous_txn := txn;
  prepared := public.prepare_santa_savings_auto_debit(m, goal, shopper, 100, daily_key, provider_reference, scheduled);
  txn := (prepared->>'transactionId')::uuid;
  contribution := (prepared->>'contributionId')::uuid;
  IF txn IS NULL OR previous_txn=txn THEN RAISE EXCEPTION 'Released keys must admit a fresh preparation'; END IF;
  UPDATE public.transactions SET metadata=jsonb_set(metadata, '{period_key}', '"2000-01-01"') WHERE id=txn;
  IF public.transition_santa_savings_auto_debit(m, goal, daily_key, provider_reference, 'dispatch', txn, contribution, saved_method, NULL)->>'outcome' <> 'unchanged' THEN
    RAISE EXCEPTION 'Dispatch must use the current Lagos day';
  END IF;
  UPDATE public.transactions SET metadata=jsonb_set(metadata, '{period_key}', to_jsonb(day_key)) WHERE id=txn;

  UPDATE public.customer_savings_goals SET current_amount=target_amount-100 WHERE id=goal RETURNING current_amount INTO previous_balance;
  UPDATE public.customer_savings_goals SET current_amount=target_amount-99 WHERE id=goal;
  IF public.transition_santa_savings_auto_debit(m, goal, daily_key, provider_reference, 'dispatch', txn, contribution, saved_method, NULL)->>'outcome' <> 'unchanged' THEN
    RAISE EXCEPTION 'Dispatch must reject a stale amount above the current target headroom';
  END IF;
  UPDATE public.customer_savings_goals SET current_amount=previous_balance WHERE id=goal;
  IF public.transition_santa_savings_auto_debit(m, goal, daily_key, provider_reference, 'dispatch', txn, contribution, gen_random_uuid(), NULL)->>'outcome' <> 'unchanged' THEN
    RAISE EXCEPTION 'Dispatch must use the same saved payment method the worker loaded';
  END IF;

  RESET ROLE;
  UPDATE public.merchant_feature_settings SET customer_device_savings_auto_debit_enabled=false WHERE merchant_id=m;
  SET LOCAL ROLE service_role;
  IF public.transition_santa_savings_auto_debit(m, goal, daily_key, provider_reference, 'dispatch', txn, contribution, saved_method, NULL)->>'outcome' <> 'unchanged' THEN
    RAISE EXCEPTION 'Dispatch must recheck merchant auto-debit consent';
  END IF;
  RESET ROLE;
  UPDATE public.merchant_feature_settings SET customer_device_savings_auto_debit_enabled=true WHERE merchant_id=m;
  SET LOCAL ROLE service_role;
  dispatch_result := public.authorize_santa_savings_auto_debit(m, goal, daily_key, provider_reference, txn, contribution, saved_method, dispatch_receipt);
  IF dispatch_result->>'outcome' <> 'dispatch_authorized' OR (dispatch_result->>'dispatchReceipt')::uuid IS DISTINCT FROM dispatch_receipt THEN
    RAISE EXCEPTION 'Expected to authorize the fresh preparation once and echo the worker receipt';
  END IF;
  IF public.transition_santa_savings_auto_debit(m, goal, daily_key, provider_reference, 'dispatch', txn, contribution, saved_method, NULL)->>'outcome' <> 'unchanged' THEN
    RAISE EXCEPTION 'A second worker cannot authorize the same preparation';
  END IF;
  UPDATE public.transactions SET metadata=metadata || jsonb_build_object('santa_prepare_until', clock_timestamp()-interval '1 second') WHERE id=txn;
  IF public.transition_santa_savings_auto_debit(m, goal, daily_key, provider_reference, 'recover', NULL, NULL, NULL, NULL)->>'outcome' <> 'unchanged'
    OR public.transition_santa_savings_auto_debit(m, goal, daily_key, provider_reference, 'release', txn, contribution, NULL, NULL)->>'outcome' <> 'unchanged' THEN
    RAISE EXCEPTION 'An authorized debit must stay fenced even after its preparation lease expires';
  END IF;
  IF public.transition_santa_savings_auto_debit(m, goal, daily_key, provider_reference, 'cancel_authorized', txn, contribution, NULL, gen_random_uuid())->>'outcome' <> 'unchanged' THEN
    RAISE EXCEPTION 'A different receipt must not retire an authorized debit';
  END IF;
  IF public.transition_santa_savings_auto_debit(m, goal, daily_key, provider_reference, 'cancel_authorized', txn, contribution, NULL, dispatch_receipt)->>'outcome' <> 'cancelled' THEN
    RAISE EXCEPTION 'Only the original receipt may retire an untouched authorized pair';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.transactions WHERE id=txn AND status='cancelled' AND gateway_reference=provider_reference AND gateway_response IS NULL)
    OR NOT EXISTS (SELECT 1 FROM public.customer_savings_contributions WHERE id=contribution AND status='cancelled' AND idempotency_key=daily_key AND wallet_transaction_id IS NULL)
  THEN RAISE EXCEPTION 'Retiring a late authorization must preserve the canonical keys'; END IF;
END;
$$;
RESET ROLE;
