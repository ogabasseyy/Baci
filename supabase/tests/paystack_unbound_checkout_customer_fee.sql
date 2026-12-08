-- Regression & security tests for 20261208030000_paystack_unbound_checkout_customer_fee_guard.sql
\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
  v_receipt_direct_split jsonb;
  v_receipt_integration jsonb;
BEGIN
  IF to_regprocedure('private.paystack_unbound_checkout_customer_fee(jsonb,bigint,text)') IS NULL THEN
    RAISE EXCEPTION 'private.paystack_unbound_checkout_customer_fee missing';
  END IF;
  IF has_function_privilege(
    'service_role',
    'private.paystack_unbound_checkout_customer_fee(jsonb,bigint,text)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'private.paystack_unbound_checkout_customer_fee must not be directly callable';
  END IF;

  -- Direct-split Paystack surcharge receipt (matching BAC-DSZWX09QSUY3 pattern)
  v_receipt_direct_split := jsonb_build_object(
    'status', 'success',
    'reference', 'BAC-DIRECT0001',
    'currency', 'NGN',
    'amount', 28880478,
    'requested_amount', 28680478,
    'fees', 200000,
    'subaccount', jsonb_build_object('subaccount_code', 'ACCT_merchant001'),
    'fees_split', jsonb_build_object(
      'paystack', 200000,
      'integration', 0,
      'subaccount', 28680478
    )
  );
  IF private.paystack_unbound_checkout_customer_fee(
    v_receipt_direct_split, 28680478, 'BAC-DIRECT0001'
  ) IS DISTINCT FROM 200000 THEN
    RAISE EXCEPTION 'direct_split customer fee was not certified';
  END IF;

  -- Integration wallet surcharge receipt
  v_receipt_integration := jsonb_build_object(
    'status', 'success',
    'reference', 'BAC-INTEG0001',
    'currency', 'NGN',
    'amount', 30200000,
    'requested_amount', 30000000,
    'fees', 200000,
    'subaccount', NULL,
    'fees_split', NULL
  );
  IF private.paystack_unbound_checkout_customer_fee(
    v_receipt_integration, 30000000, 'BAC-INTEG0001'
  ) IS DISTINCT FROM 200000 THEN
    RAISE EXCEPTION 'integration customer fee was not certified';
  END IF;

  -- Reject split sum mismatch or paystack share differing from customer surcharge
  IF private.paystack_unbound_checkout_customer_fee(
    v_receipt_direct_split || jsonb_build_object(
      'fees_split', jsonb_build_object('paystack', 100000, 'integration', 100000, 'subaccount', 28680478)
    ),
    28680478,
    'BAC-DIRECT0001'
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'oversubscribed direct_split fee must be rejected';
  END IF;

  IF private.paystack_unbound_checkout_customer_fee(
    v_receipt_direct_split || jsonb_build_object(
      'fees_split', jsonb_build_object('paystack', 300000, 'integration', 0, 'subaccount', 28580478)
    ),
    28680478,
    'BAC-DIRECT0001'
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'direct_split with paystack share != surcharge must be rejected';
  END IF;

  IF private.paystack_unbound_checkout_customer_fee(
    v_receipt_integration || jsonb_build_object(
      'fees_split', jsonb_build_object('paystack', 300000, 'integration', 29900000, 'subaccount', 0)
    ),
    30000000,
    'BAC-INTEG0001'
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'integration split with paystack share != surcharge must be rejected';
  END IF;

  IF private.paystack_unbound_checkout_customer_fee(
    v_receipt_integration - 'fees_split',
    30000000,
    'BAC-INTEG0001'
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'integration receipt with null subaccount and absent fees_split must be rejected';
  END IF;

  IF private.paystack_unbound_checkout_customer_fee(
    (v_receipt_integration - 'fees_split') || jsonb_build_object('subaccount', '{}'::jsonb),
    30000000,
    'BAC-INTEG0001'
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'integration receipt with empty subaccount object and absent fees_split must be rejected';
  END IF;

  -- Exact payment without surcharge returns 0
  IF private.paystack_unbound_checkout_customer_fee(
    v_receipt_direct_split || jsonb_build_object('amount', 28680478, 'fees', 150000),
    28680478,
    'BAC-DIRECT0001'
  ) IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'unsurcharged payment should return 0 customer fee';
  END IF;
END;
$$;

ROLLBACK;

BEGIN;
DO $$
DECLARE
  v_owner uuid := gen_random_uuid();
  v_merchant uuid := gen_random_uuid();
  v_order uuid := gen_random_uuid();
  v_txn uuid;
  v_txn_heal uuid;
  v_txn_str uuid;
  v_ref text := 'BAC-UNBOUNDTEST01';
  v_ref_heal text := 'BAC-UNBOUNDHEAL01';
  v_ref_str text := 'BAC-UNBOUNDSTR01';
  v_receipt jsonb;
  v_stored jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  INSERT INTO auth.users(id, instance_id, aud, role, email, created_at, updated_at)
  VALUES (v_owner, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
    'unbound-fee-owner@example.invalid', now(), now());
  INSERT INTO public.merchants(id, user_id, email, business_name, slug, paystack_subaccount_code)
  VALUES (v_merchant, v_owner, 'unbound-fee-owner@example.invalid', 'Unbound Fee Fixture',
    'fixture-unbound-fee', 'ACCT_unbound001');
  INSERT INTO public.orders(id, merchant_id, order_number, source, currency, payment_method,
    payment_status, shipping_status, total, subtotal, amount_paid, tracking_token, customer_email)
  VALUES (v_order, v_merchant, 'FIXTURE-UNBOUND-1', 'online_store', 'NGN', 'card', 'unpaid', 'pending',
    286804.78, 286804.78, 0, 'synthetic-unbound-proof', 'shopper@example.invalid');

  INSERT INTO public.transactions(
    merchant_id, order_id, transaction_type, amount, currency, status, gateway, gateway_reference
  ) VALUES (
    v_merchant, v_order, 'payment', 286804.78, 'NGN', 'pending', 'paystack', v_ref
  )
  RETURNING id INTO v_txn;

  v_receipt := jsonb_build_object(
    'status', 'success',
    'reference', v_ref,
    'currency', 'NGN',
    'amount', 28880478,
    'requested_amount', 28680478,
    'fees', 200000,
    'subaccount', jsonb_build_object('subaccount_code', 'ACCT_unbound001'),
    'fees_split', jsonb_build_object(
      'paystack', 200000,
      'integration', 0,
      'subaccount', 28680478
    ),
    'baci_paystack_checkout_customer_fee_minor', 999999
  );

  -- Non-service_role cannot complete or spoof a surcharged receipt
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  BEGIN
    UPDATE public.transactions
    SET status = 'completed', gateway_response = v_receipt
    WHERE id = v_txn;
    RAISE EXCEPTION 'authenticated caller must not certify customer surcharge';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'paid_order_capture_requires_reconciliation' THEN RAISE; END IF;
  END;

  -- service_role overwrites untrusted marker with verified 200000 minor fee
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  UPDATE public.transactions
  SET status = 'completed', gateway_response = v_receipt
  WHERE id = v_txn
  RETURNING gateway_response INTO v_stored;

  IF (v_stored->>'baci_paystack_checkout_customer_fee_minor')::bigint IS DISTINCT FROM 200000 THEN
    RAISE EXCEPTION 'completed unbound surcharge transaction lost verified customer fee marker (%)', v_stored;
  END IF;

  -- Retention test: once certified, updating without changing gateway_response keeps marker
  UPDATE public.transactions
  SET status = 'completed', gateway_response = v_receipt - 'baci_paystack_checkout_customer_fee_minor'
  WHERE id = v_txn
  RETURNING gateway_response INTO v_stored;

  IF (v_stored->>'baci_paystack_checkout_customer_fee_minor')::bigint IS DISTINCT FROM 200000 THEN
    RAISE EXCEPTION 'marker retention failed (%)', v_stored;
  END IF;

  -- Stringified money fields are normalized to JSON numbers when certified
  INSERT INTO public.transactions(
    merchant_id, order_id, transaction_type, amount, currency, status, gateway, gateway_reference
  ) VALUES (
    v_merchant, v_order, 'payment', 286804.78, 'NGN', 'pending', 'paystack', v_ref_str
  )
  RETURNING id INTO v_txn_str;

  UPDATE public.transactions
  SET status = 'completed',
      gateway_response = (
        v_receipt
        - 'baci_paystack_checkout_customer_fee_minor'
        || jsonb_build_object(
          'reference', v_ref_str,
          'amount', '28880478',
          'requested_amount', '28680478',
          'fees', '200000'
        )
      )
  WHERE id = v_txn_str
  RETURNING gateway_response INTO v_stored;

  IF jsonb_typeof(v_stored->'fees') IS DISTINCT FROM 'number'
    OR jsonb_typeof(v_stored->'amount') IS DISTINCT FROM 'number'
    OR jsonb_typeof(v_stored->'requested_amount') IS DISTINCT FROM 'number'
    OR (v_stored->>'baci_paystack_checkout_customer_fee_minor')::bigint IS DISTINCT FROM 200000 THEN
    RAISE EXCEPTION 'stringified money fields were not normalized to JSON numbers (%)', v_stored;
  END IF;

  -- Genuine same-status heal test starting from an unstamped completed row
  INSERT INTO public.transactions(
    merchant_id, order_id, transaction_type, amount, currency, status, gateway, gateway_reference, gateway_response
  ) VALUES (
    v_merchant, v_order, 'payment', 286804.78, 'NGN', 'completed', 'paystack', v_ref_heal, '{}'::jsonb
  )
  RETURNING id, gateway_response INTO v_txn_heal, v_stored;

  IF v_stored ? 'baci_paystack_checkout_customer_fee_minor' THEN
    RAISE EXCEPTION 'unstamped completed heal fixture unexpectedly had marker (%)', v_stored;
  END IF;

  UPDATE public.transactions
  SET status = 'completed',
      gateway_response = (v_receipt - 'baci_paystack_checkout_customer_fee_minor') || jsonb_build_object('reference', v_ref_heal)
  WHERE id = v_txn_heal
  RETURNING gateway_response INTO v_stored;

  IF (v_stored->>'baci_paystack_checkout_customer_fee_minor')::bigint IS DISTINCT FROM 200000 THEN
    RAISE EXCEPTION 'same-status completed heal did not certify customer fee (%)', v_stored;
  END IF;
END;
$$;
ROLLBACK;
