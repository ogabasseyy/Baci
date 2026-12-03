-- Allow regular IMEI checks (Sickw sync + Petrock async) to be paid and
-- refunded via the customer's USDT wallet account (`customer_wallet_accounts`)
-- alongside the existing NGN store-credit wallet (`customer_wallets`).
--
-- Fixed retail USDT prices are pinned deterministically from the approved NGN
-- tier price table at 1,350 NGN/USDT rounded up to $0.05 increments:
--   round(ceil((expected_amount * 2.0) / 135.0) * 0.05, 2)
-- External or provider prices cannot set money.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.imei_lookups
  ADD COLUMN IF NOT EXISTS payment_currency text NOT NULL DEFAULT 'NGN'
    CHECK (payment_currency IN ('NGN', 'USDT')),
  ADD COLUMN IF NOT EXISTS amount_usdt numeric(12, 2)
    CHECK (amount_usdt IS NULL OR amount_usdt > 0);

CREATE OR REPLACE FUNCTION public.redeem_imei_wallet_payment(
  p_customer_id uuid,
  p_merchant_id uuid,
  p_amount numeric,
  p_lookup_id uuid,
  p_description text DEFAULT NULL::text
) RETURNS TABLE(
  success boolean,
  new_balance numeric,
  transaction_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_payment_currency text;
  v_amount_ngn numeric;
  v_amount_usdt numeric;
  v_wallet_id uuid;
  v_current_balance numeric;
  v_new_balance numeric;
  v_transaction_id uuid;
  v_existing_tx uuid;
  v_existing_balance_after numeric;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'redeem_imei_wallet_payment p_amount must be greater than zero'
      USING ERRCODE = '22023';
  END IF;

  IF p_lookup_id IS NULL THEN
    RAISE EXCEPTION 'redeem_imei_wallet_payment p_lookup_id is required'
      USING ERRCODE = '22023';
  END IF;

  IF p_customer_id IS NULL THEN
    RAISE EXCEPTION 'redeem_imei_wallet_payment p_customer_id is required'
      USING ERRCODE = '22023';
  END IF;

  IF p_merchant_id IS NULL THEN
    RAISE EXCEPTION 'redeem_imei_wallet_payment p_merchant_id is required'
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(
    ('x' || substr(md5(p_lookup_id::text), 1, 16))::bit(64)::bigint
  );

  SELECT l.payment_currency, l.amount_ngn, l.amount_usdt
  INTO v_payment_currency, v_amount_ngn, v_amount_usdt
  FROM public.imei_lookups l
  WHERE l.id = p_lookup_id
    AND l.customer_id = p_customer_id
    AND l.merchant_id = p_merchant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'imei_lookup_not_found_for_customer'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_payment_currency = 'USDT' THEN
    IF v_amount_usdt IS NULL OR v_amount_usdt IS DISTINCT FROM p_amount THEN
      RAISE EXCEPTION 'imei_usdt_redemption_amount_mismatch'
        USING ERRCODE = 'P0001';
    END IF;

    SELECT id, balance_after INTO v_existing_tx, v_existing_balance_after
    FROM public.customer_wallet_account_transactions
    WHERE source_type = 'imei_wallet_payment'
      AND source_id = p_lookup_id
      AND customer_id = p_customer_id
      AND merchant_id = p_merchant_id
      AND currency = 'USDT'
      AND type = 'debit'
    ORDER BY created_at DESC
    LIMIT 1;

    IF v_existing_tx IS NOT NULL THEN
      RETURN QUERY SELECT true, v_existing_balance_after, v_existing_tx;
      RETURN;
    END IF;

    SELECT id, available_balance INTO v_wallet_id, v_current_balance
    FROM public.customer_wallet_accounts
    WHERE customer_id = p_customer_id
      AND merchant_id = p_merchant_id
      AND currency = 'USDT'
    FOR UPDATE;

    IF v_wallet_id IS NULL OR v_current_balance < p_amount THEN
      RAISE EXCEPTION 'insufficient_wallet_balance'
        USING ERRCODE = 'P0001';
    END IF;

    v_new_balance := v_current_balance - p_amount;

    UPDATE public.customer_wallet_accounts
    SET
      available_balance = v_new_balance,
      total_debited = total_debited + p_amount,
      updated_at = now()
    WHERE id = v_wallet_id;

    INSERT INTO public.customer_wallet_account_transactions (
      account_id,
      customer_id,
      merchant_id,
      currency,
      type,
      amount,
      balance_after,
      source_type,
      source_id,
      description
    )
    VALUES (
      v_wallet_id,
      p_customer_id,
      p_merchant_id,
      'USDT',
      'debit',
      p_amount,
      v_new_balance,
      'imei_wallet_payment',
      p_lookup_id,
      COALESCE(p_description, 'IMEI USDT wallet payment: ' || p_lookup_id::text)
    )
    RETURNING id INTO v_transaction_id;

    RETURN QUERY SELECT true, v_new_balance, v_transaction_id;
    RETURN;
  END IF;

  SELECT id, balance_after INTO v_existing_tx, v_existing_balance_after
  FROM public.customer_wallet_transactions
  WHERE
    source_type = 'imei_wallet_payment'
    AND source_id = p_lookup_id
    AND customer_id = p_customer_id
    AND merchant_id = p_merchant_id
    AND type = 'redemption'
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_existing_tx IS NOT NULL THEN
    RETURN QUERY SELECT true, v_existing_balance_after, v_existing_tx;
    RETURN;
  END IF;

  SELECT id, available_balance INTO v_wallet_id, v_current_balance
  FROM public.customer_wallets
  WHERE customer_id = p_customer_id AND merchant_id = p_merchant_id
  FOR UPDATE;

  IF v_wallet_id IS NULL OR v_current_balance < p_amount THEN
    RAISE EXCEPTION 'insufficient_wallet_balance'
      USING ERRCODE = 'P0001';
  END IF;

  v_new_balance := v_current_balance - p_amount;

  UPDATE public.customer_wallets
  SET
    available_balance = v_new_balance,
    total_redeemed = total_redeemed + p_amount,
    updated_at = now()
  WHERE id = v_wallet_id;

  INSERT INTO public.customer_wallet_transactions (
    wallet_id,
    customer_id,
    merchant_id,
    type,
    amount,
    balance_after,
    source_type,
    source_id,
    description
  )
  VALUES (
    v_wallet_id,
    p_customer_id,
    p_merchant_id,
    'redemption',
    p_amount,
    v_new_balance,
    'imei_wallet_payment',
    p_lookup_id,
    COALESCE(p_description, 'IMEI wallet payment: ' || p_lookup_id::text)
  )
  RETURNING id INTO v_transaction_id;

  RETURN QUERY SELECT true, v_new_balance, v_transaction_id;
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_imei_wallet_payment(uuid, uuid, numeric, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_imei_wallet_payment(uuid, uuid, numeric, uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.redeem_imei_wallet_and_begin_provider_submission(
  p_customer_id uuid,
  p_merchant_id uuid,
  p_amount numeric,
  p_lookup_id uuid,
  p_provider text,
  p_reference_id text,
  p_feedback_token_hash text,
  p_identifier_ciphertext text,
  p_cost_usd numeric,
  p_provider_attempt_started_at timestamp with time zone,
  p_device_category text DEFAULT NULL::text,
  p_description text DEFAULT NULL::text
) RETURNS TABLE(
  success boolean,
  new_balance numeric,
  transaction_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_wallet_id uuid;
  v_current_balance numeric;
  v_new_balance numeric;
  v_transaction_id uuid;
  v_existing_tx uuid;
  v_existing_balance_after numeric;
  v_lookup_status text;
  v_lookup_amount numeric;
  v_lookup_payment_currency text;
  v_lookup_provider text;
  v_lookup_reference_id text;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'petrock_imei_redemption_amount_invalid'
      USING ERRCODE = '22023';
  END IF;
  IF p_cost_usd IS NULL OR p_cost_usd <= 0 THEN
    RAISE EXCEPTION 'petrock_imei_provider_cost_invalid'
      USING ERRCODE = '22023';
  END IF;
  IF p_lookup_id IS NULL OR p_customer_id IS NULL OR p_merchant_id IS NULL THEN
    RAISE EXCEPTION 'petrock_imei_redemption_identity_missing'
      USING ERRCODE = '22023';
  END IF;
  IF p_provider IS DISTINCT FROM 'petrock' THEN
    RAISE EXCEPTION 'petrock_imei_provider_invalid'
      USING ERRCODE = '22023';
  END IF;
  IF NULLIF(p_reference_id, '') IS NULL
    OR NULLIF(p_feedback_token_hash, '') IS NULL
    OR NULLIF(p_identifier_ciphertext, '') IS NULL
    OR p_provider_attempt_started_at IS NULL
  THEN
    RAISE EXCEPTION 'petrock_imei_submission_metadata_missing'
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(
    ('x' || substr(md5(p_lookup_id::text), 1, 16))::bit(64)::bigint
  );

  SELECT
    l.status,
    CASE WHEN l.payment_currency = 'USDT' THEN l.amount_usdt ELSE l.amount_ngn END,
    l.payment_currency,
    l.provider,
    l.reference_id
  INTO
    v_lookup_status,
    v_lookup_amount,
    v_lookup_payment_currency,
    v_lookup_provider,
    v_lookup_reference_id
  FROM public.imei_lookups l
  WHERE l.id = p_lookup_id
    AND l.customer_id = p_customer_id
    AND l.merchant_id = p_merchant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'imei_lookup_not_found_for_customer'
      USING ERRCODE = 'P0001';
  END IF;
  IF v_lookup_amount IS DISTINCT FROM p_amount THEN
    RAISE EXCEPTION 'petrock_imei_redemption_amount_mismatch'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_lookup_payment_currency = 'USDT' THEN
    SELECT id, balance_after INTO v_existing_tx, v_existing_balance_after
    FROM public.customer_wallet_account_transactions
    WHERE source_type = 'imei_wallet_payment'
      AND source_id = p_lookup_id
      AND customer_id = p_customer_id
      AND merchant_id = p_merchant_id
      AND currency = 'USDT'
      AND type = 'debit'
    ORDER BY created_at DESC
    LIMIT 1;
  ELSE
    SELECT id, balance_after INTO v_existing_tx, v_existing_balance_after
    FROM public.customer_wallet_transactions
    WHERE source_type = 'imei_wallet_payment'
      AND source_id = p_lookup_id
      AND customer_id = p_customer_id
      AND merchant_id = p_merchant_id
      AND type = 'redemption'
    ORDER BY created_at DESC
    LIMIT 1;
  END IF;

  IF v_existing_tx IS NOT NULL THEN
    IF v_lookup_status = ANY (
      ARRAY[
        'provider_submitting'::text,
        'pending_provider'::text,
        'submission_unknown'::text,
        'completed'::text,
        'refunded_error'::text,
        'refunded_not_found'::text,
        'refund_pending'::text
      ]
    ) AND v_lookup_provider = 'petrock'
      AND v_lookup_reference_id = p_reference_id
    THEN
      RETURN QUERY SELECT true, v_existing_balance_after, v_existing_tx;
      RETURN;
    END IF;
    RAISE EXCEPTION 'petrock_imei_redemption_state_inconsistent'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_lookup_status <> 'pending' THEN
    RAISE EXCEPTION 'petrock_imei_lookup_not_pending'
      USING ERRCODE = 'P0001';
  END IF;

  IF v_lookup_payment_currency = 'USDT' THEN
    SELECT id, available_balance INTO v_wallet_id, v_current_balance
    FROM public.customer_wallet_accounts
    WHERE customer_id = p_customer_id
      AND merchant_id = p_merchant_id
      AND currency = 'USDT'
    FOR UPDATE;

    IF v_wallet_id IS NULL OR v_current_balance < p_amount THEN
      RAISE EXCEPTION 'insufficient_wallet_balance'
        USING ERRCODE = 'P0001';
    END IF;

    v_new_balance := v_current_balance - p_amount;

    UPDATE public.customer_wallet_accounts
    SET
      available_balance = v_new_balance,
      total_debited = total_debited + p_amount,
      updated_at = now()
    WHERE id = v_wallet_id;

    INSERT INTO public.customer_wallet_account_transactions (
      account_id,
      customer_id,
      merchant_id,
      currency,
      type,
      amount,
      balance_after,
      source_type,
      source_id,
      description
    ) VALUES (
      v_wallet_id,
      p_customer_id,
      p_merchant_id,
      'USDT',
      'debit',
      p_amount,
      v_new_balance,
      'imei_wallet_payment',
      p_lookup_id,
      COALESCE(p_description, 'Petrock IMEI USDT wallet payment: ' || p_lookup_id::text)
    )
    RETURNING id INTO v_transaction_id;
  ELSE
    SELECT id, available_balance INTO v_wallet_id, v_current_balance
    FROM public.customer_wallets
    WHERE customer_id = p_customer_id AND merchant_id = p_merchant_id
    FOR UPDATE;

    IF v_wallet_id IS NULL OR v_current_balance < p_amount THEN
      RAISE EXCEPTION 'insufficient_wallet_balance'
        USING ERRCODE = 'P0001';
    END IF;

    v_new_balance := v_current_balance - p_amount;

    UPDATE public.customer_wallets
    SET
      available_balance = v_new_balance,
      total_redeemed = total_redeemed + p_amount,
      updated_at = now()
    WHERE id = v_wallet_id;

    INSERT INTO public.customer_wallet_transactions (
      wallet_id,
      customer_id,
      merchant_id,
      type,
      amount,
      balance_after,
      source_type,
      source_id,
      description
    ) VALUES (
      v_wallet_id,
      p_customer_id,
      p_merchant_id,
      'redemption',
      p_amount,
      v_new_balance,
      'imei_wallet_payment',
      p_lookup_id,
      COALESCE(p_description, 'Petrock IMEI wallet payment: ' || p_lookup_id::text)
    )
    RETURNING id INTO v_transaction_id;
  END IF;

  UPDATE public.imei_lookups
  SET
    provider = p_provider,
    reference_id = p_reference_id,
    feedback_token_hash = p_feedback_token_hash,
    identifier_ciphertext = p_identifier_ciphertext,
    cost_usd = p_cost_usd,
    provider_attempt_started_at = p_provider_attempt_started_at,
    device_category = p_device_category,
    provider_status = 'submitting',
    status = 'provider_submitting',
    next_poll_at = p_provider_attempt_started_at
  WHERE id = p_lookup_id;

  RETURN QUERY SELECT true, v_new_balance, v_transaction_id;
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_imei_wallet_and_begin_provider_submission(
  uuid, uuid, numeric, uuid, text, text, text, text, numeric,
  timestamp with time zone, text, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.redeem_imei_wallet_and_begin_provider_submission(
  uuid, uuid, numeric, uuid, text, text, text, text, numeric,
  timestamp with time zone, text, text
) TO service_role;

CREATE OR REPLACE FUNCTION public.refund_imei_wallet_payment(
  p_customer_id uuid,
  p_merchant_id uuid,
  p_amount numeric,
  p_lookup_id uuid,
  p_description text DEFAULT NULL::text
) RETURNS TABLE(success boolean, new_balance numeric, transaction_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_payment_currency text;
  v_amount_ngn numeric;
  v_wallet_id uuid;
  v_new_balance numeric;
  v_transaction_id uuid;
  v_original_amount numeric;
  v_source_type constant text := 'imei_wallet_refund';
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'refund_imei_wallet_payment amount must be greater than zero'
      USING ERRCODE = '22023';
  END IF;

  IF p_lookup_id IS NULL THEN
    RAISE EXCEPTION 'refund_imei_wallet_payment requires an IMEI lookup id'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.customers c
    WHERE c.id = p_customer_id AND c.merchant_id = p_merchant_id
  ) THEN
    RAISE EXCEPTION 'Customer does not belong to merchant'
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'customer_wallet:' || v_source_type || ':' || p_lookup_id::text,
      0
    )
  );

  SELECT l.payment_currency, l.amount_ngn
  INTO v_payment_currency, v_amount_ngn
  FROM public.imei_lookups l
  WHERE l.id = p_lookup_id
    AND l.customer_id = p_customer_id
    AND l.merchant_id = p_merchant_id;

  IF v_payment_currency = 'USDT' THEN
    SELECT cwat.amount
    INTO v_original_amount
    FROM public.customer_wallet_account_transactions cwat
    WHERE cwat.source_id = p_lookup_id
      AND cwat.source_type = 'imei_wallet_payment'
      AND cwat.customer_id = p_customer_id
      AND cwat.merchant_id = p_merchant_id
      AND cwat.currency = 'USDT'
      AND cwat.type = 'debit'
    ORDER BY cwat.created_at DESC
    LIMIT 1;

    IF v_original_amount IS NULL THEN
      RAISE EXCEPTION 'no_imei_wallet_payment_to_refund'
        USING ERRCODE = 'P0001';
    END IF;

    -- Allow Petrock async finalizer (which passes amount_ngn) as well as
    -- direct callers passing amount_usdt, while always crediting the exact
    -- trusted v_original_amount from the debit transaction.
    IF p_amount <> v_original_amount AND p_amount <> v_amount_ngn THEN
      RAISE EXCEPTION 'imei_refund_amount_mismatch'
        USING ERRCODE = '22023';
    END IF;

    SELECT
      cwat.account_id,
      cwat.balance_after,
      cwat.id
    INTO v_wallet_id, v_new_balance, v_transaction_id
    FROM public.customer_wallet_account_transactions cwat
    WHERE cwat.customer_id = p_customer_id
      AND cwat.merchant_id = p_merchant_id
      AND cwat.currency = 'USDT'
      AND cwat.source_type = v_source_type
      AND cwat.source_id = p_lookup_id
      AND cwat.type = 'refund'
    ORDER BY cwat.created_at DESC
    LIMIT 1;

    IF v_transaction_id IS NOT NULL THEN
      RETURN QUERY SELECT true, v_new_balance, v_transaction_id;
      RETURN;
    END IF;

    v_wallet_id := NULL;
    v_new_balance := NULL;

    SELECT id INTO v_wallet_id
    FROM public.customer_wallet_accounts
    WHERE customer_id = p_customer_id
      AND merchant_id = p_merchant_id
      AND currency = 'USDT'
    FOR UPDATE;

    IF v_wallet_id IS NULL THEN
      RAISE EXCEPTION 'refund_imei_wallet_payment: wallet not found for customer'
        USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.customer_wallet_accounts
    SET
      available_balance = available_balance + v_original_amount,
      total_debited = GREATEST(total_debited - v_original_amount, 0),
      updated_at = now()
    WHERE id = v_wallet_id
    RETURNING available_balance INTO v_new_balance;

    INSERT INTO public.customer_wallet_account_transactions (
      account_id,
      customer_id,
      merchant_id,
      currency,
      type,
      amount,
      balance_after,
      source_type,
      source_id,
      description
    )
    VALUES (
      v_wallet_id,
      p_customer_id,
      p_merchant_id,
      'USDT',
      'refund',
      v_original_amount,
      v_new_balance,
      v_source_type,
      p_lookup_id,
      COALESCE(p_description, 'IMEI USDT lookup refund')
    )
    RETURNING id INTO v_transaction_id;

    RETURN QUERY SELECT true, v_new_balance, v_transaction_id;
    RETURN;
  END IF;

  SELECT cwt.amount
  INTO v_original_amount
  FROM public.imei_lookups l
  JOIN public.customer_wallet_transactions cwt
    ON cwt.source_id = l.id
   AND cwt.source_type = 'imei_wallet_payment'
   AND cwt.customer_id = l.customer_id
   AND cwt.merchant_id = l.merchant_id
   AND cwt.type = 'redemption'
  WHERE l.id = p_lookup_id
    AND l.customer_id = p_customer_id
    AND l.merchant_id = p_merchant_id
  ORDER BY cwt.created_at DESC
  LIMIT 1;

  IF v_original_amount IS NULL THEN
    RAISE EXCEPTION 'no_imei_wallet_payment_to_refund'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_amount <> v_original_amount THEN
    RAISE EXCEPTION 'imei_refund_amount_mismatch'
      USING ERRCODE = '22023';
  END IF;

  SELECT
    cwt.wallet_id,
    cwt.balance_after,
    cwt.id
  INTO v_wallet_id, v_new_balance, v_transaction_id
  FROM public.customer_wallet_transactions cwt
  WHERE
    cwt.customer_id = p_customer_id
    AND cwt.merchant_id = p_merchant_id
    AND cwt.source_type = v_source_type
    AND cwt.source_id = p_lookup_id
    AND cwt.type = 'refund'
  ORDER BY cwt.created_at DESC
  LIMIT 1;

  IF v_transaction_id IS NOT NULL THEN
    RETURN QUERY SELECT true, v_new_balance, v_transaction_id;
    RETURN;
  END IF;

  v_wallet_id := NULL;
  v_new_balance := NULL;

  SELECT id INTO v_wallet_id
  FROM public.customer_wallets
  WHERE customer_id = p_customer_id AND merchant_id = p_merchant_id
  FOR UPDATE;

  IF v_wallet_id IS NULL THEN
    RAISE EXCEPTION 'refund_imei_wallet_payment: wallet not found for customer'
      USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.customer_wallets
  SET
    available_balance = available_balance + v_original_amount,
    total_redeemed = GREATEST(total_redeemed - v_original_amount, 0),
    updated_at = now()
  WHERE id = v_wallet_id
  RETURNING available_balance INTO v_new_balance;

  INSERT INTO public.customer_wallet_transactions (
    wallet_id,
    customer_id,
    merchant_id,
    type,
    status,
    amount,
    balance_after,
    source_type,
    source_id,
    description
  )
  VALUES (
    v_wallet_id,
    p_customer_id,
    p_merchant_id,
    'refund',
    'completed',
    v_original_amount,
    v_new_balance,
    v_source_type,
    p_lookup_id,
    COALESCE(p_description, 'IMEI lookup refund')
  )
  RETURNING id INTO v_transaction_id;

  RETURN QUERY SELECT true, v_new_balance, v_transaction_id;
END;
$$;

REVOKE ALL ON FUNCTION public.refund_imei_wallet_payment(uuid, uuid, numeric, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_imei_wallet_payment(uuid, uuid, numeric, uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.imei_lookup_access(p_payload text, p_signature text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_variable
DECLARE
  proof jsonb := private.assert_imei_access(p_payload,p_signature);
  args jsonb := proof->'args'; operation text := proof->>'operation';
  customer_id uuid := (proof->>'customer')::uuid;
  merchant_id uuid := (proof->>'merchant')::uuid;
  lookup_id uuid; lookup_row public.imei_lookups%ROWTYPE;
  result jsonb; expected_amount numeric; expected_usdt numeric;
  req_currency text; expected_charge numeric;
  patch jsonb; pv_state text;
  has_store_debit boolean; has_store_refund boolean;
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
      'payment_currency',l.payment_currency,'amount_usdt',l.amount_usdt,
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
    req_currency := COALESCE(NULLIF(args->>'payment_currency',''), 'NGN');
    expected_usdt := CASE WHEN req_currency = 'USDT' AND expected_amount IS NOT NULL
      THEN round(ceil((expected_amount * 2.0) / 135.0) * 0.05, 2)
      ELSE NULL END;
    IF expected_amount IS NULL OR (args->>'amount_ngn')::numeric IS DISTINCT FROM expected_amount
      OR req_currency NOT IN ('NGN','USDT')
      OR (req_currency = 'USDT' AND (args->>'amount_usdt')::numeric IS DISTINCT FROM expected_usdt)
      OR (req_currency = 'NGN' AND args ? 'amount_usdt' AND args->>'amount_usdt' IS NOT NULL)
      OR args->>'customer_id' IS DISTINCT FROM customer_id::text
      OR args->>'merchant_id' IS DISTINCT FROM merchant_id::text
      OR args->>'status' IS DISTINCT FROM 'pending'
      OR coalesce(args->>'imei_hash','') !~ '^[a-f0-9]{64}$'
      OR (args ? 'provider' AND args->>'provider' IS NOT NULL
        AND args->>'provider' NOT IN ('sickw','petrock')) THEN
      RAISE EXCEPTION 'imei_access_insert_invalid' USING ERRCODE='22023';
    END IF;
    INSERT INTO public.imei_lookups(
      customer_id,merchant_id,tier,imei_hash,idempotency_key,amount_ngn,
      payment_currency,amount_usdt,status,device_category,provider
    )
      VALUES(
        customer_id,merchant_id,args->>'tier',args->>'imei_hash',(args->>'idempotency_key')::uuid,
        expected_amount,req_currency,expected_usdt,'pending',args->>'device_category',args->>'provider'
      ) RETURNING id INTO lookup_id;
    RETURN jsonb_build_object('id',lookup_id);
  END IF;
  lookup_id := coalesce(args->>'p_lookup_id',args->>'lookup_id')::uuid;
  PERFORM pg_advisory_xact_lock(('x'||substr(md5(lookup_id::text),1,16))::bit(64)::bigint);
  SELECT l.* INTO lookup_row FROM public.imei_lookups l
    WHERE l.id=lookup_id AND l.customer_id=customer_id AND l.merchant_id=merchant_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'imei_access_lookup_denied' USING ERRCODE='42501'; END IF;
  expected_charge := CASE WHEN lookup_row.payment_currency = 'USDT'
    THEN lookup_row.amount_usdt ELSE lookup_row.amount_ngn END;
  IF args ? 'p_customer_id' AND args->>'p_customer_id' IS DISTINCT FROM customer_id::text
    OR args ? 'p_merchant_id' AND args->>'p_merchant_id' IS DISTINCT FROM merchant_id::text
    OR args ? 'p_amount' AND (args->>'p_amount')::numeric IS DISTINCT FROM expected_charge THEN
    RAISE EXCEPTION 'imei_access_identity_or_amount_mismatch' USING ERRCODE='42501';
  END IF;
  IF lookup_row.payment_currency = 'USDT' THEN
    has_store_debit := EXISTS(SELECT 1 FROM public.customer_wallet_account_transactions t
      WHERE t.source_type='imei_wallet_payment' AND t.type='debit' AND t.currency='USDT'
        AND t.source_id=lookup_id AND t.customer_id=customer_id AND t.merchant_id=merchant_id
        AND t.amount=lookup_row.amount_usdt);
    has_store_refund := EXISTS(SELECT 1 FROM public.customer_wallet_account_transactions t
      WHERE t.source_type='imei_wallet_refund' AND t.type='refund' AND t.currency='USDT'
        AND t.source_id=lookup_id AND t.customer_id=customer_id AND t.merchant_id=merchant_id
        AND t.amount=lookup_row.amount_usdt);
  ELSE
    has_store_debit := EXISTS(SELECT 1 FROM public.customer_wallet_transactions t
      WHERE t.source_type='imei_wallet_payment' AND t.type='redemption' AND t.source_id=lookup_id
        AND t.customer_id=customer_id AND t.merchant_id=merchant_id AND t.amount=lookup_row.amount_ngn);
    has_store_refund := EXISTS(SELECT 1 FROM public.customer_wallet_transactions t
      WHERE t.source_type='imei_wallet_refund' AND t.type='refund' AND t.source_id=lookup_id
        AND t.customer_id=customer_id AND t.merchant_id=merchant_id AND t.amount=lookup_row.amount_ngn);
  END IF;
  CASE operation
    WHEN 'cancel_unsubmitted_petrock_imei_lookup' THEN
      IF lookup_row.provider IS DISTINCT FROM 'petrock' THEN
        RAISE EXCEPTION 'imei_access_cancellation_provider_invalid' USING ERRCODE='42501';
      END IF;
      PERFORM 1 FROM piggyvest_primary.wallet_payments AS payment
        WHERE payment.purpose='imei_check' AND payment.purchase_ref=lookup_id::text FOR UPDATE;
      pv_state := piggyvest_primary.imei_wallet_payment_state(lookup_id,customer_id,merchant_id,lookup_row.amount_ngn);
      IF lookup_row.status='refunded_error' AND lookup_row.provider_status='submission_not_started'
        AND (has_store_refund OR pv_state IS NOT DISTINCT FROM 'refund_owed') THEN
        RETURN 'true'::jsonb;
      END IF;
      IF lookup_row.provider_order_id IS NOT NULL
        OR lookup_row.status NOT IN ('provider_submitting','submission_unknown') THEN
        RETURN 'false'::jsonb;
      END IF;
      IF has_store_debit THEN
        PERFORM public.refund_imei_wallet_payment(p_customer_id=>customer_id,p_merchant_id=>merchant_id,
          p_amount=>expected_charge,p_lookup_id=>lookup_id,
          p_description=>'Petrock IMEI submission did not start - payment refunded to wallet');
      ELSIF pv_state IS DISTINCT FROM 'refund_owed' THEN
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
      RETURN jsonb_build_object('debited',has_store_debit,'refunded',has_store_refund);
    WHEN 'delete_pending' THEN
      IF lookup_row.status <> 'pending' OR has_store_debit
        OR EXISTS (SELECT 1 FROM piggyvest_primary.wallet_payments AS payment
          WHERE payment.purpose='imei_check' AND payment.purchase_ref=lookup_id::text) THEN
        RAISE EXCEPTION 'imei_access_charged_lookup_delete_denied' USING ERRCODE='42501';
      END IF;
      DELETE FROM public.imei_lookups WHERE id=lookup_id;
      RETURN jsonb_build_object('id',lookup_id);
    WHEN 'cache' THEN
      patch := args->'patch';
      IF patch->>'status' IN ('failed_error','wallet_rejected') AND (has_store_debit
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
      IF patch->>'status'='completed' THEN
        PERFORM 1 FROM piggyvest_primary.wallet_payments AS payment
          WHERE payment.purpose='imei_check' AND payment.purchase_ref=lookup_id::text
          FOR UPDATE;
      END IF;
      IF patch->>'status'='completed' AND NOT has_store_debit
        AND piggyvest_primary.imei_wallet_payment_state(lookup_id,customer_id,merchant_id,lookup_row.amount_ngn)
          IS DISTINCT FROM 'delivering' THEN
        RAISE EXCEPTION 'imei_access_completion_without_debit' USING ERRCODE='42501';
      END IF;
      IF patch->>'status' IN ('refunded_error','refunded_not_found') AND NOT has_store_refund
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
          p_amount=>expected_charge,p_lookup_id=>lookup_id,p_description=>args->>'p_description') r;
    WHEN 'refund_imei_wallet_payment' THEN
      SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) INTO result
        FROM public.refund_imei_wallet_payment(p_customer_id=>customer_id,p_merchant_id=>merchant_id,
          p_amount=>expected_charge,p_lookup_id=>lookup_id,p_description=>args->>'p_description') r;
    WHEN 'redeem_imei_wallet_and_begin_provider_submission' THEN
      SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) INTO result
        FROM public.redeem_imei_wallet_and_begin_provider_submission(p_customer_id=>customer_id,p_merchant_id=>merchant_id,
          p_amount=>expected_charge,p_lookup_id=>lookup_id,p_provider=>args->>'p_provider',
          p_reference_id=>args->>'p_reference_id',p_feedback_token_hash=>args->>'p_feedback_token_hash',
          p_identifier_ciphertext=>args->>'p_identifier_ciphertext',p_cost_usd=>(args->>'p_cost_usd')::numeric,
          p_provider_attempt_started_at=>(args->>'p_provider_attempt_started_at')::timestamptz,
          p_device_category=>args->>'p_device_category',p_description=>args->>'p_description') r;
    WHEN 'begin_piggyvest_petrock_imei_submission' THEN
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
          'completed') THEN
        RETURN 'true'::jsonb;
      END IF;
      IF lookup_row.status <> 'pending' THEN
        RAISE EXCEPTION 'imei_access_lookup_not_pending' USING ERRCODE='42501';
      END IF;
      IF has_store_debit THEN
        RAISE EXCEPTION 'imei_access_petrock_wallet_pay_store_credit_debited' USING ERRCODE='42501';
      END IF;
      PERFORM 1 FROM piggyvest_primary.wallet_payments AS payment
        WHERE payment.purpose='imei_check' AND payment.purchase_ref=lookup_id::text FOR UPDATE;
      IF piggyvest_primary.imei_wallet_payment_state(lookup_id,customer_id,merchant_id,lookup_row.amount_ngn)
        IS DISTINCT FROM 'delivering' THEN
        RAISE EXCEPTION 'imei_access_petrock_wallet_pay_not_delivering' USING ERRCODE='42501';
      END IF;
      IF NOT EXISTS (SELECT 1 FROM piggyvest_primary.wallet_payments AS payment
          WHERE payment.purpose='imei_check' AND payment.purchase_ref=lookup_id::text
            AND payment.state='confirmed' AND payment.fulfilment='claimed'
            AND payment.fulfilment_claim_token=(NULLIF(args->>'p_claim_token',''))::uuid) THEN
        RAISE EXCEPTION 'imei_access_petrock_wallet_pay_claim_lost' USING ERRCODE='42501';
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

COMMIT;
