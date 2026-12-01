-- Petrock (asynchronous) IMEI checks paid from the PiggyVest main wallet, on
-- top of 20261112190000_imei_piggyvest_wallet_pay (Sickw only until now).
-- Part 1 of 3 (then 20261129180100_imei_petrock_wallet_pay_access and
-- 20261129180200_imei_petrock_wallet_pay_worker).
--
-- The customer's money is taken by the wallet pay ledger BEFORE the order is
-- placed (confirmed payment, delivery claimed), never by store credit. So:
--   * A store-credit IMEI debit is refused once the lookup has a PiggyVest
--     payment that moved money (no double charge).
--   * finalize_petrock_imei_lookup, for a lookup with no store-credit debit
--     but a PiggyVest payment: saves a result only while that payment's
--     delivery is claimed, and a failure only once its refund is owed. The
--     store-credit branch is unchanged. It also refuses a lease token whose
--     lease was cleared (the old NOT (...) check let a NULL comparison through).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Store-credit debit refused for a lookup paid from the PiggyVest wallet.
CREATE FUNCTION piggyvest_primary.refuse_store_credit_debit_of_wallet_paid_imei_check()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Any payment of this lookup that reserved, sent or took money (issued and
  -- released attempts never did).
  IF EXISTS (SELECT 1 FROM piggyvest_primary.wallet_payments AS payment
              WHERE payment.purpose = 'imei_check'
                AND payment.purchase_ref = NEW.source_id::text
                AND payment.state NOT IN ('issued', 'released')) THEN
    RAISE EXCEPTION 'imei_lookup_paid_from_piggyvest_wallet' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION piggyvest_primary.refuse_store_credit_debit_of_wallet_paid_imei_check()
  FROM PUBLIC, anon, authenticated, service_role, piggyvest_primary_authorizer, piggyvest_primary_evidence;
CREATE TRIGGER customer_wallet_transactions_refuse_wallet_paid_imei_debit
  BEFORE INSERT ON public.customer_wallet_transactions
  FOR EACH ROW
  WHEN (NEW.source_type = 'imei_wallet_payment' AND NEW.type = 'redemption')
  EXECUTE FUNCTION piggyvest_primary.refuse_store_credit_debit_of_wallet_paid_imei_check();

-- Petrock finalize, PiggyVest-aware (redefined from 20260710210200).
CREATE OR REPLACE FUNCTION public.finalize_petrock_imei_lookup(
  p_lookup_id uuid,
  p_terminal_status text,
  p_cached_response jsonb,
  p_cached_status integer,
  p_provider_status text,
  p_response_hash text DEFAULT NULL::text,
  p_lease_token uuid DEFAULT NULL::uuid
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_current_status text;
  v_customer_id uuid;
  v_merchant_id uuid;
  v_amount numeric;
  v_reconcile_lease_token uuid;
  v_reconcile_lease_until timestamp with time zone;
  v_store_credit boolean;
  v_wallet_state text;
BEGIN
  IF p_terminal_status <> ALL (
    ARRAY['completed'::text, 'refunded_error'::text, 'refunded_not_found'::text]
  ) THEN
    RAISE EXCEPTION 'petrock_imei_terminal_status_invalid'
      USING ERRCODE = '22023';
  END IF;

  SELECT
    l.status,
    l.customer_id,
    l.merchant_id,
    l.amount_ngn,
    l.reconcile_lease_token,
    l.reconcile_lease_until
  INTO
    v_current_status,
    v_customer_id,
    v_merchant_id,
    v_amount,
    v_reconcile_lease_token,
    v_reconcile_lease_until
  FROM public.imei_lookups l
  WHERE l.id = p_lookup_id AND l.provider = 'petrock'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;
  -- IS NOT TRUE (was NOT): a token whose lease was cleared compares NULL and
  -- must be refused, never treated as holding the lease.
  IF (
    (
      p_lease_token IS NULL
      AND (
        v_reconcile_lease_token IS NULL
        OR v_reconcile_lease_until < pg_catalog.now()
      )
    )
    OR (
      p_lease_token IS NOT NULL
      AND v_reconcile_lease_token = p_lease_token
      AND v_reconcile_lease_until >= pg_catalog.now()
    )
  ) IS NOT TRUE THEN
    RETURN false;
  END IF;
  IF v_current_status = ANY (
    ARRAY['completed'::text, 'refunded_error'::text, 'refunded_not_found'::text]
  ) THEN
    RETURN false;
  END IF;
  IF NOT (
    v_current_status = ANY (ARRAY['provider_submitting'::text, 'pending_provider'::text, 'submission_unknown'::text])
  ) THEN
    RAISE EXCEPTION 'petrock_imei_terminal_transition_invalid'
      USING ERRCODE = 'P0001';
  END IF;

  -- Paid by store credit: unchanged. Paid from the PiggyVest wallet (no
  -- store-credit debit): the result is saved only while the payment's
  -- delivery is claimed, and a failure only once its PiggyVest refund is
  -- owed (the wallet pay ledger sends it exactly once). Never a store-credit
  -- refund for money that was never taken from store credit.
  v_store_credit := EXISTS (
    SELECT 1 FROM public.customer_wallet_transactions AS t
     WHERE t.source_type = 'imei_wallet_payment' AND t.type = 'redemption'
       AND t.source_id = p_lookup_id
       AND t.customer_id = v_customer_id AND t.merchant_id = v_merchant_id);
  IF NOT v_store_credit THEN
    -- Lookup row first (above), then its payments: the order the IMEI cache
    -- guard uses, so saving a result and opening a refund of the same
    -- payment are serialised (trigger refuse_refund_of_delivered_imei_check).
    PERFORM 1 FROM piggyvest_primary.wallet_payments AS payment
      WHERE payment.purpose = 'imei_check'
        AND payment.purchase_ref = p_lookup_id::text
      FOR UPDATE;
    v_wallet_state := piggyvest_primary.imei_wallet_payment_state(
      p_lookup_id, v_customer_id, v_merchant_id, v_amount);
  END IF;
  IF v_wallet_state IS NOT NULL THEN
    IF p_terminal_status = 'completed'
      AND v_wallet_state IS DISTINCT FROM 'delivering' THEN
      RAISE EXCEPTION 'petrock_imei_wallet_payment_not_delivering'
        USING ERRCODE = '55000';
    END IF;
    IF p_terminal_status <> 'completed'
      AND v_wallet_state IS DISTINCT FROM 'refund_owed' THEN
      RAISE EXCEPTION 'petrock_imei_wallet_refund_not_owed'
        USING ERRCODE = '55000';
    END IF;
  ELSIF p_terminal_status <> 'completed' THEN
    PERFORM * FROM public.refund_imei_wallet_payment(
      v_customer_id,
      v_merchant_id,
      v_amount,
      p_lookup_id,
      'Petrock IMEI lookup failed - payment refunded to wallet'
    );
  END IF;

  -- A wallet-paid failure is saved with the PiggyVest refund marker the app
  -- reads to stop re-checking, whatever body a retried save sends.
  UPDATE public.imei_lookups
  SET
    cached_response = CASE
      WHEN v_wallet_state = 'refund_owed' AND pg_catalog.jsonb_typeof(p_cached_response) = 'object'
        THEN p_cached_response || pg_catalog.jsonb_build_object('refund', 'piggyvest_wallet')
      ELSE p_cached_response END,
    cached_status = p_cached_status,
    response_hash = p_response_hash,
    provider_status = p_provider_status,
    status = p_terminal_status,
    identifier_ciphertext = NULL,
    feedback_token_hash = NULL,
    next_poll_at = NULL,
    reconcile_lease_token = NULL,
    reconcile_lease_until = NULL
  WHERE id = p_lookup_id;

  RETURN true;
END;
$$;

COMMIT;
