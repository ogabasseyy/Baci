\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  owner_id uuid := gen_random_uuid();
  merchant uuid := gen_random_uuid();
  checkout_order uuid;
  paid_order uuid := gen_random_uuid();
  tracked_order uuid := gen_random_uuid();
  payment_transaction uuid;
  reference text;
  gateway text;
  proof text := 'synthetic-checkout-independence-proof';
BEGIN
  PERFORM set_config('request.jwt.claim.role','service_role',true);
  INSERT INTO auth.users(id,instance_id,aud,role,email,created_at,updated_at)
  VALUES (owner_id,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',
    'fixture-checkout-independence@example.invalid',now(),now());
  INSERT INTO public.merchants(id,user_id,email,business_name,slug)
  VALUES (merchant,owner_id,'fixture-checkout-independence@example.invalid',
    'Checkout independence fixture','fixture-checkout-independence');
  INSERT INTO private.paid_order_amendment_config(merchant_id,version,enabled,scenarios)
  VALUES (merchant,1,true,ARRAY['verified_funds:credit_direct:serialized_variant:equal']);

  FOREACH gateway IN ARRAY ARRAY[
    'paystack_dva','paystack_bank_transfer','paystack_no_subaccount','paystack',
    'korapay','credit_direct','klump','juicyway'
  ] LOOP
    checkout_order := gen_random_uuid();
    reference := 'BAC-' || upper(substr(replace(checkout_order::text,'-',''),1,12));
    INSERT INTO public.orders(id,merchant_id,order_number,source,currency,payment_status,
      shipping_status,total,subtotal,amount_paid,tracking_token,customer_email)
    VALUES (checkout_order,merchant,checkout_order::text,'online_store','NGN','unpaid',
      'pending',1000,1000,0,proof,'fixture-shopper@example.invalid');

    PERFORM set_config('request.jwt.claim.role','anon',true);
    IF public.claim_checkout_for_paid_order_amendment(
      checkout_order,proof,gateway,reference,'NGN',100000
    ) IS DISTINCT FROM 'untracked' THEN
      RAISE EXCEPTION 'Change items enrollment changed ordinary checkout for %', gateway;
    END IF;
    IF EXISTS (SELECT 1 FROM private.paid_order_checkout_claims WHERE order_id = checkout_order)
      OR EXISTS (SELECT 1 FROM private.paid_order_checkout_capture_bindings WHERE order_id = checkout_order) THEN
      RAISE EXCEPTION 'Change items enrollment created an ordinary checkout claim for %', gateway;
    END IF;

    PERFORM set_config('request.jwt.claim.role','service_role',true);
    -- The DVA and bank-transfer routes send distinct claim labels and store
    -- transactions under the canonical Paystack gateway.
    payment_transaction := public.create_payment_transaction(merchant,checkout_order,1000,' ngn ',
      CASE WHEN gateway LIKE 'paystack%' THEN 'paystack' ELSE gateway END,
      reference,0,1000,'fixture-shopper@example.invalid','Synthetic shopper');
    IF NOT EXISTS (SELECT 1 FROM public.transactions
      WHERE id = payment_transaction AND order_id = checkout_order AND status = 'pending'
        AND currency = 'NGN') THEN
      RAISE EXCEPTION 'Ordinary checkout could not start a payment for %', gateway;
    END IF;
  END LOOP;

  -- An amendment-only configuration must not broaden payment initiation on a paid order.
  PERFORM set_config('request.jwt.claim.role','service_role',true);
  INSERT INTO public.orders(id,merchant_id,order_number,source,currency,payment_status,
    shipping_status,total,subtotal,amount_paid,tracking_token,customer_email)
  VALUES (paid_order,merchant,paid_order::text,'online_store','NGN','paid',
    'pending',1000,1000,1000,proof,'fixture-shopper@example.invalid');
  BEGIN
    PERFORM public.create_payment_transaction(merchant,paid_order,1000,'NGN','paystack',
      'BAC-PAIDFIXTURE1',0,1000,'fixture-shopper@example.invalid','Synthetic shopper');
    RAISE EXCEPTION 'Change items enrollment let checkout charge an already paid order';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'amount_invalid' THEN RAISE; END IF;
  END;

  -- Disabling capture must preserve an already-open checkout claim.
  UPDATE private.paid_order_amendment_config
  SET checkout_capture_enabled = true, integration_wallet_checkout = true, paystack_integration_id = 987
  WHERE merchant_id = merchant;
  BEGIN
    PERFORM public.create_payment_transaction(merchant,paid_order,1000,'NGN','paystack',
      'BAC-PAIDFIXTURE2',0,1000,'fixture-shopper@example.invalid','Synthetic shopper');
    RAISE EXCEPTION 'legacy enrollment let checkout initialize a new reference on a paid order';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'amount_invalid' THEN RAISE; END IF;
  END;
  INSERT INTO public.orders(id,merchant_id,order_number,source,currency,payment_status,
    shipping_status,total,subtotal,amount_paid,tracking_token)
  VALUES (tracked_order,merchant,tracked_order::text,'online_store','NGN','unpaid',
    'pending',1000,1000,0,proof);
  IF public.claim_checkout_for_paid_order_amendment(
    tracked_order,proof,' PAYSTACK_NO_SUBACCOUNT ','BAC-ORIGINAL0001',' ngn ',100000
  ) IS DISTINCT FROM 'claimed_integration' THEN
    RAISE EXCEPTION 'legacy checkout capture could not open a claim';
  END IF;
  UPDATE private.paid_order_amendment_config
  SET checkout_capture_enabled = false
  WHERE merchant_id = merchant;
  BEGIN
    PERFORM public.claim_checkout_for_paid_order_amendment(
      tracked_order,proof,'paystack_bank_transfer','BAC-RETRY000001','NGN',100000
    );
    RAISE EXCEPTION 'ordinary checkout bypassed an open checkout claim';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'amendment_payment_open' THEN RAISE; END IF;
  END;

  payment_transaction := public.create_payment_transaction(
    merchant,tracked_order,1000,'NGN','paystack','BAC-ORIGINAL0001',0,1000,NULL,'Synthetic shopper');
  IF EXISTS (SELECT 1 FROM private.paid_order_checkout_claims WHERE order_id = tracked_order)
    OR NOT EXISTS (SELECT 1 FROM public.transactions
      WHERE id = payment_transaction AND order_id = tracked_order AND status = 'pending') THEN
    RAISE EXCEPTION 'fixture did not transfer the checkout claim into the pending payment';
  END IF;
  BEGIN
    PERFORM public.claim_checkout_for_paid_order_amendment(
      tracked_order,proof,'paystack','BAC-RETRY000002','NGN',100000
    );
    RAISE EXCEPTION 'ordinary checkout bypassed the transferred pending checkout claim';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'amendment_payment_open' THEN RAISE; END IF;
  END;

  UPDATE public.transactions SET status = 'failed' WHERE id = payment_transaction;
  IF public.claim_checkout_for_paid_order_amendment(
    tracked_order,proof,'paystack_bank_transfer','BAC-RETRY000003','NGN',100000
  ) IS DISTINCT FROM 'untracked' THEN
    RAISE EXCEPTION 'a terminal checkout binding blocked ordinary checkout';
  END IF;
END;
$$;
ROLLBACK;

\ir fixtures/paid-order-amendments/settlement-setup.inc.sql
BEGIN;
DO $$
DECLARE
  fixture jsonb := pg_temp.amendment_settlement_seed(5000000);
  order_id_under_change uuid := (fixture->>'order')::uuid;
  proof text := 'synthetic-amended-checkout-proof';
  gateway text;
BEGIN
  UPDATE public.orders SET tracking_token = proof WHERE id = order_id_under_change;
  IF EXISTS (SELECT 1 FROM private.paid_order_amendment_config
    WHERE merchant_id = (fixture->>'merchant')::uuid AND checkout_capture_enabled) THEN
    RAISE EXCEPTION 'fixture unexpectedly enabled checkout capture';
  END IF;

  PERFORM set_config('request.jwt.claim.role','anon',true);
  BEGIN
    PERFORM public.claim_checkout_for_paid_order_amendment(
      order_id_under_change,'incorrect-proof','paystack','BAC-AMENDFIX001','NGN',5000000);
    RAISE EXCEPTION 'amended checkout passed without order proof';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'checkout_proof_required' THEN RAISE; END IF;
  END;
  FOREACH gateway IN ARRAY ARRAY['paystack','paystack_dva','paystack_bank_transfer','credit_direct'] LOOP
    BEGIN
      PERFORM public.claim_checkout_for_paid_order_amendment(
        order_id_under_change,proof,gateway,'BAC-AMENDFIX001','NGN',5000000);
      RAISE EXCEPTION 'ordinary checkout reached % on an amended order', gateway;
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'amendment_payment_open' THEN RAISE; END IF;
    END;
  END LOOP;
END;
$$;
ROLLBACK;
