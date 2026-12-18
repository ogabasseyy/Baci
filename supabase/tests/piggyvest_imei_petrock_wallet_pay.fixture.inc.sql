-- Shared setup for the Petrock wallet-pay suites
-- (piggyvest_imei_petrock_wallet_pay.sql and
-- piggyvest_imei_petrock_wallet_pay_refunds.sql; migrations
-- 20261129180000..20261129180200). Included with \ir, never run on its own:
-- the wallet pay fixture it includes opens the transaction the including
-- suite rolls back.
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
    'p_provider_attempt_started_at', clock_timestamp()::text, 'p_device_category', 'smartphone',
    'p_claim_token', current_setting('test.claim_' || replace(p_lookup, '-', '_'), true));
$$;
GRANT EXECUTE ON FUNCTION pg_temp.begin_args(text, text) TO PUBLIC;
-- A wallet payment of the lookup's price (500 NGN), confirmed and claimed.
-- The claim token is kept for begin_args (the delivery that holds it).
CREATE FUNCTION pg_temp.delivering(p_lookup text, p_txn text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_op text := pg_temp.wp_dispatched(p_lookup, 50000);
BEGIN
  PERFORM pg_temp.wp_settle(pg_temp.wp_pay_proof(v_op, p_txn, 50000));
  PERFORM pg_temp.wp_claim(v_op);
  PERFORM set_config('test.claim_' || replace(p_lookup, '-', '_'),
    (SELECT fulfilment_claim_token::text FROM piggyvest_primary.wallet_payments WHERE id = v_op::uuid), true);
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
