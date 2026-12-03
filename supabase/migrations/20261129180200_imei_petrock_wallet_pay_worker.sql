-- Petrock IMEI checks paid from the PiggyVest main wallet, part 3 of 3
-- (after 20261129180100_imei_petrock_wallet_pay_access): the worker functions.
--   * fail_petrock_imei_wallet_payment: when Petrock answers a definite
--     failure, the poller holding the lookup's lease opens the PiggyVest
--     refund (exactly once), then finalizes.
--   * imei_wallet_payment_petrock_in_flight: the wallet pay drain never
--     refunds a payment whose Petrock order may still deliver.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Worker: open the PiggyVest refund of a wallet-paid Petrock check that
-- Petrock answered with a definite failure. Only the poller holding the
-- lookup's reconcile lease (or, with no lease, a lookup no poller holds, as
-- finalize itself checks) may, and only while the order is in flight and the
-- payment's delivery is claimed. Exactly once: a refund already owed or sent
-- answers 'duplicate'. Lookup row first, then the payment (finalize's order).
CREATE FUNCTION piggyvest_primary.fail_petrock_imei_wallet_payment(
  integration_id uuid, environment text, lookup_id uuid, lease_token uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lookup public.imei_lookups%ROWTYPE;
  v_payment piggyvest_primary.wallet_payments%ROWTYPE;
BEGIN
  PERFORM piggyvest_primary.assert_wallet_pay_worker(
    fail_petrock_imei_wallet_payment.integration_id, fail_petrock_imei_wallet_payment.environment);
  SELECT lookup.* INTO v_lookup FROM public.imei_lookups AS lookup
   WHERE lookup.id = fail_petrock_imei_wallet_payment.lookup_id AND lookup.provider = 'petrock'
     FOR SHARE;
  IF NOT FOUND THEN RETURN pg_catalog.jsonb_build_object('status', 'not_found'); END IF;
  SELECT payment.* INTO v_payment
    FROM piggyvest_primary.wallet_payments AS payment
    JOIN piggyvest_primary.onboarding_intents AS intent ON intent.id = payment.intent_id
   WHERE payment.integration_id = fail_petrock_imei_wallet_payment.integration_id
     AND payment.purpose = 'imei_check'
     AND payment.purchase_ref = v_lookup.id::text
     AND payment.state = 'confirmed'
     AND intent.customer_id = v_lookup.customer_id
     AND intent.merchant_id = v_lookup.merchant_id
     AND v_lookup.amount_ngn * 100 = trunc(v_lookup.amount_ngn * 100)
     AND payment.amount_kobo = (v_lookup.amount_ngn * 100)::bigint
   ORDER BY COALESCE(payment.reserved_at, payment.issued_at) DESC,
            payment.issued_at DESC, payment.id DESC
   LIMIT 1
   FOR UPDATE OF payment;
  IF NOT FOUND THEN RETURN pg_catalog.jsonb_build_object('status', 'none'); END IF;
  IF v_payment.fulfilment IN ('refund_owed', 'refunded') THEN
    RETURN pg_catalog.jsonb_build_object('status', 'duplicate', 'operationId', v_payment.id);
  END IF;
  IF v_payment.fulfilment <> 'claimed'
    OR v_lookup.status NOT IN ('provider_submitting', 'pending_provider', 'submission_unknown')
    -- IS NOT TRUE: a lease that was cleared (NULL) never authorizes a token.
    OR (
      (fail_petrock_imei_wallet_payment.lease_token IS NULL
        AND (v_lookup.reconcile_lease_token IS NULL
          OR v_lookup.reconcile_lease_until < pg_catalog.now()))
      OR (fail_petrock_imei_wallet_payment.lease_token IS NOT NULL
        AND v_lookup.reconcile_lease_token = fail_petrock_imei_wallet_payment.lease_token
        AND v_lookup.reconcile_lease_until >= pg_catalog.now())) IS NOT TRUE THEN
    RETURN pg_catalog.jsonb_build_object('status', 'conflict');
  END IF;
  UPDATE piggyvest_primary.wallet_payments
     SET fulfilment = 'refund_owed', fulfilment_finished_at = pg_catalog.clock_timestamp()
   WHERE id = v_payment.id
   RETURNING * INTO v_payment;
  PERFORM piggyvest_primary.open_wallet_payment_refund(v_payment);
  RETURN pg_catalog.jsonb_build_object('status', 'refund_owed', 'operationId', v_payment.id);
END;
$$;
REVOKE ALL ON FUNCTION piggyvest_primary.fail_petrock_imei_wallet_payment(uuid, text, uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role, piggyvest_primary_evidence;
GRANT EXECUTE ON FUNCTION piggyvest_primary.fail_petrock_imei_wallet_payment(uuid, text, uuid, uuid)
  TO piggyvest_primary_authorizer;

-- Worker: whether a claimed payment's Petrock order is still in flight
-- (its lookup of the same customer, store and price is submitting, placed or
-- unknown). The wallet pay drain leaves such a payment claimed instead of
-- refunding it: Petrock may still deliver, and its poller decides.
CREATE FUNCTION piggyvest_primary.imei_wallet_payment_petrock_in_flight(
  integration_id uuid, environment text, operation_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM piggyvest_primary.assert_wallet_pay_worker(
    imei_wallet_payment_petrock_in_flight.integration_id, imei_wallet_payment_petrock_in_flight.environment);
  RETURN EXISTS (
    SELECT 1
      FROM piggyvest_primary.wallet_payments AS payment
      JOIN piggyvest_primary.onboarding_intents AS intent ON intent.id = payment.intent_id
      JOIN public.imei_lookups AS lookup ON lookup.id = piggyvest_primary.imei_lookup_uuid(payment.purchase_ref)
     WHERE payment.id = imei_wallet_payment_petrock_in_flight.operation_id
       AND payment.integration_id = imei_wallet_payment_petrock_in_flight.integration_id
       AND payment.purpose = 'imei_check'
       AND payment.state = 'confirmed'
       AND payment.fulfilment = 'claimed'
       AND lookup.provider = 'petrock'
       AND lookup.status IN ('provider_submitting', 'pending_provider', 'submission_unknown')
       AND lookup.customer_id = intent.customer_id
       AND lookup.merchant_id = intent.merchant_id
       AND lookup.amount_ngn * 100 = trunc(lookup.amount_ngn * 100)
       AND payment.amount_kobo = (lookup.amount_ngn * 100)::bigint);
END;
$$;
REVOKE ALL ON FUNCTION piggyvest_primary.imei_wallet_payment_petrock_in_flight(uuid, text, uuid)
  FROM PUBLIC, anon, authenticated, service_role, piggyvest_primary_evidence;
GRANT EXECUTE ON FUNCTION piggyvest_primary.imei_wallet_payment_petrock_in_flight(uuid, text, uuid)
  TO piggyvest_primary_authorizer;

COMMIT;
