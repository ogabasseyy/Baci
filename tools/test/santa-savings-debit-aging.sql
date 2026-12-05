SET LOCAL ROLE service_role;
DO $$
DECLARE
  sweep_fn regprocedure := 'public.retire_expired_prior_day_santa_debits()'::regprocedure;
  m uuid := '10000000-0000-4000-8000-000000000001';
  shopper uuid := '20000000-0000-4000-8000-000000000003';
  today date := (clock_timestamp() AT TIME ZONE 'Africa/Lagos')::date;
  goal uuid;
  period date;
  scheduled timestamptz;
  rows jsonb;
  txn uuid;
  contribution uuid;
  retired integer;
BEGIN
  IF has_function_privilege('anon', sweep_fn, 'EXECUTE')
    OR has_function_privilege('authenticated', sweep_fn, 'EXECUTE')
    OR NOT has_function_privilege('service_role', sweep_fn, 'EXECUTE')
    OR (SELECT prosecdef FROM pg_proc WHERE oid=sweep_fn) THEN
    RAISE EXCEPTION 'The aging sweep must run only with the existing worker role';
  END IF;
  SELECT e.goal_id INTO STRICT goal FROM public.santa_savings_entries e WHERE e.customer_id=shopper;

  FOR age IN 0..40 LOOP
    period := today - age;
    scheduled := (period::timestamp + interval '12 hours') AT TIME ZONE 'Africa/Lagos';
    rows := public.prepare_santa_savings_auto_debit(m, goal, shopper, 100,
      'savings:' || goal::text || ':' || period::text,
      'SVG-' || left(replace(goal::text, '-', ''), 12) || '-' || period::text, scheduled);
    txn := (rows->>'transactionId')::uuid;
    contribution := (rows->>'contributionId')::uuid;
    IF txn IS NULL OR contribution IS NULL THEN RAISE EXCEPTION 'Expected synthetic preparation'; END IF;
    UPDATE public.transactions SET metadata=metadata || jsonb_build_object(
      'santa_prepare_until', clock_timestamp()-interval '1 second', 'aging_fixture', age
    ) WHERE id=txn;

    CASE age
      WHEN 35 THEN UPDATE public.transactions SET metadata=metadata || '{"santa_dispatch_state":"dispatch_authorized"}'::jsonb WHERE id=txn;
      WHEN 36 THEN UPDATE public.transactions SET metadata=metadata-'santa_dispatch_state' WHERE id=txn;
      WHEN 37 THEN UPDATE public.transactions SET gateway_response='{}'::jsonb WHERE id=txn;
      WHEN 38 THEN UPDATE public.transactions SET metadata=metadata || '{"santa_prepare_until":"invalid"}'::jsonb WHERE id=txn;
      WHEN 39 THEN UPDATE public.transactions SET metadata=metadata || jsonb_build_object('santa_prepare_until', clock_timestamp()+interval '2 minutes') WHERE id=txn;
      WHEN 40 THEN UPDATE public.customer_savings_contributions SET metadata='{}'::jsonb WHERE id=contribution;
      ELSE NULL;
    END CASE;
  END LOOP;

  retired := public.retire_expired_prior_day_santa_debits();
  IF retired <> 32 THEN RAISE EXCEPTION 'The aging sweep must retire at most one bounded batch: %', retired; END IF;
  retired := public.retire_expired_prior_day_santa_debits();
  IF retired <> 2 THEN RAISE EXCEPTION 'The next sweep must retire the remaining proven older claims: %', retired; END IF;
  retired := public.retire_expired_prior_day_santa_debits();
  IF retired <> 0 THEN RAISE EXCEPTION 'A completed sweep must be idempotent'; END IF;

  IF EXISTS (
    SELECT 1 FROM public.transactions AS t
    JOIN public.customer_savings_contributions AS c ON c.transaction_id=t.id
    WHERE (t.metadata->>'aging_fixture')::int BETWEEN 1 AND 34
      AND (t.status <> 'cancelled' OR c.status <> 'cancelled' OR t.gateway_response IS NOT NULL
        OR c.wallet_transaction_id IS NOT NULL OR t.gateway_reference NOT LIKE 'SVG-%'
        OR c.idempotency_key IS DISTINCT FROM t.metadata->>'idempotency_key')
  ) THEN RAISE EXCEPTION 'Expired older-day rows must stay fenced by both canonical keys'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.transactions AS t
    JOIN public.customer_savings_contributions AS c ON c.transaction_id=t.id
    WHERE ((t.metadata->>'aging_fixture')::int = 0 OR (t.metadata->>'aging_fixture')::int >= 35)
      AND (t.status <> 'pending' OR c.status <> 'processing')
  ) THEN RAISE EXCEPTION 'Today, active leases, ambiguous states and mismatched pairs must stay untouched'; END IF;
END;
$$;
RESET ROLE;
