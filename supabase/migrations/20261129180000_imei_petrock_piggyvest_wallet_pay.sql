-- Petrock (asynchronous) IMEI checks paid from the PiggyVest main wallet, on
-- top of 20261112190000_imei_piggyvest_wallet_pay (Sickw only until now).
-- finalize_petrock_imei_lookup also refuses a lease token whose lease was
-- cleared (the old NOT (...) check let a NULL comparison through).
--
-- The customer's money is taken by the wallet pay ledger BEFORE the order is
-- placed (confirmed payment, delivery claimed), never by store credit. So:
--   * imei_lookup_access gains 'begin_piggyvest_petrock_imei_submission': it
--     records the Petrock submission metadata (as the store-credit redeem does)
--     with NO debit, only while the lookup's payment is being delivered.
--     'cancel_unsubmitted_petrock_imei_lookup' cancels a wallet-paid lookup
--     only once its PiggyVest refund is owed, never with a store-credit refund.
--     'insert_pending' may record the provider a wallet-paid start priced, and
--     'read_status' / 'read_replay' return it, so delivery after the charge
--     runs that same provider. Everything else is unchanged from
--     20261112190000 (latest).
--   * finalize_petrock_imei_lookup, for a lookup with no store-credit debit
--     but a PiggyVest payment: saves a result only while that payment's
--     delivery is claimed, and a failure only once its refund is owed. The
--     store-credit branch is unchanged.
--   * fail_petrock_imei_wallet_payment (worker): when Petrock answers a
--     definite failure, the poller holding the lookup's lease opens the
--     PiggyVest refund (exactly once), then finalizes.
--   * imei_wallet_payment_petrock_in_flight (worker): the wallet pay drain
--     never refunds a payment whose Petrock order may still deliver.
--   * A store-credit IMEI debit is refused once the lookup has a PiggyVest
--     payment that moved money (no double charge).
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. Store-credit debit refused for a lookup paid from the PiggyVest wallet.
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

-- 2. Petrock finalize, PiggyVest-aware (redefined from 20260710210200).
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

  UPDATE public.imei_lookups
  SET
    cached_response = p_cached_response,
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

-- 3. IMEI access boundary (redefined from 20261112190000).
CREATE OR REPLACE FUNCTION public.imei_lookup_access(p_payload text, p_signature text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_variable
DECLARE
  proof jsonb := private.assert_imei_access(p_payload,p_signature);
  args jsonb := proof->'args'; operation text := proof->>'operation';
  customer_id uuid := (proof->>'customer')::uuid;
  merchant_id uuid := (proof->>'merchant')::uuid;
  lookup_id uuid; lookup_row public.imei_lookups%ROWTYPE;
  result jsonb; expected_amount numeric; patch jsonb; pv_state text;
BEGIN
  IF operation = 'read_snapshot' THEN
    SELECT jsonb_build_object('product_id',p.product_id,'price_usd',p.price_usd,
      'currency',p.currency,'order_field_name',p.order_field_name,'active',p.active,'synced_at',p.synced_at)
      INTO result FROM public.imei_provider_products p
      WHERE p.provider='petrock' AND p.product_id=args->>'product_id';
    RETURN result;
  END IF;
  IF operation IN ('read_replay','read_status') THEN
    SELECT jsonb_build_object('id',l.id,'customer_id',l.customer_id,'merchant_id',l.merchant_id,
      'tier',l.tier,'imei_hash',l.imei_hash,'device_category',l.device_category,'amount_ngn',l.amount_ngn,
      'status',l.status,'cached_response',l.cached_response,'cached_status',l.cached_status,
      'provider',l.provider)
      INTO result FROM public.imei_lookups l
      WHERE l.customer_id=customer_id AND l.merchant_id=merchant_id
        AND ((operation='read_replay' AND l.idempotency_key=(args->>'idempotency_key')::uuid)
          OR (operation='read_status' AND l.id=(args->>'lookup_id')::uuid));
    RETURN result;
  END IF;
  IF operation='insert_pending' THEN
    -- Pin approved fixed retail prices; provider prices cannot set money.
    expected_amount := CASE args->>'tier'
      WHEN 'esimCompatibility' THEN 400
      WHEN 'applePartNumber' THEN 700
      WHEN 'full' THEN 1000 WHEN 'activation' THEN 400 WHEN 'blacklist' THEN 700
      WHEN 'blacklistPro' THEN 1200 WHEN 'carrier' THEN 600 WHEN 'simLock' THEN 500
      WHEN 'icloud' THEN 300 WHEN 'icloudPro' THEN 2100 WHEN 'icloudCleanLost' THEN 300
      WHEN 'carrierFmi' THEN 800 WHEN 'basic' THEN 300 WHEN 'appleBasic' THEN 500
      WHEN 'serialInfo' THEN 200 WHEN 'macIcloud' THEN 1900 WHEN 'soldByCountry' THEN 5700
      WHEN 'gsxPremium' THEN 6300 WHEN 'gsxRepairs' THEN 3800 WHEN 'repairEligibility' THEN 1400
      WHEN 'replacementHistory' THEN 6700 WHEN 'demoUnit' THEN 1900 WHEN 'mdm' THEN 2900
      WHEN 'samsung' THEN 600 WHEN 'samsungPro' THEN 1000 WHEN 'knoxGuard' THEN 2900
      WHEN 'miLock' THEN 1000 WHEN 'miLostPro' THEN 4800 WHEN 'pixel' THEN 1200
      WHEN 'oppoRealme' THEN 1900 WHEN 'transsion' THEN 300 ELSE NULL END;
    IF expected_amount IS NULL OR (args->>'amount_ngn')::numeric IS DISTINCT FROM expected_amount
      OR args->>'customer_id' IS DISTINCT FROM customer_id::text
      OR args->>'merchant_id' IS DISTINCT FROM merchant_id::text
      OR args->>'status' IS DISTINCT FROM 'pending'
      OR coalesce(args->>'imei_hash','') !~ '^[a-f0-9]{64}$'
      -- A wallet-paid lookup records the provider its start priced (Sickw or
      -- Petrock), so delivery runs exactly that provider after the charge.
      OR (args ? 'provider' AND args->>'provider' IS NOT NULL
        AND args->>'provider' NOT IN ('sickw','petrock')) THEN
      RAISE EXCEPTION 'imei_access_insert_invalid' USING ERRCODE='22023';
    END IF;
    INSERT INTO public.imei_lookups(customer_id,merchant_id,tier,imei_hash,idempotency_key,amount_ngn,status,device_category,provider)
      VALUES(customer_id,merchant_id,args->>'tier',args->>'imei_hash',(args->>'idempotency_key')::uuid,
        expected_amount,'pending',args->>'device_category',args->>'provider') RETURNING id INTO lookup_id;
    RETURN jsonb_build_object('id',lookup_id);
  END IF;
  lookup_id := coalesce(args->>'p_lookup_id',args->>'lookup_id')::uuid;
  -- Consistent advisory lock order with payment functions, then the row lock.
  PERFORM pg_advisory_xact_lock(('x'||substr(md5(lookup_id::text),1,16))::bit(64)::bigint);
  SELECT l.* INTO lookup_row FROM public.imei_lookups l
    WHERE l.id=lookup_id AND l.customer_id=customer_id AND l.merchant_id=merchant_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'imei_access_lookup_denied' USING ERRCODE='42501'; END IF;
  IF args ? 'p_customer_id' AND args->>'p_customer_id' IS DISTINCT FROM customer_id::text
    OR args ? 'p_merchant_id' AND args->>'p_merchant_id' IS DISTINCT FROM merchant_id::text
    OR args ? 'p_amount' AND (args->>'p_amount')::numeric IS DISTINCT FROM lookup_row.amount_ngn THEN
    RAISE EXCEPTION 'imei_access_identity_or_amount_mismatch' USING ERRCODE='42501';
  END IF;
  CASE operation
    WHEN 'cancel_unsubmitted_petrock_imei_lookup' THEN
      -- Only the server-attested recovery path before provider.submit may use
      -- this operation. Pollers never submit, so cancellation can fence their
      -- lease without risking a supplier order; order-bearing rows are refused.
      IF lookup_row.provider IS DISTINCT FROM 'petrock' THEN
        RAISE EXCEPTION 'imei_access_cancellation_provider_invalid' USING ERRCODE='42501';
      END IF;
      -- Payments are locked after the lookup row (the cache guard's order).
      PERFORM 1 FROM piggyvest_primary.wallet_payments AS payment
        WHERE payment.purpose='imei_check' AND payment.purchase_ref=lookup_id::text FOR UPDATE;
      pv_state := piggyvest_primary.imei_wallet_payment_state(lookup_id,customer_id,merchant_id,lookup_row.amount_ngn);
      IF lookup_row.status='refunded_error' AND lookup_row.provider_status='submission_not_started'
        AND (EXISTS (SELECT 1 FROM public.customer_wallet_transactions t
          WHERE t.source_type='imei_wallet_refund' AND t.type='refund' AND t.source_id=lookup_id
            AND t.customer_id=customer_id AND t.merchant_id=merchant_id AND t.amount=lookup_row.amount_ngn)
          OR pv_state IS NOT DISTINCT FROM 'refund_owed') THEN
        RETURN 'true'::jsonb;
      END IF;
      IF lookup_row.provider_order_id IS NOT NULL
        OR lookup_row.status NOT IN ('provider_submitting','submission_unknown') THEN
        RETURN 'false'::jsonb;
      END IF;
      IF EXISTS (SELECT 1 FROM public.customer_wallet_transactions t
          WHERE t.source_type='imei_wallet_payment' AND t.type='redemption' AND t.source_id=lookup_id
            AND t.customer_id=customer_id AND t.merchant_id=merchant_id AND t.amount=lookup_row.amount_ngn) THEN
        PERFORM public.refund_imei_wallet_payment(p_customer_id=>customer_id,p_merchant_id=>merchant_id,
          p_amount=>lookup_row.amount_ngn,p_lookup_id=>lookup_id,
          p_description=>'Petrock IMEI submission did not start - payment refunded to wallet');
      ELSIF pv_state IS DISTINCT FROM 'refund_owed' THEN
        -- Paid from the PiggyVest wallet: cancelled only once its refund is
        -- owed (the wallet pay ledger sends it); never a store-credit refund.
        IF pv_state IS NOT NULL THEN
          RAISE EXCEPTION 'imei_access_cancellation_refund_not_owed' USING ERRCODE='42501';
        END IF;
        RAISE EXCEPTION 'imei_access_cancellation_without_debit' USING ERRCODE='42501';
      END IF;
      UPDATE public.imei_lookups SET status='refunded_error',provider_status='submission_not_started',
        cached_status=502,cached_response=jsonb_build_object('code','PETROCK_NOT_SUBMITTED',
          'error','Lookup could not start; your wallet was refunded.','success',false,'status','error','lookupId',lookup_id),
        identifier_ciphertext=NULL,feedback_token_hash=NULL,next_poll_at=NULL,
        reconcile_lease_token=NULL,reconcile_lease_until=NULL
        WHERE id=lookup_id;
      RETURN 'true'::jsonb;
    WHEN 'read_payment_state' THEN
      RETURN jsonb_build_object(
        'debited',EXISTS(SELECT 1 FROM public.customer_wallet_transactions t
          WHERE t.source_type='imei_wallet_payment' AND t.type='redemption' AND t.source_id=lookup_id
            AND t.customer_id=customer_id AND t.merchant_id=merchant_id AND t.amount=lookup_row.amount_ngn),
        'refunded',EXISTS(SELECT 1 FROM public.customer_wallet_transactions t
          WHERE t.source_type='imei_wallet_refund' AND t.type='refund' AND t.source_id=lookup_id
            AND t.customer_id=customer_id AND t.merchant_id=merchant_id AND t.amount=lookup_row.amount_ngn));
    WHEN 'delete_pending' THEN
      IF lookup_row.status <> 'pending' OR EXISTS (SELECT 1 FROM public.customer_wallet_transactions t
        WHERE t.source_type='imei_wallet_payment' AND t.source_id=lookup_id AND t.type='redemption')
        -- Any PiggyVest payment ever issued for it (issued or released too):
        -- an operation already handed out must keep its lookup.
        OR EXISTS (SELECT 1 FROM piggyvest_primary.wallet_payments AS payment
          WHERE payment.purpose='imei_check' AND payment.purchase_ref=lookup_id::text) THEN
        RAISE EXCEPTION 'imei_access_charged_lookup_delete_denied' USING ERRCODE='42501';
      END IF;
      DELETE FROM public.imei_lookups WHERE id=lookup_id;
      RETURN jsonb_build_object('id',lookup_id);
    WHEN 'cache' THEN
      patch := args->'patch';
      -- A transport failure can hide a committed debit. Never finalize that
      -- charged lookup as an uncharged failure; recovery reads durable state.
      IF patch->>'status' IN ('failed_error','wallet_rejected') AND (EXISTS
        (SELECT 1 FROM public.customer_wallet_transactions t
          WHERE t.source_type='imei_wallet_payment' AND t.type='redemption' AND t.source_id=lookup_id
            AND t.customer_id=customer_id AND t.merchant_id=merchant_id)
        OR piggyvest_primary.imei_wallet_payment_state(lookup_id,customer_id,merchant_id,lookup_row.amount_ngn)
          IN ('charged','delivering','refund_owed')) THEN
        RAISE EXCEPTION 'imei_access_charged_lookup_failure_denied' USING ERRCODE='42501';
      END IF;
      IF lookup_row.status IS NOT DISTINCT FROM patch->>'status'
        AND lookup_row.cached_response IS NOT DISTINCT FROM patch->'cached_response'
        AND lookup_row.cached_status IS NOT DISTINCT FROM (patch->>'cached_status')::integer THEN
        RETURN jsonb_build_object('id',lookup_id);
      END IF;
      IF lookup_row.status NOT IN ('pending','refund_pending')
        OR patch->>'status' IS NULL OR patch->>'cached_status' IS NULL
        OR patch->>'status' NOT IN ('completed','failed_error','wallet_rejected','refunded_error','refunded_not_found','refund_pending')
        OR (patch->>'cached_status')::integer NOT BETWEEN 200 AND 599
        OR jsonb_typeof(patch->'cached_response') IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'imei_access_cache_state_invalid' USING ERRCODE='42501';
      END IF;
      -- Serialised with a refund of the same payment (see the trigger above).
      IF patch->>'status'='completed' THEN
        PERFORM 1 FROM piggyvest_primary.wallet_payments AS payment
          WHERE payment.purpose='imei_check' AND payment.purchase_ref=lookup_id::text
          FOR UPDATE;
      END IF;
      IF patch->>'status'='completed' AND NOT EXISTS (SELECT 1 FROM public.customer_wallet_transactions t
          WHERE t.source_type='imei_wallet_payment' AND t.source_id=lookup_id AND t.type='redemption'
            AND t.customer_id=customer_id AND t.merchant_id=merchant_id AND t.amount=lookup_row.amount_ngn)
        AND piggyvest_primary.imei_wallet_payment_state(lookup_id,customer_id,merchant_id,lookup_row.amount_ngn)
          IS DISTINCT FROM 'delivering' THEN
        RAISE EXCEPTION 'imei_access_completion_without_debit' USING ERRCODE='42501';
      END IF;
      IF patch->>'status' IN ('refunded_error','refunded_not_found') AND NOT EXISTS
        (SELECT 1 FROM public.customer_wallet_transactions t WHERE t.source_type='imei_wallet_refund'
          AND t.source_id=lookup_id AND t.customer_id=customer_id AND t.merchant_id=merchant_id
          AND t.amount=lookup_row.amount_ngn)
        AND piggyvest_primary.imei_wallet_payment_state(lookup_id,customer_id,merchant_id,lookup_row.amount_ngn)
          IS DISTINCT FROM 'refund_owed' THEN
        RAISE EXCEPTION 'imei_access_refund_without_credit' USING ERRCODE='42501';
      END IF;
      UPDATE public.imei_lookups SET status=patch->>'status',cached_response=patch->'cached_response',
        cached_status=(patch->>'cached_status')::integer,response_hash=patch->>'response_hash',sickw_status=patch->>'sickw_status'
        WHERE id=lookup_id;
      RETURN jsonb_build_object('id',lookup_id);
    WHEN 'redeem_imei_wallet_payment' THEN
      IF lookup_row.status <> 'pending' THEN
        RAISE EXCEPTION 'imei_access_lookup_not_pending' USING ERRCODE='42501';
      END IF;
      SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) INTO result
        FROM public.redeem_imei_wallet_payment(p_customer_id=>customer_id,p_merchant_id=>merchant_id,
          p_amount=>lookup_row.amount_ngn,p_lookup_id=>lookup_id,p_description=>args->>'p_description') r;
    WHEN 'refund_imei_wallet_payment' THEN
      SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) INTO result
        FROM public.refund_imei_wallet_payment(p_customer_id=>customer_id,p_merchant_id=>merchant_id,
          p_amount=>lookup_row.amount_ngn,p_lookup_id=>lookup_id,p_description=>args->>'p_description') r;
    WHEN 'redeem_imei_wallet_and_begin_provider_submission' THEN
      SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) INTO result
        FROM public.redeem_imei_wallet_and_begin_provider_submission(p_customer_id=>customer_id,p_merchant_id=>merchant_id,
          p_amount=>lookup_row.amount_ngn,p_lookup_id=>lookup_id,p_provider=>args->>'p_provider',
          p_reference_id=>args->>'p_reference_id',p_feedback_token_hash=>args->>'p_feedback_token_hash',
          p_identifier_ciphertext=>args->>'p_identifier_ciphertext',p_cost_usd=>(args->>'p_cost_usd')::numeric,
          p_provider_attempt_started_at=>(args->>'p_provider_attempt_started_at')::timestamptz,
          p_device_category=>args->>'p_device_category',p_description=>args->>'p_description') r;
    WHEN 'begin_piggyvest_petrock_imei_submission' THEN
      -- A Petrock check paid from the PiggyVest wallet: the payment is
      -- confirmed and its delivery claimed ('delivering') by the caller, so
      -- this only records the submission metadata (as the store-credit
      -- redeem does), with no debit. Replays of the same submission answer
      -- true; anything else is refused.
      IF args->>'p_provider' IS DISTINCT FROM 'petrock' THEN
        RAISE EXCEPTION 'petrock_imei_provider_invalid' USING ERRCODE='22023';
      END IF;
      IF NULLIF(args->>'p_reference_id','') IS NULL OR NULLIF(args->>'p_feedback_token_hash','') IS NULL
        OR NULLIF(args->>'p_identifier_ciphertext','') IS NULL
        OR (args->>'p_provider_attempt_started_at') IS NULL
        OR coalesce((args->>'p_cost_usd')::numeric,0) <= 0 THEN
        RAISE EXCEPTION 'petrock_imei_submission_metadata_missing' USING ERRCODE='22023';
      END IF;
      IF lookup_row.provider='petrock' AND lookup_row.reference_id IS NOT DISTINCT FROM args->>'p_reference_id'
        AND lookup_row.status IN ('provider_submitting','pending_provider','submission_unknown',
          'completed','refunded_error','refunded_not_found') THEN
        RETURN 'true'::jsonb;
      END IF;
      IF lookup_row.status <> 'pending' THEN
        RAISE EXCEPTION 'imei_access_lookup_not_pending' USING ERRCODE='42501';
      END IF;
      IF EXISTS (SELECT 1 FROM public.customer_wallet_transactions t
          WHERE t.source_type='imei_wallet_payment' AND t.type='redemption' AND t.source_id=lookup_id) THEN
        RAISE EXCEPTION 'imei_access_petrock_wallet_pay_store_credit_debited' USING ERRCODE='42501';
      END IF;
      PERFORM 1 FROM piggyvest_primary.wallet_payments AS payment
        WHERE payment.purpose='imei_check' AND payment.purchase_ref=lookup_id::text FOR UPDATE;
      IF piggyvest_primary.imei_wallet_payment_state(lookup_id,customer_id,merchant_id,lookup_row.amount_ngn)
        IS DISTINCT FROM 'delivering' THEN
        RAISE EXCEPTION 'imei_access_petrock_wallet_pay_not_delivering' USING ERRCODE='42501';
      END IF;
      UPDATE public.imei_lookups SET provider='petrock',reference_id=args->>'p_reference_id',
        feedback_token_hash=args->>'p_feedback_token_hash',identifier_ciphertext=args->>'p_identifier_ciphertext',
        cost_usd=(args->>'p_cost_usd')::numeric,
        provider_attempt_started_at=(args->>'p_provider_attempt_started_at')::timestamptz,
        device_category=coalesce(args->>'p_device_category',lookup_row.device_category),
        provider_status='submitting',status='provider_submitting',
        next_poll_at=(args->>'p_provider_attempt_started_at')::timestamptz
        WHERE id=lookup_id;
      RETURN 'true'::jsonb;
    WHEN 'record_petrock_imei_submission' THEN
      result := to_jsonb(public.record_petrock_imei_submission(p_lookup_id=>lookup_id,p_order_id=>args->>'p_order_id',
        p_provider_status=>args->>'p_provider_status',p_next_poll_at=>(args->>'p_next_poll_at')::timestamptz,
        p_lease_token=>(args->>'p_lease_token')::uuid));
    WHEN 'mark_petrock_imei_submission_unknown' THEN
      result := to_jsonb(public.mark_petrock_imei_submission_unknown(p_lookup_id=>lookup_id,p_provider_status=>args->>'p_provider_status',
        p_lease_token=>(args->>'p_lease_token')::uuid,p_order_id=>args->>'p_order_id'));
    WHEN 'finalize_petrock_imei_lookup' THEN
      result := to_jsonb(public.finalize_petrock_imei_lookup(p_lookup_id=>lookup_id,p_terminal_status=>args->>'p_terminal_status',
        p_cached_response=>args->'p_cached_response',p_cached_status=>(args->>'p_cached_status')::integer,
        p_provider_status=>args->>'p_provider_status',p_response_hash=>args->>'p_response_hash',
        p_lease_token=>(args->>'p_lease_token')::uuid));
    WHEN 'claim_petrock_imei_lookup_poll' THEN
      SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) INTO result
        FROM public.claim_petrock_imei_lookup_poll(p_lookup_id=>lookup_id,p_customer_id=>customer_id,
          p_merchant_id=>merchant_id,p_lease_token=>(args->>'p_lease_token')::uuid,p_lease_seconds=>30) r;
    WHEN 'reschedule_petrock_imei_lookup_poll' THEN
      result := to_jsonb(public.reschedule_petrock_imei_lookup_poll(p_lookup_id=>lookup_id,p_lease_token=>(args->>'p_lease_token')::uuid,
        p_provider_status=>args->>'p_provider_status',p_next_poll_at=>(args->>'p_next_poll_at')::timestamptz));
    ELSE RAISE EXCEPTION 'imei_access_operation_denied' USING ERRCODE='42501';
  END CASE;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.imei_lookup_access(text,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.imei_lookup_access(text,text) TO authenticated;

-- 4. Worker: open the PiggyVest refund of a wallet-paid Petrock check that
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

-- 5. Worker: whether a claimed payment's Petrock order is still in flight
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
