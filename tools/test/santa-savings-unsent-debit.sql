SET LOCAL ROLE service_role;
DO $$
DECLARE
  release_fn regprocedure := 'public.cancel_unsent_santa_savings_auto_debit(uuid,uuid,uuid,uuid,text,text,boolean)'::regprocedure;
  merchant_id uuid := '10000000-0000-4000-8000-000000000001';
  other_merchant uuid := '10000000-0000-4000-8000-000000000099';
  customer_id uuid := '20000000-0000-4000-8000-000000000003';
  goal_id uuid;
  txn uuid := gen_random_uuid();
  contribution uuid := gen_random_uuid();
  collision uuid := gen_random_uuid();
  retry_txn uuid := gen_random_uuid();
  retry_contribution uuid := gen_random_uuid();
  daily_key text;
  provider_reference text;
  txn_metadata jsonb;
BEGIN
  IF has_function_privilege('anon', release_fn, 'EXECUTE')
    OR has_function_privilege('authenticated', release_fn, 'EXECUTE')
    OR NOT has_function_privilege('service_role', release_fn, 'EXECUTE')
    OR (SELECT prosecdef FROM pg_proc WHERE oid=release_fn)
  THEN RAISE EXCEPTION 'Unsent debit cancellation must be service-role only and use caller privileges'; END IF;

  SELECT e.goal_id INTO STRICT goal_id FROM public.santa_savings_entries e
    WHERE e.decision='approved' AND e.verified_amount=739812.51;
  daily_key := 'savings:' || goal_id::text || ':2026-12-25';
  provider_reference := 'SVG-' || left(replace(goal_id::text, '-', ''), 12) || '-2026-12-25';
  txn_metadata := jsonb_build_object('transaction_type', 'savings_auto_debit',
    'goal_id', goal_id, 'customer_id', customer_id, 'idempotency_key', daily_key);
  INSERT INTO public.transactions (id, merchant_id, gateway, transaction_type, status, gateway_reference, metadata)
    VALUES (txn, merchant_id, 'paystack', 'payment', 'pending', provider_reference, txn_metadata);
  INSERT INTO public.customer_savings_contributions
    (id, goal_id, merchant_id, customer_id, transaction_id, amount, source_type, status, idempotency_key, metadata)
    VALUES (contribution, goal_id, merchant_id, customer_id, txn, 100, 'paystack_authorization', 'processing',
      daily_key, jsonb_build_object('request_fingerprint', jsonb_build_object('sourceId', txn)));

  IF public.cancel_unsent_santa_savings_auto_debit(other_merchant, goal_id, txn, contribution, daily_key, provider_reference, true) THEN
    RAISE EXCEPTION 'A different merchant must not release the claim';
  END IF;
  UPDATE public.transactions SET gateway_response='{}'::jsonb WHERE id=txn;
  IF public.cancel_unsent_santa_savings_auto_debit(merchant_id, goal_id, txn, contribution, daily_key, provider_reference, true) THEN
    RAISE EXCEPTION 'Provider evidence must keep both original keys fenced';
  END IF;
  UPDATE public.transactions SET gateway_response=NULL WHERE id=txn;

  INSERT INTO public.customer_savings_contributions (id, merchant_id, idempotency_key)
    VALUES (collision, merchant_id, 'unsent-santa-' || contribution::text);
  BEGIN
    PERFORM public.cancel_unsent_santa_savings_auto_debit(merchant_id, goal_id, txn, contribution, daily_key, provider_reference, true);
    RAISE EXCEPTION 'Expected a collision during the second update';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  IF NOT EXISTS (SELECT 1 FROM public.transactions WHERE id=txn AND status='pending' AND gateway_reference=provider_reference)
    OR NOT EXISTS (SELECT 1 FROM public.customer_savings_contributions WHERE id=contribution AND status='processing' AND idempotency_key=daily_key)
  THEN RAISE EXCEPTION 'A partial cancellation must roll back both keys'; END IF;
  DELETE FROM public.customer_savings_contributions WHERE id=collision;

  IF NOT public.cancel_unsent_santa_savings_auto_debit(merchant_id, goal_id, txn, contribution, daily_key, provider_reference, true) THEN
    RAISE EXCEPTION 'The exact unsent pair must release for retry';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.transactions WHERE id=txn AND status='cancelled'
      AND gateway_reference='unsent-santa-' || txn::text AND metadata->>'undispatched_gateway_reference'=provider_reference)
    OR NOT EXISTS (SELECT 1 FROM public.customer_savings_contributions WHERE id=contribution AND status='cancelled'
      AND idempotency_key='unsent-santa-' || contribution::text AND metadata->>'undispatched_idempotency_key'=daily_key)
  THEN RAISE EXCEPTION 'The audit rows must preserve their original keys'; END IF;

  INSERT INTO public.transactions (id, merchant_id, gateway, transaction_type, status, gateway_reference, metadata)
    VALUES (retry_txn, merchant_id, 'paystack', 'payment', 'pending', provider_reference, txn_metadata);
  INSERT INTO public.customer_savings_contributions
    (id, goal_id, merchant_id, customer_id, transaction_id, amount, source_type, status, idempotency_key, metadata)
    VALUES (retry_contribution, goal_id, merchant_id, customer_id, retry_txn, 100, 'paystack_authorization', 'processing',
      daily_key, jsonb_build_object('request_fingerprint', jsonb_build_object('sourceId', retry_txn)));
  IF public.cancel_unsent_santa_savings_auto_debit(merchant_id, goal_id, txn, contribution, daily_key, provider_reference, true) THEN
    RAISE EXCEPTION 'Stale row IDs must not move the new retry claim';
  END IF;
  IF NOT public.cancel_unsent_santa_savings_auto_debit(merchant_id, goal_id, retry_txn, retry_contribution, daily_key, provider_reference, false) THEN
    RAISE EXCEPTION 'A definite cutoff outcome must cancel the exact unsent pair';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.transactions WHERE id=retry_txn AND status='cancelled' AND gateway_reference=provider_reference)
    OR NOT EXISTS (SELECT 1 FROM public.customer_savings_contributions WHERE id=retry_contribution AND status='cancelled' AND idempotency_key=daily_key)
  THEN RAISE EXCEPTION 'A definite cutoff outcome must keep both original keys'; END IF;
END;
$$;
RESET ROLE;
