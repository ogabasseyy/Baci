-- REGRESSION TEST (behaviour): Petrock IMEI checks paid from the PiggyVest
-- wallet, part 2 (part 1 is piggyvest_imei_petrock_wallet_pay.sql): an
-- unplaced order is cancelled only once its refund is owed; a store-credit
-- debit of a wallet-paid lookup is refused; store-credit Petrock checks are
-- unchanged; only the server-side worker reaches the new functions.
-- Registered in replay-registry folder
-- 20261129180000_imei_petrock_piggyvest_wallet_pay.
\set ON_ERROR_STOP on
\ir piggyvest_imei_petrock_wallet_pay.fixture.inc.sql

-- 4. Cancelled before the order was placed: only once the refund is owed.
SELECT set_config('test.cancel_op', pg_temp.delivering(current_setting('test.cancel'), 'txn-petrock-cancel'), true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.imei_call('begin_piggyvest_petrock_imei_submission',
  pg_temp.begin_args(current_setting('test.cancel'), 'ref-cancel'));
DO $$
BEGIN
  IF NOT pg_temp.refused(pg_catalog.format('SELECT pg_temp.imei_call(%L, %L::jsonb)',
      'cancel_unsubmitted_petrock_imei_lookup', jsonb_build_object('p_lookup_id', current_setting('test.cancel'))),
    'imei_access_cancellation_refund_not_owed') THEN
    RAISE EXCEPTION 'a wallet-paid lookup was cancelled before its refund was owed';
  END IF;
END $$;
RESET ROLE;
SELECT pg_temp.wp_assert(pg_temp.wp_finish(current_setting('test.cancel_op'), 'failed') = 'refund_owed',
  'the unplaced order could not owe its refund');
SET LOCAL ROLE authenticated;
DO $$
DECLARE v_args jsonb := jsonb_build_object('p_lookup_id', current_setting('test.cancel'));
BEGIN
  IF pg_temp.imei_call('cancel_unsubmitted_petrock_imei_lookup', v_args) IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'the refunded unplaced order was not cancelled';
  END IF;
  IF pg_temp.imei_call('cancel_unsubmitted_petrock_imei_lookup', v_args) IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'a replayed cancellation was refused';
  END IF;
END $$;
RESET ROLE;
SELECT pg_temp.wp_assert(pg_temp.status(current_setting('test.cancel')) = 'refunded_error', 'the cancelled lookup is not refunded');
-- REGRESSION (CodeRabbit major): a replayed begin of the refunded lookup's
-- own submission is refused, so no order follows a refund.
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  IF NOT pg_temp.refused(pg_catalog.format('SELECT pg_temp.imei_call(%L, %L::jsonb)',
      'begin_piggyvest_petrock_imei_submission', pg_temp.begin_args(current_setting('test.cancel'), 'ref-cancel')),
    'imei_access_lookup_not_pending') THEN
    RAISE EXCEPTION 'a replayed begin of a refunded lookup was accepted';
  END IF;
END $$;
RESET ROLE;
SELECT pg_temp.wp_assert(pg_temp.store_credit_rows(current_setting('test.cancel')) = 0, 'the cancellation refunded store credit');
SELECT pg_temp.wp_assert(pg_temp.wp_refunds(current_setting('test.cancel_op')) = 1, 'the cancellation did not owe exactly one refund');

-- 5. A store-credit debit of a lookup paid from the wallet is refused.
INSERT INTO public.customer_wallets (customer_id, merchant_id, available_balance)
VALUES ('f9a10000-0000-4000-8000-000000000003', 'f9a10000-0000-4000-8000-000000000002', 5000);
SELECT set_config('test.debit_op', pg_temp.wp_dispatched(current_setting('test.debit'), 50000), true);
SELECT pg_temp.wp_assert(pg_temp.refused(pg_catalog.format(
    'SELECT * FROM public.redeem_imei_wallet_and_begin_provider_submission(%L::uuid, %L::uuid, 500, %L::uuid, %L, %L, %L, %L, 0.5, clock_timestamp())',
    'f9a10000-0000-4000-8000-000000000003', 'f9a10000-0000-4000-8000-000000000002',
    current_setting('test.debit'), 'petrock', 'ref-debit', repeat('f', 64), 'ciphertext'),
  'imei_lookup_paid_from_piggyvest_wallet'), 'store credit was debited for a wallet-paid lookup');
SELECT pg_temp.wp_assert(pg_temp.store_credit_rows(current_setting('test.debit')) = 0, 'a store-credit row was written');
SELECT pg_temp.wp_assert((SELECT available_balance FROM public.customer_wallets
  WHERE customer_id = 'f9a10000-0000-4000-8000-000000000003') = 5000, 'the store-credit balance moved');

-- 6. Store-credit Petrock checks are unchanged: a failure refunds store
-- credit, and an unplaced order is cancelled with a store-credit refund.
SET LOCAL ROLE authenticated;
SELECT set_config('test.sc_fail', pg_temp.new_lookup(), true);
SELECT set_config('test.sc_cancel', pg_temp.new_lookup(), true);
RESET ROLE;
DO $$
DECLARE v_lookup text;
BEGIN
  FOREACH v_lookup IN ARRAY ARRAY[current_setting('test.sc_fail'), current_setting('test.sc_cancel')] LOOP
    PERFORM * FROM public.redeem_imei_wallet_and_begin_provider_submission(
      'f9a10000-0000-4000-8000-000000000003', 'f9a10000-0000-4000-8000-000000000002', 500,
      -- One feedback token per in-flight lookup (the token hash is unique).
      v_lookup::uuid, 'petrock', 'ref-' || v_lookup, md5(v_lookup) || md5('f' || v_lookup), 'ciphertext', 0.5,
      clock_timestamp());
  END LOOP;
  PERFORM pg_temp.wp_assert((SELECT available_balance FROM public.customer_wallets
    WHERE customer_id = 'f9a10000-0000-4000-8000-000000000003') = 4000, 'store credit was not debited');
  PERFORM pg_temp.wp_assert(public.record_petrock_imei_submission(current_setting('test.sc_fail')::uuid,
    'order-sc', 'new', clock_timestamp()), 'the store-credit order was not recorded');
  PERFORM pg_temp.wp_assert(pg_temp.finalize(current_setting('test.sc_fail'), 'refunded_error'),
    'the store-credit failure was not saved');
  PERFORM pg_temp.wp_assert(pg_temp.status(current_setting('test.sc_fail')) = 'refunded_error', 'store-credit failure not refunded');
  PERFORM pg_temp.wp_assert((SELECT cached_response ? 'refund' FROM public.imei_lookups
    WHERE id = current_setting('test.sc_fail')::uuid) IS FALSE, 'a store-credit failure got the wallet refund marker');
  PERFORM pg_temp.wp_assert((SELECT available_balance FROM public.customer_wallets
    WHERE customer_id = 'f9a10000-0000-4000-8000-000000000003') = 4500, 'the store-credit failure was not refunded');
END $$;
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  IF pg_temp.imei_call('cancel_unsubmitted_petrock_imei_lookup',
      jsonb_build_object('p_lookup_id', current_setting('test.sc_cancel'))) IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'the unplaced store-credit order was not cancelled';
  END IF;
END $$;
RESET ROLE;
SELECT pg_temp.wp_assert(pg_temp.status(current_setting('test.sc_cancel')) = 'refunded_error', 'store-credit cancel not refunded');
SELECT pg_temp.wp_assert((SELECT available_balance FROM public.customer_wallets
  WHERE customer_id = 'f9a10000-0000-4000-8000-000000000003') = 5000, 'the store-credit cancellation was not refunded');

-- 7. Only the server-side worker reaches the new functions.
DO $$
BEGIN
  PERFORM pg_temp.wp_assert(NOT has_function_privilege('authenticated',
    'piggyvest_primary.fail_petrock_imei_wallet_payment(uuid,text,uuid,uuid)', 'EXECUTE'), 'authenticated can open a refund');
  PERFORM pg_temp.wp_assert(NOT has_function_privilege('anon',
    'piggyvest_primary.fail_petrock_imei_wallet_payment(uuid,text,uuid,uuid)', 'EXECUTE'), 'anon can open a refund');
  PERFORM pg_temp.wp_assert(NOT has_function_privilege('service_role',
    'piggyvest_primary.fail_petrock_imei_wallet_payment(uuid,text,uuid,uuid)', 'EXECUTE'), 'service_role can open a refund');
  PERFORM pg_temp.wp_assert(has_function_privilege('piggyvest_primary_authorizer',
    'piggyvest_primary.fail_petrock_imei_wallet_payment(uuid,text,uuid,uuid)', 'EXECUTE'), 'the worker can not open a refund');
  PERFORM pg_temp.wp_assert(NOT has_function_privilege('authenticated',
    'piggyvest_primary.imei_wallet_payment_petrock_in_flight(uuid,text,uuid)', 'EXECUTE'), 'authenticated can read in flight');
  PERFORM pg_temp.wp_assert(has_function_privilege('piggyvest_primary_authorizer',
    'piggyvest_primary.imei_wallet_payment_petrock_in_flight(uuid,text,uuid)', 'EXECUTE'), 'the worker can not read in flight');
  PERFORM pg_temp.wp_assert(NOT has_function_privilege('authenticated',
    'piggyvest_primary.refuse_store_credit_debit_of_wallet_paid_imei_check()', 'EXECUTE'), 'authenticated can call the debit guard');
END $$;

ROLLBACK;
