DO $$
DECLARE
  lookup regprocedure := to_regprocedure('public.find_unbound_santa_savings_case(uuid[])');
BEGIN
  IF lookup IS NULL THEN RAISE EXCEPTION 'Santa staff binding lookup RPC is missing'; END IF;
  IF has_function_privilege('anon', lookup, 'EXECUTE')
    OR has_function_privilege('authenticated', lookup, 'EXECUTE')
    OR NOT has_function_privilege('service_role', lookup, 'EXECUTE')
    OR (SELECT prosecdef FROM pg_proc WHERE oid=lookup)
  THEN RAISE EXCEPTION 'Santa staff binding lookup must use caller privileges and be service-role only'; END IF;

  IF has_table_privilege('service_role', 'public.santa_savings_entries', 'SELECT')
    OR EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='santa_savings_entries'
        AND has_column_privilege('service_role', 'public.santa_savings_entries', column_name, 'SELECT')
          <> (column_name = ANY(ARRAY[
            'goal_id','merchant_id','customer_id','device_name','device_price','letter','good_deed',
            'verified_amount','decision','chatwoot_attempted_at','chatwoot_checked_at',
            'chatwoot_conversation_id','chatwoot_quarantined_at'
          ]))
    )
  THEN RAISE EXCEPTION 'Service role must read exactly the Santa staff queue columns'; END IF;
  IF has_column_privilege('service_role', 'public.santa_savings_entries', 'letter', 'UPDATE')
    OR NOT has_column_privilege('service_role', 'public.santa_savings_entries', 'chatwoot_checked_at', 'UPDATE')
  THEN RAISE EXCEPTION 'Santa staff queue must update markers only'; END IF;
END $$;
SET LOCAL ROLE service_role;
DO $$
DECLARE
  m uuid := '10000000-0000-4000-8000-000000000001';
  other_merchant uuid := '10000000-0000-4000-8000-000000000002';
BEGIN
  IF public.find_unbound_santa_savings_case(ARRAY[]::uuid[]) IS DISTINCT FROM m
    OR public.find_unbound_santa_savings_case(ARRAY[other_merchant]) IS DISTINCT FROM m
    OR public.find_unbound_santa_savings_case(ARRAY[other_merchant,m]) IS NOT NULL
  THEN RAISE EXCEPTION 'The binding lookup must return only pending unbound merchants'; END IF;

  UPDATE public.santa_savings_entries SET chatwoot_conversation_id=7
    WHERE merchant_id=m AND decision='approved';
  UPDATE public.santa_savings_entries SET chatwoot_quarantined_at=clock_timestamp()
    WHERE merchant_id=m AND decision='review';
  IF public.find_unbound_santa_savings_case(ARRAY[]::uuid[]) IS NOT NULL
  THEN RAISE EXCEPTION 'Delivered and quarantined cases must be excluded from the binding lookup'; END IF;
END $$;
RESET ROLE;
SAVEPOINT santa_aging;
\ir santa-savings-debit-aging.sql
ROLLBACK TO SAVEPOINT santa_aging;
RELEASE SAVEPOINT santa_aging;
SAVEPOINT santa_reconciliation;
\ir santa-savings-debit-reconciliation.sql
ROLLBACK TO SAVEPOINT santa_reconciliation;
RELEASE SAVEPOINT santa_reconciliation;
\ir santa-savings-unsent-debit.sql
DELETE FROM public.customers WHERE id='20000000-0000-4000-8000-000000000002';
DELETE FROM public.merchants WHERE id='10000000-0000-4000-8000-000000000001';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.santa_savings_entries) THEN
    RAISE EXCEPTION 'Deleting accounts must not leave Santa letters behind';
  END IF;
END $$;
ROLLBACK;
