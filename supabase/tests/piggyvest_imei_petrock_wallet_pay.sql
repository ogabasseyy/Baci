-- REGRESSION TEST (behaviour): Petrock (asynchronous) IMEI checks paid from
-- the PiggyVest wallet (migrations 20261129180000_imei_petrock_piggyvest_wallet_pay,
-- 20261129180100_imei_petrock_wallet_pay_access and
-- 20261129180200_imei_petrock_wallet_pay_worker), part 1: the provider is
-- recorded; the order is recorded with no store-credit debit only while the
-- payment's delivery is claimed; the result is saved only while it is claimed;
-- a failure only once its PiggyVest refund is owed (exactly once, by the
-- poller holding the lookup's lease). Part 2 is
-- piggyvest_imei_petrock_wallet_pay_refunds.sql. Signed calls, like the other
-- imei_lookup_access suites. Registered in replay-registry folder
-- 20261129180000_imei_petrock_piggyvest_wallet_pay.
\set ON_ERROR_STOP on
\ir piggyvest_imei_petrock_wallet_pay.fixture.inc.sql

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
  -- REGRESSION (CodeRabbit major): a caller without the current delivery
  -- claim (a stale request after the drain reclaimed it) places no order.
  IF NOT pg_temp.refused(pg_catalog.format('SELECT pg_temp.imei_call(%L, %L::jsonb)',
      'begin_piggyvest_petrock_imei_submission', v_args || jsonb_build_object('p_claim_token', gen_random_uuid())),
    'imei_access_petrock_wallet_pay_claim_lost') THEN
    RAISE EXCEPTION 'a Petrock order was recorded by a caller that lost the claim';
  END IF;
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
  -- REGRESSION (CodeRabbit major): the saved failure carries the refund
  -- marker even though the save sent a body without it (a retried save).
  PERFORM pg_temp.wp_assert((SELECT cached_response ->> 'refund' FROM public.imei_lookups
    WHERE id = current_setting('test.fail')::uuid) = 'piggyvest_wallet', 'the wallet refund marker was not saved');
  PERFORM pg_temp.wp_assert(pg_temp.store_credit_rows(current_setting('test.fail')) = 0, 'store credit was refunded');
  PERFORM pg_temp.wp_assert(NOT pg_temp.in_flight(current_setting('test.fail_op')), 'a refunded check is in flight');
END $$;

ROLLBACK;
