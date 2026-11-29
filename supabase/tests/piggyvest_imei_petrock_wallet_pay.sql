-- REGRESSION TEST (behaviour): Petrock (asynchronous) IMEI checks paid from
-- the PiggyVest wallet (migration 20261129120000_imei_petrock_piggyvest_wallet_pay).
-- The order is recorded with no store-credit debit only while the payment's
-- delivery is claimed; the result is saved only while it is claimed; a
-- failure only once its PiggyVest refund is owed (exactly once, by the poller
-- holding the lookup's lease); the drain sees an in-flight order; and a
-- store-credit debit of a wallet-paid lookup is refused. Signed calls, like
-- the other imei_lookup_access suites. Registered in replay-registry folder
-- 20261129120000_imei_petrock_piggyvest_wallet_pay.
\set ON_ERROR_STOP on
\ir piggyvest_wallet_pay.fixture.inc.sql

INSERT INTO private.imei_access_secrets(singleton, secret)
  VALUES (true, 'test-imei-access-secret-at-least-32-bytes')
  ON CONFLICT (singleton) DO UPDATE SET secret = excluded.secret;
SELECT set_config('request.jwt.claim.sub', 'f9a10000-0000-4000-8000-000000000001', true);
SELECT set_config('request.jwt.claims', jsonb_build_object(
  'sub', 'f9a10000-0000-4000-8000-000000000001', 'role', 'authenticated')::text, true);

CREATE FUNCTION pg_temp.imei_call(operation text, args jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE payload text; issued bigint := floor(extract(epoch FROM clock_timestamp()));
BEGIN
  payload := jsonb_build_object('version', 1, 'actor', 'f9a10000-0000-4000-8000-000000000001',
    'customer', 'f9a10000-0000-4000-8000-000000000003',
    'merchant', 'f9a10000-0000-4000-8000-000000000002', 'operation', operation,
    'issuedAt', issued, 'expiresAt', issued + 120, 'args', args)::text;
  RETURN public.imei_lookup_access(payload, encode(extensions.hmac('baci:imei-access:v1:' || payload,
    'test-imei-access-secret-at-least-32-bytes', 'sha256'), 'hex'));
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.imei_call(text, jsonb) TO PUBLIC;
-- A refusal with exactly this message (any SQLSTATE).
CREATE FUNCTION pg_temp.refused(p_sql text, expected text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN false;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM <> expected THEN RAISE NOTICE 'refused with %, expected %', SQLERRM, expected; END IF;
  RETURN SQLERRM = expected;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.refused(text, text) TO PUBLIC;
CREATE FUNCTION pg_temp.new_lookup() RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.imei_call('insert_pending', jsonb_build_object(
    'customer_id', 'f9a10000-0000-4000-8000-000000000003', 'merchant_id', 'f9a10000-0000-4000-8000-000000000002',
    'tier', 'simLock', 'imei_hash', repeat('b', 64), 'device_category', 'smartphone',
    'idempotency_key', gen_random_uuid(), 'amount_ngn', 500, 'status', 'pending')) ->> 'id';
$$;
GRANT EXECUTE ON FUNCTION pg_temp.new_lookup() TO PUBLIC;
-- The begin step's arguments for one submission reference.
CREATE FUNCTION pg_temp.begin_args(p_lookup text, p_reference text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('p_lookup_id', p_lookup, 'p_provider', 'petrock',
    'p_reference_id', p_reference, 'p_feedback_token_hash', repeat('f', 64),
    'p_identifier_ciphertext', 'ciphertext', 'p_cost_usd', 0.5,
    'p_provider_attempt_started_at', clock_timestamp()::text, 'p_device_category', 'smartphone');
$$;
GRANT EXECUTE ON FUNCTION pg_temp.begin_args(text, text) TO PUBLIC;
-- A wallet payment of the lookup's price (500 NGN), confirmed and claimed.
CREATE FUNCTION pg_temp.delivering(p_lookup text, p_txn text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_op text := pg_temp.wp_dispatched(p_lookup, 50000);
BEGIN
  PERFORM pg_temp.wp_settle(pg_temp.wp_pay_proof(v_op, p_txn, 50000));
  PERFORM pg_temp.wp_claim(v_op);
  RETURN v_op;
END $$;
CREATE FUNCTION pg_temp.status(p_lookup text) RETURNS text LANGUAGE sql AS $$
  SELECT status FROM public.imei_lookups WHERE id = p_lookup::uuid;
$$;
CREATE FUNCTION pg_temp.fail(p_lookup text, p_lease uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT piggyvest_primary.fail_petrock_imei_wallet_payment(
    'f9a10000-0000-4000-8000-000000000006'::uuid, 'staging', p_lookup::uuid, p_lease);
$$;
CREATE FUNCTION pg_temp.in_flight(p_op text) RETURNS boolean LANGUAGE sql AS $$
  SELECT piggyvest_primary.imei_wallet_payment_petrock_in_flight(
    'f9a10000-0000-4000-8000-000000000006'::uuid, 'staging', p_op::uuid);
$$;
CREATE FUNCTION pg_temp.finalize(p_lookup text, p_status text, p_lease uuid DEFAULT NULL) RETURNS boolean
LANGUAGE sql AS $$
  SELECT public.finalize_petrock_imei_lookup(p_lookup::uuid, p_status,
    jsonb_build_object('success', p_status = 'completed'), CASE WHEN p_status = 'completed' THEN 200 ELSE 502 END,
    'terminal', NULL, p_lease);
$$;
CREATE FUNCTION pg_temp.store_credit_rows(p_lookup text) RETURNS integer LANGUAGE sql AS $$
  SELECT count(*)::integer FROM public.customer_wallet_transactions WHERE source_id = p_lookup::uuid;
$$;

SELECT pg_temp.wp_collection();
SET LOCAL ROLE authenticated;
SELECT set_config('test.ok', pg_temp.new_lookup(), true);
SELECT set_config('test.fail', pg_temp.new_lookup(), true);
SELECT set_config('test.early', pg_temp.new_lookup(), true);
SELECT set_config('test.cancel', pg_temp.new_lookup(), true);
SELECT set_config('test.debit', pg_temp.new_lookup(), true);
RESET ROLE;

-- 0. A wallet-paid start records the provider it priced (and only a known
-- one), and the status read returns it for delivery.
SET LOCAL ROLE authenticated;
DO $$
DECLARE v_id text;
BEGIN
  v_id := pg_temp.imei_call('insert_pending', jsonb_build_object(
    'customer_id', 'f9a10000-0000-4000-8000-000000000003', 'merchant_id', 'f9a10000-0000-4000-8000-000000000002',
    'tier', 'simLock', 'imei_hash', repeat('b', 64), 'device_category', 'smartphone',
    'idempotency_key', gen_random_uuid(), 'amount_ngn', 500, 'status', 'pending', 'provider', 'petrock')) ->> 'id';
  IF (pg_temp.imei_call('read_status', jsonb_build_object('lookup_id', v_id)) ->> 'provider') IS DISTINCT FROM 'petrock' THEN
    RAISE EXCEPTION 'the priced provider was not recorded';
  END IF;
  IF NOT pg_temp.refused(pg_catalog.format('SELECT pg_temp.imei_call(%L, %L::jsonb)', 'insert_pending',
      jsonb_build_object('customer_id', 'f9a10000-0000-4000-8000-000000000003',
        'merchant_id', 'f9a10000-0000-4000-8000-000000000002', 'tier', 'simLock', 'imei_hash', repeat('b', 64),
        'idempotency_key', gen_random_uuid(), 'amount_ngn', 500, 'status', 'pending', 'provider', 'other')),
    'imei_access_insert_invalid') THEN
    RAISE EXCEPTION 'an unknown provider was recorded';
  END IF;
END $$;
RESET ROLE;

-- 1. The order is recorded only while the payment's delivery is claimed.
SELECT set_config('test.early_op', pg_temp.wp_dispatched(current_setting('test.early'), 50000), true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  -- Sent but not confirmed: no order.
  IF NOT pg_temp.refused(pg_catalog.format('SELECT pg_temp.imei_call(%L, %L::jsonb)',
      'begin_piggyvest_petrock_imei_submission', pg_temp.begin_args(current_setting('test.early'), 'ref-early')),
    'imei_access_petrock_wallet_pay_not_delivering') THEN
    RAISE EXCEPTION 'a Petrock order was recorded before its payment was confirmed';
  END IF;
  -- No payment at all: no order.
  IF NOT pg_temp.refused(pg_catalog.format('SELECT pg_temp.imei_call(%L, %L::jsonb)',
      'begin_piggyvest_petrock_imei_submission', pg_temp.begin_args(current_setting('test.debit'), 'ref-none')),
    'imei_access_petrock_wallet_pay_not_delivering') THEN
    RAISE EXCEPTION 'a Petrock order was recorded with no payment';
  END IF;
END $$;
RESET ROLE;
SELECT pg_temp.wp_assert(pg_temp.status(current_setting('test.early')) = 'pending', 'a refused begin changed the lookup');

-- 2. Delivered: recorded with no debit, saved while claimed, never refunded.
SELECT set_config('test.ok_op', pg_temp.delivering(current_setting('test.ok'), 'txn-petrock-ok'), true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE v_args jsonb := pg_temp.begin_args(current_setting('test.ok'), 'ref-ok');
BEGIN
  IF pg_temp.imei_call('begin_piggyvest_petrock_imei_submission', v_args) IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'the wallet-paid Petrock order was not recorded';
  END IF;
  -- A replay of the same submission answers true and changes nothing.
  IF pg_temp.imei_call('begin_piggyvest_petrock_imei_submission', v_args) IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'a replayed Petrock submission was refused';
  END IF;
  -- Another submission of the same lookup is refused.
  IF NOT pg_temp.refused(pg_catalog.format('SELECT pg_temp.imei_call(%L, %L::jsonb)',
      'begin_piggyvest_petrock_imei_submission', pg_temp.begin_args(current_setting('test.ok'), 'ref-other')),
    'imei_access_lookup_not_pending') THEN
    RAISE EXCEPTION 'a second Petrock order was recorded for one payment';
  END IF;
END $$;
RESET ROLE;
DO $$
DECLARE v_lookup public.imei_lookups%ROWTYPE;
BEGIN
  SELECT * INTO v_lookup FROM public.imei_lookups WHERE id = current_setting('test.ok')::uuid;
  PERFORM pg_temp.wp_assert(v_lookup.status = 'provider_submitting' AND v_lookup.provider = 'petrock'
    AND v_lookup.reference_id = 'ref-ok', 'the submission metadata was not recorded');
  PERFORM pg_temp.wp_assert(pg_temp.store_credit_rows(current_setting('test.ok')) = 0, 'store credit was debited');
  PERFORM pg_temp.wp_assert(pg_temp.in_flight(current_setting('test.ok_op')), 'a submitting order is not in flight');
  PERFORM pg_temp.wp_assert(public.record_petrock_imei_submission(current_setting('test.ok')::uuid,
    'order-ok', 'new', clock_timestamp()), 'the placed order was not recorded');
  PERFORM pg_temp.wp_assert(pg_temp.in_flight(current_setting('test.ok_op')), 'a placed order is not in flight');
  PERFORM pg_temp.wp_assert(pg_temp.finalize(current_setting('test.ok'), 'completed'), 'the result was not saved');
  PERFORM pg_temp.wp_assert(pg_temp.status(current_setting('test.ok')) = 'completed', 'the lookup did not complete');
  PERFORM pg_temp.wp_assert(NOT pg_temp.in_flight(current_setting('test.ok_op')), 'a delivered order is in flight');
  PERFORM pg_temp.wp_assert(piggyvest_primary.imei_wallet_payment_delivered(
    'f9a10000-0000-4000-8000-000000000006'::uuid, 'staging', current_setting('test.ok_op')::uuid),
    'the drain does not see the delivered check');
  PERFORM pg_temp.wp_assert(pg_temp.wp_refunds(current_setting('test.ok_op')) = 0, 'a delivered check owes a refund');
  -- A delivered check is never refunded afterwards.
  PERFORM pg_temp.wp_assert((pg_temp.fail(current_setting('test.ok'), NULL) ->> 'status') = 'conflict',
    'a delivered check was failed');
  PERFORM pg_temp.wp_assert(pg_temp.store_credit_rows(current_setting('test.ok')) = 0, 'store credit moved');
END $$;

-- 3. Failed: saved only once the refund is owed; exactly one refund, only by
-- the poller holding the lease; never a store-credit refund.
SELECT set_config('test.fail_op', pg_temp.delivering(current_setting('test.fail'), 'txn-petrock-fail'), true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.imei_call('begin_piggyvest_petrock_imei_submission',
  pg_temp.begin_args(current_setting('test.fail'), 'ref-fail'));
RESET ROLE;
DO $$
DECLARE
  v_lease uuid := gen_random_uuid();
  v_answer jsonb;
BEGIN
  PERFORM pg_temp.wp_assert(public.record_petrock_imei_submission(current_setting('test.fail')::uuid,
    'order-fail', 'new', clock_timestamp()), 'the placed order was not recorded');
  -- Saving the failure before the refund is owed is refused (no store-credit
  -- refund is attempted for money store credit never took).
  PERFORM pg_temp.wp_assert(pg_temp.refused(pg_catalog.format('SELECT pg_temp.finalize(%L, %L)',
      current_setting('test.fail'), 'refunded_error'), 'petrock_imei_wallet_refund_not_owed'),
    'a failure was saved before its PiggyVest refund was owed');
  PERFORM pg_temp.wp_assert(pg_temp.status(current_setting('test.fail')) = 'pending_provider', 'the refused failure changed the lookup');
  -- A poller holds the lease: only it may open the refund.
  UPDATE public.imei_lookups SET reconcile_lease_token = v_lease,
    reconcile_lease_until = clock_timestamp() + interval '1 minute'
   WHERE id = current_setting('test.fail')::uuid;
  PERFORM pg_temp.wp_assert((pg_temp.fail(current_setting('test.fail'), gen_random_uuid()) ->> 'status') = 'conflict',
    'another lease opened the refund');
  PERFORM pg_temp.wp_assert((pg_temp.fail(current_setting('test.fail'), NULL) ->> 'status') = 'conflict',
    'no lease opened the refund while a poller holds it');
  -- REGRESSION (CodeRabbit major): a token whose lease was cleared compares
  -- NULL and must be refused by both the refund and the finalize.
  UPDATE public.imei_lookups SET reconcile_lease_token = NULL, reconcile_lease_until = NULL
   WHERE id = current_setting('test.fail')::uuid;
  PERFORM pg_temp.wp_assert((pg_temp.fail(current_setting('test.fail'), v_lease) ->> 'status') = 'conflict',
    'a token whose lease was cleared opened the refund');
  PERFORM pg_temp.wp_assert(NOT pg_temp.finalize(current_setting('test.fail'), 'completed', v_lease),
    'a token whose lease was cleared finalized the lookup');
  UPDATE public.imei_lookups SET reconcile_lease_token = v_lease,
    reconcile_lease_until = clock_timestamp() + interval '1 minute'
   WHERE id = current_setting('test.fail')::uuid;
  PERFORM pg_temp.wp_assert(pg_temp.wp_refunds(current_setting('test.fail_op')) = 0, 'a refused caller opened a refund');
  v_answer := pg_temp.fail(current_setting('test.fail'), v_lease);
  PERFORM pg_temp.wp_assert(v_answer ->> 'status' = 'refund_owed'
    AND v_answer ->> 'operationId' = current_setting('test.fail_op'), 'the lease holder could not open the refund: ' || v_answer::text);
  PERFORM pg_temp.wp_assert((pg_temp.fail(current_setting('test.fail'), v_lease) ->> 'status') = 'duplicate',
    'a second refund was opened');
  PERFORM pg_temp.wp_assert(pg_temp.wp_refunds(current_setting('test.fail_op')) = 1, 'not exactly one refund is owed');
  -- A completion after the refund is owed is refused.
  PERFORM pg_temp.wp_assert(pg_temp.refused(pg_catalog.format('SELECT pg_temp.finalize(%L, %L, %L::uuid)',
      current_setting('test.fail'), 'completed', v_lease), 'petrock_imei_wallet_payment_not_delivering'),
    'a check whose refund is owed was delivered');
  PERFORM pg_temp.wp_assert(pg_temp.finalize(current_setting('test.fail'), 'refunded_error', v_lease),
    'the failure was not saved once the refund was owed');
  PERFORM pg_temp.wp_assert(pg_temp.status(current_setting('test.fail')) = 'refunded_error', 'the lookup is not refunded');
  PERFORM pg_temp.wp_assert(pg_temp.store_credit_rows(current_setting('test.fail')) = 0, 'store credit was refunded');
  PERFORM pg_temp.wp_assert(NOT pg_temp.in_flight(current_setting('test.fail_op')), 'a refunded check is in flight');
END $$;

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
      v_lookup::uuid, 'petrock', 'ref-' || v_lookup, repeat('f', 64), 'ciphertext', 0.5, clock_timestamp());
  END LOOP;
  PERFORM pg_temp.wp_assert((SELECT available_balance FROM public.customer_wallets
    WHERE customer_id = 'f9a10000-0000-4000-8000-000000000003') = 4000, 'store credit was not debited');
  PERFORM pg_temp.wp_assert(public.record_petrock_imei_submission(current_setting('test.sc_fail')::uuid,
    'order-sc', 'new', clock_timestamp()), 'the store-credit order was not recorded');
  PERFORM pg_temp.wp_assert(pg_temp.finalize(current_setting('test.sc_fail'), 'refunded_error'),
    'the store-credit failure was not saved');
  PERFORM pg_temp.wp_assert(pg_temp.status(current_setting('test.sc_fail')) = 'refunded_error', 'store-credit failure not refunded');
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
